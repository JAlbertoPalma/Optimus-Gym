// SERVICIO DE CLIENTES: aquí viven las reglas de negocio del CU-02.
// Lo llama clientes.controller.ts. Habla con PostgreSQL usando SQL directo a través de DataSource.
// Los códigos FB-xx / FA-xx / RE-xx / SF-xx vienen del documento del caso de uso:
//   FB = flujo básico, FA = flujo alterno, RE = requerimiento especial, SF = subflujo.
//
// En las consultas, $1, $2… son "parámetros": PostgreSQL los reemplaza por los valores del arreglo.
// Nunca se pegan los datos del usuario directo en el texto del SQL; así se evita la inyección SQL.
import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { CifradoService } from '../comun/cifrado.service';
import { ErrorNegocio } from '../comun/errores';
import { CALIDAD_MINIMA, ComparadorHuellasService } from '../huellas/comparador-huellas.service';
import { ActualizarClienteDto, DarDeBajaDto } from './gestionar-cliente.dto';
import { DEDO_INDICE_DERECHO, DEDO_INDICE_IZQUIERDO, HuellaDto, IdentificarHuellaDto, NOMBRES_DEDOS, RegistrarClienteDto } from './registrar-cliente.dto';

// O-04: letras con acento y su equivalente sin acento (misma posición en ambas cadenas).
// Se usan en SQL (translate) y en TypeScript (normalizarTexto) para que los dos lados coincidan.
const ACENTOS = 'áéíóúüñàèìòù';
const SIN_ACENTOS = 'aeiouunaeiou';

/** O-04: minúsculas y sin acentos. "López" → "lopez", "ÑUÑEZ" → "nunez". */
export function normalizarTexto(texto: string): string {
  return [...texto.toLowerCase()].map((ch) => {
    const i = ACENTOS.indexOf(ch);
    return i >= 0 ? SIN_ACENTOS[i] : ch;
  }).join('');
}

@Injectable()
export class ClientesService {
  // Todas estas dependencias las inyecta NestJS (ver clientes.module.ts y app.module.ts)
  constructor(
    private readonly ds: DataSource, // conexión a la BD (configurada en app.module.ts)
    private readonly cifrado: CifradoService, // comun/cifrado.service.ts
    private readonly comparador: ComparadorHuellasService, // huellas/comparador-huellas.service.ts
  ) {}

  /** OP-CU02-01 registrarCliente (FB-01 y flujos alternativos FA-01, FA-02, FA-05, FA-06, FA-08). */
  // Orden: primero todas las validaciones (si una falla se lanza un error y se detiene todo),
  // y al final, solo si todo pasó, se guarda en la base de datos.
  // idEmpleado: quien hace el registro (sesión de CU-01); se guarda en la bitácora de auditoría.
  async registrarCliente(dto: RegistrarClienteDto, idEmpleado: number) {

    // FA-06: reglas de datos (el formato ya lo validó el DTO; aquí se revisa que la fecha tenga sentido)
    this.validarFechaNacimiento(dto.fechaNacimiento);

    // FA-08: alta sin huella ("Registrar sin huella") exige motivo
    const huellas = dto.huellas ?? [];
    if (!huellas.length && !dto.observacionesAcceso?.trim())
      throw new ErrorNegocio('MOTIVO_REQUERIDO', 'Sin huella, debes registrar el motivo en Observaciones de acceso', 422,
        { observacionesAcceso: 'Obligatorio cuando no se enrola huella' });

    // Con huellas: los dos índices son obligatorios, sin dedos repetidos, y cada una con calidad mínima (FA-02)
    const plantillas: { dedo: number; calidad: number; bytes: Buffer }[] = [];
    if (huellas.length) {
      const dedos = huellas.map((h) => h.dedo);
      const faltan = [DEDO_INDICE_DERECHO, DEDO_INDICE_IZQUIERDO].filter((d) => !dedos.includes(d));
      if (faltan.length)
        throw new ErrorNegocio('HUELLAS_OBLIGATORIAS', `Falta capturar: ${faltan.map((d) => NOMBRES_DEDOS[d]).join(' y ')}. Los dos índices son obligatorios.`, 422,
          { huellas: 'Captura el índice derecho y el índice izquierdo' });
      const repetido = dedos.find((d, i) => dedos.indexOf(d) !== i);
      if (repetido) throw new ErrorNegocio('DEDO_REPETIDO', `El dedo ${NOMBRES_DEDOS[repetido]} viene dos veces`, 422);
      for (const h of huellas) {
        if (h.calidad < CALIDAD_MINIMA())
          throw new ErrorNegocio('CALIDAD_INSUFICIENTE', `La calidad de la huella del ${NOMBRES_DEDOS[h.dedo]} (${h.calidad}) es menor a ${CALIDAD_MINIMA()}. Vuelve a capturar.`, 422);
        // Convierte el texto Base64 que mandó la pantalla de vuelta a bytes
        const bytes = Buffer.from(h.plantillaBase64, 'base64');
        if (!bytes.length) throw new ErrorNegocio('DATOS_INVALIDOS', 'Plantilla de huella vacía', 422);
        const invalida = this.comparador.validar(bytes);
        if (invalida) throw new ErrorNegocio('DATOS_INVALIDOS', invalida, 422);
        plantillas.push({ dedo: h.dedo, calidad: h.calidad, bytes });
      }
      // El mismo dedo capturado como si fueran dos distintos (p. ej. el índice derecho dos veces)
      for (let i = 0; i < plantillas.length; i++) for (let j = i + 1; j < plantillas.length; j++) {
        const a = plantillas[i], b = plantillas[j];
        if (this.comparador.similitud(a.bytes, b.bytes) >= this.comparador.umbral(a.bytes))
          throw new ErrorNegocio('MISMA_HUELLA', `Las huellas del ${NOMBRES_DEDOS[a.dedo]} y del ${NOMBRES_DEDOS[b.dedo]} son del mismo dedo. Vuelve a capturarlas.`, 422);
      }
    }

    // FA-01: correo o teléfono ya registrados.
    // Busca en "persona" y además revisa si esa persona ya es cliente y/o empleado.
    const dup = await this.ds.query(
      `SELECT p.id_persona, p.codigo, p.correo, p.telefono,
              EXISTS(SELECT 1 FROM cliente c WHERE c.id_persona = p.id_persona) AS es_cliente,
              EXISTS(SELECT 1 FROM empleado e WHERE e.id_persona = p.id_persona) AS es_empleado
         FROM persona p WHERE lower(p.correo) = lower($1) OR p.telefono = $2`,
      [dto.correo ?? null, dto.telefono]);
    if (dup.length) {
      const d = dup[0];
      throw new ErrorNegocio('DUPLICADO',
        d.es_empleado && !d.es_cliente
          ? 'La persona ya existe como empleado; confirma si deseas agregarla también como cliente'
          : 'Ya existe una persona con ese correo o teléfono',
        409, undefined, { codigoExistente: d.codigo, esEmpleado: d.es_empleado, esCliente: d.es_cliente });
    }

    // FA-05: huella duplicada (búsqueda 1:N contra plantillas existentes).
    // "1:N" = se compara la huella nueva contra TODAS las guardadas. Como en la BD están cifradas,
    // primero se descifra cada una y luego se mide qué tan parecida es (0 a 100).
    const cifradas: { dedo: number; calidad: number; formato: string; cifrado: Buffer; iv: Buffer }[] = [];
    if (plantillas.length) {
      const todas = await this.ds.query(
        `SELECT pb.plantilla_cifrada, pb.vector_inicializacion, p.codigo
           FROM plantilla_biometrica pb JOIN persona p USING (id_persona)
          WHERE pb.activa = true`);
      // Se descifra cada plantilla guardada UNA vez y se compara contra todas las huellas nuevas
      for (const t of todas) {
        const guardada = this.cifrado.descifrar(t.plantilla_cifrada, t.vector_inicializacion);
        for (const h of plantillas) {
          const sim = this.comparador.similitud(h.bytes, guardada);
          if (sim >= this.comparador.umbral(h.bytes))
            throw new ErrorNegocio('HUELLA_DUPLICADA', `La huella del ${NOMBRES_DEDOS[h.dedo]} ya está enrolada en otra persona`, 409, undefined,
              { codigoExistente: t.codigo, similitud: Math.round(sim), dedo: h.dedo });
        }
      }
      // RE-02: la huella nunca se guarda sin cifrar
      for (const h of plantillas) cifradas.push({ dedo: h.dedo, calidad: h.calidad, formato: this.comparador.formato(h.bytes), ...this.cifrado.cifrar(h.bytes) });
    }

    // RE-05: transacción atómica.
    // Todos los INSERT se hacen juntos: si cualquiera falla, PostgreSQL deshace todos (ROLLBACK)
    // y no quedan datos a medias (por ejemplo, una persona sin su registro de cliente).
    // Dentro de la transacción se usa "m" (el manejador de la transacción) en lugar de "this.ds".
    try {
      return await this.ds.transaction(async (m) => {
        // 1) Persona: datos generales. RETURNING devuelve el id y el código de 5 dígitos ("00001") que generó la BD.
        const [p] = await m.query(
          `INSERT INTO persona (nombres, apellido_paterno, apellido_materno, fecha_nacimiento, sexo, telefono, correo)
           VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id_persona, codigo`,
          [dto.nombres.trim(), dto.apellidoPaterno.trim(), dto.apellidoMaterno?.trim() || null,
           dto.fechaNacimiento, dto.sexo, dto.telefono, dto.correo ?? null]);
        
        // 2) Cliente: marca a esa persona como cliente del gimnasio
        await m.query('INSERT INTO cliente (id_persona, observaciones_acceso) VALUES ($1,$2)', [p.id_persona, dto.observacionesAcceso?.trim() || null]);
        
        // 3) Contacto de emergencia
        await m.query('INSERT INTO contacto_emergencia (id_persona, nombre, telefono, parentesco) VALUES ($1,$2,$3,$4)',
          [p.id_persona, dto.contactoEmergencia.nombre, dto.contactoEmergencia.telefono, dto.contactoEmergencia.parentesco ?? null]);
        
        // 4) Huellas cifradas (si se capturaron)
        for (const h of cifradas)
          await m.query(
            `INSERT INTO plantilla_biometrica (id_persona, dedo, plantilla_cifrada, vector_inicializacion, calidad, formato_plantilla, version_sdk)
             VALUES ($1,$2,$3,$4,$5,$6,'0')`,
            [p.id_persona, h.dedo, h.cifrado, h.iv, h.calidad, h.formato]);
        
        // 5) Bitácora: quién dio de alta a quién, y el motivo si fue sin huella
        await m.query(
          `INSERT INTO registro_auditoria (id_empleado, id_persona, accion, motivo, entidad_afectada, id_registro_afectado)
           VALUES ($1,$2,$3,$4,'cliente',$2)`,
          [idEmpleado, p.id_persona, cifradas.length ? 'ALTA_CLIENTE' : 'ALTA_CLIENTE_SIN_HUELLA', cifradas.length ? null : dto.observacionesAcceso]);
        // Esto es lo que recibe index.html como datosRespuesta cuando el registro sale bien
        return { codigo: p.codigo, idPersona: p.id_persona, huellaEnrolada: cifradas.length > 0, huellasEnroladas: cifradas.length, mensaje: 'Cliente registrado correctamente' };
      });
    } catch (e: any) {
      // 23505 = código de PostgreSQL para "valor repetido en un campo UNIQUE".
      // Pasa si dos registros con el mismo correo/teléfono llegan casi al mismo tiempo y ambos pasan FA-01.
      if (e?.code === '23505') throw new ErrorNegocio('DUPLICADO', 'Ya existe una persona con ese correo o teléfono', 409);
      throw e;
    }
  }

  /** SF-01 buscar clientes. */
  // Arma el WHERE de forma dinámica: solo agrega los filtros que sí vienen en la petición.
  async buscarClientes(q?: string, estatus?: string) {
    const params: unknown[] = []; // valores para $1, $2…
    const filtros: string[] = []; // condiciones que se unirán con AND
    if (q?.trim()) {
      // ILIKE = LIKE sin distinguir mayúsculas; los % significan "cualquier texto antes/después"
      // $1: código, teléfono y correo se comparan tal cual (sin cambios).
      params.push(`%${q.trim()}%`);
      // $2 (O-04): el nombre completo se compara SIN acentos ni mayúsculas, así "ana lopez" encuentra a "Ana López".
      // Se normalizan los dos lados: el texto buscado aquí en TypeScript y la columna en SQL con translate(lower(...)).
      params.push(`%${normalizarTexto(q.trim())}%`);
      filtros.push(`(p.codigo ILIKE $1 OR p.telefono ILIKE $1 OR p.correo ILIKE $1
        OR translate(lower(p.nombres || ' ' || p.apellido_paterno || ' ' || coalesce(p.apellido_materno,'')), '${ACENTOS}', '${SIN_ACENTOS}') LIKE $2)`);
    }
    if (estatus === 'ACTIVO' || estatus === 'INACTIVO') {
      params.push(estatus);
      filtros.push(`c.estatus = $${params.length}`); // será $1 o $2 según si hubo búsqueda de texto
    }
    // Los alias entre comillas ("apellidoPaterno") hacen que el JSON use los nombres que espera index.html
    return this.ds.query(
      `SELECT p.codigo, p.nombres, p.apellido_paterno AS "apellidoPaterno", p.apellido_materno AS "apellidoMaterno",
              p.telefono, p.correo, c.estatus, c.conducta,
              EXISTS(SELECT 1 FROM plantilla_biometrica pb WHERE pb.id_persona = p.id_persona AND pb.activa = true) AS "huellaEnrolada"
         FROM cliente c JOIN persona p USING (id_persona)
        ${filtros.length ? 'WHERE ' + filtros.join(' AND ') : ''}
        ORDER BY p.apellido_paterno, p.nombres LIMIT 200`, params);
  }

  /**
   * Búsqueda 1:N por huella (CU-04, "Buscar por huella"): devuelve el cliente cuya huella activa se parece más a la
   * capturada, si supera el umbral. No guarda nada. Incluye clientes inactivos: la venta muestra por qué no se les cobra.
   */
  async identificarPorHuella(dto: IdentificarHuellaDto) {
    const plantilla = Buffer.from(dto.plantillaBase64, 'base64');
    if (!plantilla.length) throw new ErrorNegocio('DATOS_INVALIDOS', 'Plantilla de huella vacía', 422);
    const invalida = this.comparador.validar(plantilla);
    if (invalida) throw new ErrorNegocio('DATOS_INVALIDOS', invalida, 422);

    const guardadas = await this.ds.query(
      `SELECT pb.plantilla_cifrada, pb.vector_inicializacion, p.codigo, trim(p.nombres || ' ' || p.apellido_paterno) AS nombre
         FROM plantilla_biometrica pb JOIN cliente c USING (id_persona) JOIN persona p USING (id_persona)
        WHERE pb.activa = true AND pb.formato_plantilla = $1`, [this.comparador.formato(plantilla)]);
    let mejor: { codigo: string; nombre: string; sim: number } | null = null;
    for (const g of guardadas) {
      const sim = this.comparador.similitud(plantilla, this.cifrado.descifrar(g.plantilla_cifrada, g.vector_inicializacion));
      if (sim >= this.comparador.umbral(plantilla) && sim > (mejor?.sim ?? 0)) mejor = { codigo: g.codigo, nombre: g.nombre, sim };
      await new Promise((r) => setImmediate(r)); // comparar es pesado: deja atender otras peticiones entre huella y huella
    }
    if (!mejor) throw new ErrorNegocio('HUELLA_NO_ENCONTRADA', 'Ningún cliente tiene registrada esa huella', 404);
    return { codigo: mejor.codigo, nombre: mejor.nombre, similitud: Math.round(mejor.sim) };
  }

  /** FA-06: valida la fecha de nacimiento. La usan el alta (registrarCliente) y la edición (actualizarCliente). */
  private validarFechaNacimiento(fecha: string) {
    const invalida = (motivo: string) =>
      new ErrorNegocio('DATOS_INVALIDOS', 'La fecha de nacimiento no es válida', 422, { fechaNacimiento: motivo });
    // El DTO solo revisa el FORMATO. "2023-02-30" tiene buen formato pero no existe:
    // JavaScript la convierte en silencio al 2 de marzo y PostgreSQL la rechaza con un error 500.
    // Por eso se arma la fecha y se comprueba que el mes y el día no hayan cambiado.
    const [anio, mes, dia] = fecha.slice(0, 10).split('-').map(Number);
    const nac = new Date(Date.UTC(anio, mes - 1, dia));
    if (isNaN(nac.getTime()) || nac.getUTCMonth() !== mes - 1 || nac.getUTCDate() !== dia) throw invalida('Esa fecha no existe');
    if (nac > new Date()) throw invalida('No puede ser futura');
    if (anio <= 1800) throw invalida('Nadie tiene más de 200 años...');
  }

  /** Carga un cliente por su código visible de 5 dígitos (00001). Lanza 404 si no existe.
   *  Acepta el manejador de una transacción (m) para usarse dentro de ella. */
  private async cargarCliente(codigo: string, m: DataSource | EntityManager = this.ds) {
    const [row] = await m.query(
      `SELECT p.id_persona, p.codigo, p.nombres, p.apellido_paterno, p.apellido_materno,
              to_char(p.fecha_nacimiento,'YYYY-MM-DD') AS fecha_nacimiento, p.sexo,
              p.telefono, p.correo, p.direccion,
              c.estatus, c.observaciones_acceso, c.conducta,
              c.fecha_alta AS "fechaAlta", c.fecha_baja AS "fechaBaja", c.motivo_baja AS "motivoBaja"
         FROM cliente c JOIN persona p USING (id_persona)
        WHERE p.codigo = $1`, [codigo]);
    if (!row) throw new ErrorNegocio('NO_ENCONTRADO', 'No existe un cliente con ese código', 404);
    return row;
  }

  /** Ficha del cliente: datos, contacto y huellas ACTIVAS. Nunca devuelve la plantilla. */
  async obtenerFicha(codigo: string) {
    const c = await this.cargarCliente(codigo);
    const [contacto] = await this.ds.query(
      'SELECT nombre, telefono, parentesco FROM contacto_emergencia WHERE id_persona = $1', [c.id_persona]);
    // Solo dedo/calidad/fecha: la plantilla cifrada JAMÁS sale de la base de datos
    const huellas = await this.ds.query(
      `SELECT dedo, calidad, fecha_enrolamiento AS "fechaEnrolamiento"
         FROM plantilla_biometrica WHERE id_persona = $1 AND activa = true ORDER BY dedo`, [c.id_persona]);
    return {
      codigo: c.codigo, nombres: c.nombres,
      apellidoPaterno: c.apellido_paterno, apellidoMaterno: c.apellido_materno,
      fechaNacimiento: c.fecha_nacimiento, sexo: c.sexo, telefono: c.telefono, correo: c.correo,
      direccion: c.direccion, estatus: c.estatus, conducta: c.conducta,
      observacionesAcceso: c.observaciones_acceso,
      fechaAlta: c.fechaAlta, fechaBaja: c.fechaBaja, motivoBaja: c.motivoBaja,
      contactoEmergencia: contacto ?? null,
      huellas,
    };
  }

  /** SF-02 editar datos. Solo toca lo enviado; si nada cambia → 422 SIN_CAMBIOS.
   *  Audita por NOMBRES de los campos modificados, nunca por sus valores. */
  async actualizarCliente(codigo: string, dto: ActualizarClienteDto, idEmpleado: number) {
    const c = await this.cargarCliente(codigo);
    if (c.estatus === 'INACTIVO')
      throw new ErrorNegocio('CLIENTE_INACTIVO', 'No se puede editar un cliente inactivo; reactívalo primero', 409);

    // FA-06: la fecha de nacimiento (si viene) debe tener sentido
    if (dto.fechaNacimiento !== undefined) this.validarFechaNacimiento(dto.fechaNacimiento);

    // Normaliza: trim a textos y trata '' como null (sin valor)
    const norm = (v: any) => {
      const t = typeof v === 'string' ? v.trim() : v;
      return t === '' || t === undefined ? null : t;
    };

    // 1) Detecta QUÉ cambió: solo campos enviados y con valor distinto al actual.
    const cambiosPersona: Record<string, any> = {}; // columna -> valor nuevo
    const camposAuditados: string[] = [];           // nombres de campo (para la bitácora)
    const comparar = (campo: string, columna: string, valorNuevo: any, valorActual: any) => {
      if (valorNuevo === undefined) return;
      if (norm(valorNuevo) === norm(valorActual)) return;
      cambiosPersona[columna] = norm(valorNuevo);
      camposAuditados.push(campo);
    };
    comparar('nombres', 'nombres', dto.nombres, c.nombres);
    comparar('apellidoPaterno', 'apellido_paterno', dto.apellidoPaterno, c.apellido_paterno);
    comparar('apellidoMaterno', 'apellido_materno', dto.apellidoMaterno, c.apellido_materno);
    comparar('fechaNacimiento', 'fecha_nacimiento', dto.fechaNacimiento, c.fecha_nacimiento);
    comparar('sexo', 'sexo', dto.sexo, c.sexo);
    comparar('telefono', 'telefono', dto.telefono, c.telefono);
    comparar('correo', 'correo', dto.correo, c.correo);
    comparar('direccion', 'direccion', dto.direccion, c.direccion);

    // observaciones_acceso está en la tabla cliente, no en persona
    let nuevaObs = c.observaciones_acceso;
    let cambiaObs = false;
    if (dto.observacionesAcceso !== undefined && norm(dto.observacionesAcceso) !== norm(c.observaciones_acceso)) {
      nuevaObs = norm(dto.observacionesAcceso);
      cambiaObs = true;
      camposAuditados.push('observacionesAcceso');
    }

    // contacto de emergencia (cada subcampo por separado)
    const cambiosContacto: Record<string, any> = {};
    if (dto.contactoEmergencia) {
      const [ce] = await this.ds.query('SELECT nombre, telefono, parentesco FROM contacto_emergencia WHERE id_persona = $1', [c.id_persona]);
      const cmpCE = (campo: string, columna: string, nuevo: any, actual: any) => {
        if (nuevo === undefined) return;
        if (norm(nuevo) === norm(actual)) return;
        cambiosContacto[columna] = norm(nuevo);
        camposAuditados.push('contactoEmergencia.' + campo);
      };
      cmpCE('nombre', 'nombre', dto.contactoEmergencia.nombre, ce?.nombre);
      cmpCE('telefono', 'telefono', dto.contactoEmergencia.telefono, ce?.telefono);
      cmpCE('parentesco', 'parentesco', dto.contactoEmergencia.parentesco, ce?.parentesco);
    }

    // 2) ¿No cambió nada? → 422 SIN_CAMBIOS
    if (!camposAuditados.length)
      throw new ErrorNegocio('SIN_CAMBIOS', 'No se detectaron cambios para guardar', 422);

    // FA-08: sin huella activa, las observaciones de acceso siguen siendo obligatorias
    const [{ tiene }] = await this.ds.query(
      'SELECT EXISTS(SELECT 1 FROM plantilla_biometrica WHERE id_persona=$1 AND activa=true) AS tiene', [c.id_persona]);
    if (!tiene && !(nuevaObs && String(nuevaObs).trim()))
      throw new ErrorNegocio('MOTIVO_REQUERIDO', 'Sin huella activa, debes mantener el motivo en Observaciones de acceso', 422,
        { observacionesAcceso: 'Obligatorio cuando no hay huella activa' });

    // FA-01: correo/teléfono duplicados contra OTRAS personas
    if (cambiosPersona.correo != null || cambiosPersona.telefono != null) {
      const dup = await this.ds.query(
        `SELECT codigo FROM persona
          WHERE id_persona <> $1 AND (($2::text IS NOT NULL AND lower(correo)=lower($2)) OR ($3::text IS NOT NULL AND telefono=$3))`,
        [c.id_persona, cambiosPersona.correo ?? null, cambiosPersona.telefono ?? null]);
      if (dup.length) throw new ErrorNegocio('DUPLICADO', 'Ya existe otra persona con ese correo o teléfono', 409, undefined, { codigoExistente: dup[0].codigo });
    }

    // 3) Aplica los cambios en una transacción. Los nombres de columna son fijos (no vienen del usuario).
    try {
      await this.ds.transaction(async (m) => {
        const cols = Object.keys(cambiosPersona);
        if (cols.length) {
          const sets = cols.map((col, i) => `${col} = $${i + 2}`).join(', ');
          await m.query(`UPDATE persona SET ${sets} WHERE id_persona = $1`, [c.id_persona, ...cols.map((col) => cambiosPersona[col])]);
        }
        if (cambiaObs)
          await m.query('UPDATE cliente SET observaciones_acceso = $2 WHERE id_persona = $1', [c.id_persona, nuevaObs]);
        const colsCE = Object.keys(cambiosContacto);
        if (colsCE.length) {
          const sets = colsCE.map((col, i) => `${col} = $${i + 2}`).join(', ');
          await m.query(`UPDATE contacto_emergencia SET ${sets} WHERE id_persona = $1`, [c.id_persona, ...colsCE.map((col) => cambiosContacto[col])]);
        }
        await m.query(
          `INSERT INTO registro_auditoria (id_empleado, id_persona, accion, detalle, entidad_afectada, id_registro_afectado)
           VALUES ($1,$2,'MODIFICACION_CLIENTE',$3,'cliente',$2)`,
          [idEmpleado, c.id_persona, camposAuditados.join(', ')]);
      });
    } catch (e: any) {
      if (e?.code === '23505') throw new ErrorNegocio('DUPLICADO', 'Ya existe otra persona con ese correo o teléfono', 409);
      throw e;
    }
    return { codigo: c.codigo, camposActualizados: camposAuditados, mensaje: 'Datos actualizados correctamente' };
  }

  /** SF-03 enrolar/reenrolar huella (también FA-04: enrolar a quien se dio de alta sin huella).
   *  Desactiva la plantilla anterior del mismo dedo e inserta la nueva, todo en una transacción. */
  async enrolarHuella(codigo: string, dto: HuellaDto, idEmpleado: number) {
    const c = await this.cargarCliente(codigo);
    if (c.estatus === 'INACTIVO')
      throw new ErrorNegocio('CLIENTE_INACTIVO', 'No se puede enrolar la huella de un cliente inactivo; reactívalo primero', 409);

    // FA-02: calidad mínima
    if (dto.calidad < CALIDAD_MINIMA())
      throw new ErrorNegocio('CALIDAD_INSUFICIENTE', `La calidad de la huella (${dto.calidad}) es menor a ${CALIDAD_MINIMA()}. Vuelve a capturar.`, 422);

    const plantilla = Buffer.from(dto.plantillaBase64, 'base64');
    if (!plantilla.length) throw new ErrorNegocio('DATOS_INVALIDOS', 'Plantilla de huella vacía', 422);
    const invalida = this.comparador.validar(plantilla);
    if (invalida) throw new ErrorNegocio('DATOS_INVALIDOS', invalida, 422);

    // FA-05: huella duplicada contra plantillas ACTIVAS de OTRAS personas
    const otras = await this.ds.query(
      `SELECT pb.plantilla_cifrada, pb.vector_inicializacion, p.codigo
         FROM plantilla_biometrica pb JOIN persona p USING (id_persona)
        WHERE pb.activa = true AND pb.id_persona <> $1`, [c.id_persona]);
    for (const t of otras) {
      const sim = this.comparador.similitud(plantilla, this.cifrado.descifrar(t.plantilla_cifrada, t.vector_inicializacion));
      if (sim >= this.comparador.umbral(plantilla))
        throw new ErrorNegocio('HUELLA_DUPLICADA', 'Esta huella ya está enrolada en otra persona', 409, undefined,
          { codigoExistente: t.codigo, similitud: Math.round(sim) });
    }

    const enc = this.cifrado.cifrar(plantilla); // RE-02: nunca se guarda sin cifrar
    const reenrolado = await this.ds.transaction(async (m) => {
      // ¿Ya existía plantilla activa de ese dedo? → es reenrolamiento: se desactiva la anterior
      const prev = await m.query('SELECT id_plantilla FROM plantilla_biometrica WHERE id_persona=$1 AND dedo=$2 AND activa=true', [c.id_persona, dto.dedo]);
      const esRe = prev.length > 0;
      if (esRe) await m.query('UPDATE plantilla_biometrica SET activa=false WHERE id_plantilla=$1', [prev[0].id_plantilla]);
      const [ins] = await m.query(
        `INSERT INTO plantilla_biometrica (id_persona, dedo, plantilla_cifrada, vector_inicializacion, calidad, formato_plantilla, version_sdk, activa)
         VALUES ($1,$2,$3,$4,$5,$6,'0',true) RETURNING id_plantilla`,
        [c.id_persona, dto.dedo, enc.cifrado, enc.iv, dto.calidad, this.comparador.formato(plantilla)]);
      await m.query(
        `INSERT INTO registro_auditoria (id_empleado, id_persona, accion, detalle, entidad_afectada, id_registro_afectado)
         VALUES ($1,$2,$3,$4,'plantilla_biometrica',$5)`,
        [idEmpleado, c.id_persona, esRe ? 'REENROLAMIENTO_HUELLA' : 'ENROLAMIENTO_HUELLA', `dedo ${dto.dedo}, calidad ${dto.calidad}`, ins.id_plantilla]);
      return esRe;
    });
    return { codigo: c.codigo, dedo: dto.dedo, calidad: dto.calidad, reenrolado,
      mensaje: reenrolado ? 'Huella reenrolada correctamente' : 'Huella enrolada correctamente' };
  }

  /** SF-04 dar de baja (lógica): estatus INACTIVO con fecha y motivo. */
  async darDeBaja(codigo: string, dto: DarDeBajaDto, idEmpleado: number) {
    const c = await this.cargarCliente(codigo);
    if (c.estatus === 'INACTIVO') throw new ErrorNegocio('YA_INACTIVO', 'El cliente ya está inactivo', 409);
    await this.ds.transaction(async (m) => {
      await m.query(`UPDATE cliente SET estatus='INACTIVO', fecha_baja=CURRENT_TIMESTAMP, motivo_baja=$2 WHERE id_persona=$1`,
        [c.id_persona, dto.motivo.trim()]);
      await m.query(
        `INSERT INTO registro_auditoria (id_empleado, id_persona, accion, motivo, entidad_afectada, id_registro_afectado)
         VALUES ($1,$2,'BAJA_CLIENTE',$3,'cliente',$2)`, [idEmpleado, c.id_persona, dto.motivo.trim()]);
    });
    return { codigo: c.codigo, estatus: 'INACTIVO', mensaje: 'Cliente dado de baja correctamente' };
  }

  /** SF-04 reactivar: estatus ACTIVO; limpia fecha_baja y motivo_baja. */
  async reactivar(codigo: string, idEmpleado: number) {
    const c = await this.cargarCliente(codigo);
    if (c.estatus === 'ACTIVO') throw new ErrorNegocio('YA_ACTIVO', 'El cliente ya está activo', 409);
    await this.ds.transaction(async (m) => {
      await m.query(`UPDATE cliente SET estatus='ACTIVO', fecha_baja=NULL, motivo_baja=NULL WHERE id_persona=$1`, [c.id_persona]);
      await m.query(
        `INSERT INTO registro_auditoria (id_empleado, id_persona, accion, entidad_afectada, id_registro_afectado)
         VALUES ($1,$2,'REACTIVACION_CLIENTE','cliente',$2)`, [idEmpleado, c.id_persona]);
    });
    return { codigo: c.codigo, estatus: 'ACTIVO', mensaje: 'Cliente reactivado correctamente' };
  }
}
