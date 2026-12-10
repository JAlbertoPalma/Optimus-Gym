// SERVICIO DE PLANES: reglas de negocio del CU-03 Administrar membresías. Lo llama planes.controller.ts.
//
// El catálogo es tipo_membresia: CU-04 vende de aquí (precio, duración, días de venta) y CU-10 agrupa por plan.
// Reglas principales:
//  - Los planes no se borran (RE-02): se desactivan. Así el historial y los reportes conservan su nombre.
//  - Cambiar precio o duración solo afecta ventas NUEVAS (RE-01): cada pago guarda una copia del plan con que se vendió.
//  - Nombre único sin distinguir mayúsculas ni acentos (RE-03): lo revisa el servicio y lo garantiza un índice (migración 0006).
//  - Cada cambio va en una transacción junto con su registro de auditoría (RE-05).
import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { normalizarTexto } from '../clientes/clientes.service';
import { ErrorNegocio, esErrorDeConexion } from '../comun/errores';
import { aCentavos, describirDiasVenta } from '../ventas/calculos-venta';
import { CrearPlanDto, EditarPlanDto, FiltroPlanesDto } from './planes.dto';

// Mismas letras que normalizarTexto() y que el índice ux_tipo_membresia_nombre_norm (migración 0006)
const NOMBRE_NORM = (col: string) => `translate(lower(${col}), 'áéíóúüñàèìòù', 'aeiouunaeiou')`;

// Membresía ACTUAL de cada cliente = la última que se le vendió sin cancelar (misma regla que ventas.service.ts).
// Es "vigente" si hoy está entre su inicio y su fin. Las reemplazadas ya no cuentan.
const ACTUALES = `
  SELECT DISTINCT ON (mc.id_cliente) mc.id_tipo, mc.fecha_inicio, mc.fecha_fin
    FROM membresia_contratada mc
   WHERE NOT EXISTS (SELECT 1 FROM pago pc WHERE pc.id_membresia = mc.id_membresia AND pc.estatus = 'CANCELADO')
   ORDER BY mc.id_cliente, mc.fecha_fin DESC, mc.id_membresia DESC`;

const MSG_FA06 = 'No fue posible guardar el plan. No se guardó ningún dato.';

type Conexion = DataSource | EntityManager;

interface PlanFila {
  idTipo: number; nombre: string; duracionDias: number; precio: number; detalles: string | null;
  diasSemana: number[]; diasMes: number[] | null; activa: boolean;
}

@Injectable()
export class PlanesService {
  constructor(private readonly ds: DataSource) {}

  /** SF-01: catálogo con búsqueda, filtro de estado e indicadores de la pantalla "Planes de membresía". */
  async listar(f: FiltroPlanesDto) {
    const cond: string[] = [];
    const params: unknown[] = [];
    if (f.q) {
      params.push(`%${normalizarTexto(f.q)}%`);
      cond.push(`${NOMBRE_NORM('t.nombre')} LIKE $${params.length}`);
    }
    if (f.estado === 'ACTIVOS') cond.push('t.activa');
    if (f.estado === 'INACTIVOS') cond.push('NOT t.activa');

    const filas = await this.ds.query(
      `WITH actuales AS (${ACTUALES}),
            vigentes AS (SELECT id_tipo, count(*)::int AS n FROM actuales WHERE CURRENT_DATE BETWEEN fecha_inicio AND fecha_fin GROUP BY id_tipo),
            vendidas AS (SELECT id_tipo, count(*)::int AS n FROM membresia_contratada GROUP BY id_tipo)
       SELECT ${this.columnas('t')}, coalesce(v.n, 0) AS vigentes, coalesce(s.n, 0) AS ventas
         FROM tipo_membresia t
         LEFT JOIN vigentes v USING (id_tipo)
         LEFT JOIN vendidas s USING (id_tipo)
        ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''}
        ORDER BY t.activa DESC, t.duracion_dias, t.nombre`, params);

    // Indicadores del catálogo completo (no dependen de la búsqueda)
    const [ind] = await this.ds.query(
      `WITH actuales AS (${ACTUALES})
       SELECT (SELECT count(*)::int FROM tipo_membresia WHERE activa) AS activos,
              (SELECT count(*)::int FROM tipo_membresia WHERE NOT activa) AS inactivos,
              (SELECT count(*)::int FROM actuales WHERE CURRENT_DATE BETWEEN fecha_inicio AND fecha_fin) AS "membresiasVigentes"`);
    // Plan más vendido del mes: ventas pagadas desde el día 1 del mes actual (hora local, ver comun/zona-horaria.ts)
    const [top] = await this.ds.query(
      `SELECT t.nombre, count(*)::int AS ventas
         FROM pago pa JOIN membresia_contratada mc USING (id_membresia) JOIN tipo_membresia t ON t.id_tipo = mc.id_tipo
        WHERE pa.estatus = 'PAGADO' AND pa.fecha_hora >= date_trunc('month', CURRENT_DATE)
        GROUP BY t.id_tipo, t.nombre ORDER BY ventas DESC, t.nombre LIMIT 1`);

    return {
      indicadores: { ...ind, masVendidoMes: top ?? null },
      planes: filas.map((p: any) => ({
        ...this.aPlan(p), vigentes: p.vigentes, ventas: p.ventas,
        nombreEditable: p.ventas === 0, // SF-02 paso 3 (propuesta): el nombre solo cambia si el plan no tiene ventas
      })),
    };
  }

  /** Un plan (para el formulario "Editar plan"), con sus membresías vigentes. */
  async obtener(id: number) {
    const p = await this.cargar(id, this.ds);
    const { vigentes, ventas } = await this.conteos(id, this.ds);
    return { ...p, vigentes, ventas, nombreEditable: ventas === 0 };
  }

  /** FB-01: alta de un plan. Queda Activo y disponible de inmediato en CU-04 (RE-07). */
  async crear(dto: CrearPlanDto, idEmpleado: number) {
    return this.guardar(async (m) => {
      await this.revisarNombre(m, dto.nombre); // FA-03
      const [r] = await m.query(
        `INSERT INTO tipo_membresia (nombre, duracion_dias, precio, detalles, dias_semana, dias_disponibles, activa)
         VALUES ($1,$2,$3,$4,$5,$6,true) RETURNING id_tipo`,
        [dto.nombre, dto.duracionDias, dto.precio, dto.detalles ?? null, dto.diasSemana, dto.diasMes?.length ? dto.diasMes : null]);
      const plan = await this.cargar(r.id_tipo, m);
      await this.auditar(m, idEmpleado, 'ALTA_PLAN', plan.idTipo,
        `${plan.nombre} · ${plan.duracionDias} días · $${plan.precio.toFixed(2)} · ${describirDiasVenta(plan.diasMes, plan.diasSemana)}`);
      return { plan, mensaje: 'Plan registrado correctamente.' };
    });
  }

  /**
   * SF-02: edita solo lo enviado. Sin cambios → 422 SIN_CAMBIOS.
   * FA-08: si cambia el precio o la duración y hay membresías vigentes, la primera llamada (sin confirmado)
   * NO guarda: devuelve requiereConfirmacion para que la pantalla muestre el aviso y repita con confirmado = true.
   */
  async editar(id: number, dto: EditarPlanDto, idEmpleado: number) {
    return this.guardar(async (m) => {
      const antes = await this.cargar(id, m, true);
      const despues: PlanFila = {
        ...antes,
        nombre: dto.nombre ?? antes.nombre,
        duracionDias: dto.duracionDias ?? antes.duracionDias,
        precio: dto.precio ?? antes.precio,
        diasSemana: dto.diasSemana ?? antes.diasSemana,
        diasMes: dto.diasMes === undefined ? antes.diasMes : dto.diasMes?.length ? dto.diasMes : null,
        detalles: dto.detalles === undefined ? antes.detalles : dto.detalles,
      };

      const cambios = this.diferencias(antes, despues);
      if (!cambios.length) throw new ErrorNegocio('SIN_CAMBIOS', 'No hay cambios que guardar.', 422);

      const { vigentes, ventas } = await this.conteos(id, m);
      if (despues.nombre !== antes.nombre) {
        if (ventas > 0)
          throw new ErrorNegocio('NOMBRE_NO_EDITABLE', 'El nombre no se puede cambiar porque el plan ya tiene ventas registradas.', 409,
            { nombre: 'El plan ya tiene ventas' });
        await this.revisarNombre(m, despues.nombre, id);
      }

      const cambiaCobro = aCentavos(despues.precio) !== aCentavos(antes.precio) || despues.duracionDias !== antes.duracionDias;
      if (cambiaCobro && vigentes > 0 && !dto.confirmado)
        return {
          requiereConfirmacion: true, vigentes, precioAnterior: antes.precio, duracionAnterior: antes.duracionDias,
          mensaje: `${vigentes} ${vigentes === 1 ? 'membresía vigente conserva' : 'membresías vigentes conservan'} el precio y la duración con que se vendieron. El cambio aplica solo a ventas nuevas.`,
        };

      await m.query(
        `UPDATE tipo_membresia SET nombre=$2, duracion_dias=$3, precio=$4, detalles=$5, dias_semana=$6, dias_disponibles=$7 WHERE id_tipo=$1`,
        [id, despues.nombre, despues.duracionDias, despues.precio, despues.detalles, despues.diasSemana, despues.diasMes]);
      await this.auditar(m, idEmpleado, 'MODIFICACION_PLAN', id, `${antes.nombre}: ${cambios.join('; ')}`);
      return { requiereConfirmacion: false, plan: await this.cargar(id, m), mensaje: 'Plan actualizado correctamente.' };
    });
  }

  /** SF-03: desactiva (no borra). FA-04: si es el único plan activo, pide confirmación antes. */
  async desactivar(id: number, confirmado: boolean, idEmpleado: number) {
    return this.guardar(async (m) => {
      // Bloquea los planes activos: dos desactivaciones simultáneas no pueden dejar el catálogo vacío sin aviso
      const activos: { id_tipo: number }[] = await m.query('SELECT id_tipo FROM tipo_membresia WHERE activa ORDER BY id_tipo FOR UPDATE');
      const plan = await this.cargar(id, m);
      if (!plan.activa) throw new ErrorNegocio('YA_INACTIVO', 'El plan ya está inactivo.', 409);
      const { vigentes } = await this.conteos(id, m);
      if (activos.length === 1 && !confirmado)
        return {
          requiereConfirmacion: true, vigentes,
          mensaje: 'Es el único plan activo. Sin planes activos no podrán registrarse ventas.',
        };
      await m.query('UPDATE tipo_membresia SET activa = false WHERE id_tipo = $1', [id]);
      await this.auditar(m, idEmpleado, 'DESACTIVACION_PLAN', id, `${plan.nombre} · ${vigentes} membresías vigentes no se afectan`);
      return { requiereConfirmacion: false, plan: { ...plan, activa: false }, mensaje: 'Plan desactivado correctamente.' };
    });
  }

  /** SF-04: vuelve a ofrecer el plan en CU-04. */
  async activar(id: number, idEmpleado: number) {
    return this.guardar(async (m) => {
      const plan = await this.cargar(id, m, true);
      if (plan.activa) throw new ErrorNegocio('YA_ACTIVO', 'El plan ya está activo.', 409);
      await m.query('UPDATE tipo_membresia SET activa = true WHERE id_tipo = $1', [id]);
      await this.auditar(m, idEmpleado, 'ACTIVACION_PLAN', id, plan.nombre);
      return { plan: { ...plan, activa: true }, mensaje: 'Plan activado correctamente.' };
    });
  }

  // ------------------------------------------------------------------ auxiliares

  /** Ejecuta la operación en una transacción. FA-06: si algo falla, no queda ningún cambio ni auditoría. */
  private async guardar<T>(op: (m: EntityManager) => Promise<T>): Promise<T> {
    try {
      return await this.ds.transaction(op);
    } catch (e: any) {
      if (e instanceof ErrorNegocio) throw e;
      // Dos altas simultáneas con el mismo nombre: la segunda la detiene el índice único
      if (e?.code === '23505' && String(e?.constraint ?? '').includes('nombre'))
        throw new ErrorNegocio('NOMBRE_DUPLICADO', 'Ya existe un plan con ese nombre.', 409, { nombre: 'Ya existe un plan con ese nombre.' });
      if (esErrorDeConexion(e)) throw new ErrorNegocio('BD_NO_DISPONIBLE', MSG_FA06, 503);
      console.error(e);
      throw new ErrorNegocio('ERROR_GUARDAR_PLAN', MSG_FA06, 500);
    }
  }

  private columnas(t: string) {
    return `${t}.id_tipo AS "idTipo", ${t}.nombre, ${t}.duracion_dias AS "duracionDias", ${t}.precio, ${t}.detalles,
            ${t}.dias_semana AS "diasSemana", ${t}.dias_disponibles AS "diasMes", ${t}.activa`;
  }

  private aPlan(p: any): PlanFila {
    return {
      idTipo: p.idTipo, nombre: p.nombre, duracionDias: p.duracionDias, precio: Number(p.precio), detalles: p.detalles,
      diasSemana: p.diasSemana, diasMes: p.diasMes?.length ? p.diasMes : null, activa: p.activa,
    };
  }

  /** Plan por id; 404 si no existe. Con bloquear=true toma un candado de fila (dentro de una transacción). */
  private async cargar(id: number, m: Conexion, bloquear = false): Promise<PlanFila> {
    const [p] = await m.query(`SELECT ${this.columnas('t')} FROM tipo_membresia t WHERE t.id_tipo = $1 ${bloquear ? 'FOR UPDATE' : ''}`, [id]);
    if (!p) throw new ErrorNegocio('NO_ENCONTRADO', 'No existe el plan seleccionado.', 404);
    return this.aPlan(p);
  }

  /** Membresías vigentes del plan (FA-08, SF-03) y ventas totales (¿se puede cambiar el nombre?). */
  private async conteos(id: number, m: Conexion): Promise<{ vigentes: number; ventas: number }> {
    const [r] = await m.query(
      `WITH actuales AS (${ACTUALES})
       SELECT (SELECT count(*)::int FROM actuales WHERE id_tipo = $1 AND CURRENT_DATE BETWEEN fecha_inicio AND fecha_fin) AS vigentes,
              (SELECT count(*)::int FROM membresia_contratada WHERE id_tipo = $1) AS ventas`, [id]);
    return r;
  }

  /** FA-03: no puede haber otro plan con el mismo nombre (sin distinguir mayúsculas ni acentos). */
  private async revisarNombre(m: Conexion, nombre: string, excepto = 0) {
    const [r] = await m.query(
      `SELECT nombre FROM tipo_membresia WHERE ${NOMBRE_NORM('nombre')} = $1 AND id_tipo <> $2`, [normalizarTexto(nombre), excepto]);
    if (r) throw new ErrorNegocio('NOMBRE_DUPLICADO', 'Ya existe un plan con ese nombre.', 409, { nombre: 'Ya existe un plan con ese nombre.' },
      { planExistente: r.nombre });
  }

  /** Lista de cambios "campo: antes → después" para la auditoría de MODIFICACION_PLAN. */
  private diferencias(a: PlanFila, d: PlanFila): string[] {
    const dias = (x: number[] | null) => (x?.length ? x.join(',') : 'todos');
    const out: string[] = [];
    if (a.nombre !== d.nombre) out.push(`nombre: ${a.nombre} → ${d.nombre}`);
    if (a.duracionDias !== d.duracionDias) out.push(`duración: ${a.duracionDias} → ${d.duracionDias} días`);
    if (aCentavos(a.precio) !== aCentavos(d.precio)) out.push(`precio: $${a.precio.toFixed(2)} → $${d.precio.toFixed(2)}`);
    if (dias(a.diasSemana) !== dias(d.diasSemana)) out.push(`días de la semana: ${dias(a.diasSemana)} → ${dias(d.diasSemana)}`);
    if (dias(a.diasMes) !== dias(d.diasMes)) out.push(`días del mes: ${dias(a.diasMes)} → ${dias(d.diasMes)}`);
    if ((a.detalles ?? '') !== (d.detalles ?? '')) out.push('detalles');
    return out;
  }

  private async auditar(m: EntityManager, idEmpleado: number, accion: string, idTipo: number, detalle: string) {
    await m.query(
      `INSERT INTO registro_auditoria (id_empleado, accion, detalle, entidad_afectada, id_registro_afectado) VALUES ($1,$2,$3,'tipo_membresia',$4)`,
      [idEmpleado, accion, detalle.slice(0, 400), idTipo]);
  }
}
