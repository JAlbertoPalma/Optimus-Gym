// Pruebas de humo del ALTA de cliente (CU-02: FB-01, FA-01, FA-02, FA-05, FA-06, FA-08, SF-01 y O-04).
// Se ejecutan con la API encendida:  npm run api:probar
// Son RE-EJECUTABLES: cada corrida usa teléfono, correo y huella ALEATORIOS.
import 'dotenv/config';
import { sql, llamarApi } from './sesion-prueba';
import { randomBytes } from 'crypto';
let ok = 0, fallos = 0;
function chequear(nombre: string, cond: boolean, extra = '') {
  console.log(`${cond ? '  ✔' : '  ✘'} ${nombre}${cond ? '' : '  → ' + extra}`);
  cond ? ok++ : fallos++;
}
// Desde C1 todas las rutas exigen sesión: llamarApi (sesion-prueba.ts) entra como admin y manda el token.
const llamar = (m: string, ruta: string, cuerpo?: unknown) => llamarApi(m, ruta, cuerpo);
// Antes la huella era siempre la misma (calculada con una fórmula fija), así que en la
// segunda corrida el alta FB-01 chocaba con la huella guardada en la primera.
const sufijo = Array.from(randomBytes(6), (b) => b % 10).join('');     // 6 dígitos aleatorios
const huellaPrincipal = randomBytes(64).toString('base64');             // la del alta FB-01; FA-05 la repite a propósito
const huellaNueva = () => randomBytes(64).toString('base64');           // una distinta en cada llamada
// Los dos índices (2 = derecho, obligatorio; 7 = izquierdo, opcional), con plantillas nuevas
const dosIndices = (calidad = 90) => [{ dedo: 2, plantillaBase64: huellaNueva(), calidad }, { dedo: 7, plantillaBase64: huellaNueva(), calidad }];
const alta = (o: any = {}) => ({
  nombres: 'Ana', apellidoPaterno: 'López', apellidoMaterno: 'Ruiz', fechaNacimiento: '1998-05-14', sexo: 'F',
  telefono: '644' + sufijo + '1', correo: `ana${sufijo}@correo.com`,
  contactoEmergencia: { nombre: 'Luis López', telefono: '6441112233', parentesco: 'Padre' },
  huellas: [{ dedo: 2, plantillaBase64: huellaPrincipal, calidad: 88 }, { dedo: 7, plantillaBase64: huellaNueva(), calidad: 88 }], ...o,
});

(async () => {
  console.log('Pruebas de humo · CU-02 registrarCliente');
  let r = await llamar('GET', '/health');
  chequear('GET /health responde ok', r.estado === 200 && r.json.estado === 'ok');

  r = await llamar('POST', '/api/v1/clientes', alta());
  chequear('FB-01 alta con huella → 201 y código de 5 dígitos', r.estado === 201 && /^\d{5}$/.test(r.json.codigo), JSON.stringify(r.json));
  const codigoPrincipal = r.json.codigo;

  r = await llamar('POST', '/api/v1/clientes', alta({ telefono: '644' + sufijo + '9', huellas: dosIndices() }));
  chequear('FA-01 correo repetido → 409 DUPLICADO', r.estado === 409 && r.json.codigo === 'DUPLICADO', JSON.stringify(r.json));
  r = await llamar('POST', '/api/v1/clientes', alta({ correo: `otro${sufijo}@correo.com`, huellas: dosIndices() }));
  chequear('FA-01 teléfono repetido → 409 DUPLICADO', r.estado === 409 && r.json.codigo === 'DUPLICADO', JSON.stringify(r.json));

  r = await llamar('POST', '/api/v1/clientes', alta({ telefono: '644' + sufijo + '2', correo: `b${sufijo}@correo.com` }));
  chequear('FA-05 huella duplicada → 409 HUELLA_DUPLICADA', r.estado === 409 && r.json.codigo === 'HUELLA_DUPLICADA', JSON.stringify(r.json));

  r = await llamar('POST', '/api/v1/clientes', alta({ telefono: '644' + sufijo + '3', correo: `c${sufijo}@correo.com`, huellas: [{ dedo: 2, plantillaBase64: huellaNueva(), calidad: 40 }, { dedo: 7, plantillaBase64: huellaNueva(), calidad: 90 }] }));
  chequear('FA-02 calidad baja → 422 CALIDAD_INSUFICIENTE', r.estado === 422 && r.json.codigo === 'CALIDAD_INSUFICIENTE', JSON.stringify(r.json));

  r = await llamar('POST', '/api/v1/clientes', alta({ telefono: '123', correo: `d${sufijo}@correo.com` }));
  chequear('FA-06 teléfono inválido → 422 con campo', r.estado === 422 && !!r.json.campos?.telefono, JSON.stringify(r.json));
  r = await llamar('POST', '/api/v1/clientes', alta({ telefono: '644' + sufijo + '4', correo: 'no-es-correo' }));
  chequear('FA-06 correo inválido → 422 con campo', r.estado === 422 && !!r.json.campos?.correo, JSON.stringify(r.json));
  // Correo opcional: sin correo, o vacío, se registra; y dos clientes sin correo no chocan entre sí
  r = await llamar('POST', '/api/v1/clientes', alta({ telefono: '641' + sufijo + '1', correo: undefined, huellas: dosIndices() }));
  chequear('Alta sin correo → 201', r.estado === 201, JSON.stringify(r.json));
  const sinCorreo = r.json.codigo;
  r = await llamar('POST', '/api/v1/clientes', alta({ telefono: '641' + sufijo + '2', correo: '  ', huellas: dosIndices() }));
  chequear('Alta con correo vacío → 201 (dos clientes sin correo)', r.estado === 201, JSON.stringify(r.json));
  r = await llamar('GET', '/api/v1/clientes/' + sinCorreo);
  chequear('Ficha de cliente sin correo → correo null', r.estado === 200 && r.json.correo === null, JSON.stringify(r.json));
  r = await llamar('PATCH', '/api/v1/clientes/' + sinCorreo, { correo: `s${sufijo}@correo.com` });
  chequear('Editar: agregar el correo después → 200', r.estado === 200, JSON.stringify(r.json));
  r = await llamar('PATCH', '/api/v1/clientes/' + sinCorreo, { correo: '' });
  const f2 = await llamar('GET', '/api/v1/clientes/' + sinCorreo);
  chequear('Editar: quitar el correo → 200 y queda null', r.estado === 200 && f2.json.correo === null, JSON.stringify(r.json));

  // Buscar por huella (CU-04)
  r = await llamar('POST', '/api/v1/clientes/identificar', { plantillaBase64: huellaPrincipal });
  chequear('Buscar por huella → encuentra a su cliente y no expone la plantilla', r.estado === 200 && r.json.codigo === codigoPrincipal && !/plantilla/i.test(JSON.stringify(r.json)), JSON.stringify(r.json));
  r = await llamar('POST', '/api/v1/clientes/identificar', { plantillaBase64: huellaNueva() });
  chequear('Buscar por huella desconocida → 404 HUELLA_NO_ENCONTRADA', r.estado === 404 && r.json.codigo === 'HUELLA_NO_ENCONTRADA', JSON.stringify(r.json));
  // Panel: saludo por huella
  r = await llamar('POST', '/api/v1/acceso/saludo', { plantillaBase64: huellaPrincipal });
  chequear('Saludo: cliente sin membresía → saluda por su nombre', r.estado === 200 && r.json.nombre === 'Ana' && r.json.estado === 'SIN_MEMBRESIA', JSON.stringify(r.json));
  chequear('Saludo: no expone código, teléfono ni plantilla', !/codigo|telefono|plantilla/i.test(JSON.stringify(r.json)), JSON.stringify(r.json));
  r = await llamar('POST', '/api/v1/acceso/saludo', { plantillaBase64: huellaNueva() });
  chequear('Saludo: huella desconocida → 404 HUELLA_NO_ENCONTRADA', r.estado === 404 && r.json.codigo === 'HUELLA_NO_ENCONTRADA', JSON.stringify(r.json));
  r = await llamar('POST', '/api/v1/acceso/saludo', { codigo: codigoPrincipal });
  chequear('Saludo: con el código del cliente → lo saluda igual', r.estado === 200 && r.json.nombre === 'Ana' && r.json.estado === 'SIN_MEMBRESIA', JSON.stringify(r.json));
  r = await llamar('POST', '/api/v1/acceso/saludo', { codigo: '00000' });
  chequear('Saludo: código que no existe → 404 NO_ENCONTRADO', r.estado === 404 && r.json.codigo === 'NO_ENCONTRADO', JSON.stringify(r.json));
  r = await llamar('POST', '/api/v1/acceso/saludo', { codigo: '12a' });
  chequear('Saludo: código mal escrito → 422', r.estado === 422, JSON.stringify(r.json));
  r = await llamar('POST', '/api/v1/acceso/saludo', {});
  chequear('Saludo: sin huella ni código → 422', r.estado === 422, JSON.stringify(r.json));
  const [idp] = await sql('SELECT id_persona FROM persona WHERE codigo = $1', [codigoPrincipal]);
  const [mem] = await sql(`INSERT INTO membresia_contratada (id_cliente, id_tipo, fecha_inicio, fecha_fin)
    SELECT $1, min(id_tipo), CURRENT_DATE - 10, CURRENT_DATE + 19 FROM tipo_membresia RETURNING id_membresia`, [idp.id_persona]);
  const saludar = async (dias: number) => {
    await sql('UPDATE membresia_contratada SET fecha_fin = CURRENT_DATE + $2::int WHERE id_membresia = $1', [mem.id_membresia, dias]);
    return (await llamar('POST', '/api/v1/acceso/saludo', { plantillaBase64: huellaPrincipal })).json;
  };
  let sal = await saludar(19);
  chequear('Saludo: membresía vigente → le quedan 19 días', sal.estado === 'VIGENTE' && sal.diasRestantes === 19, JSON.stringify(sal));
  sal = await saludar(0);
  chequear('Saludo: vence hoy → vigente con 0 días', sal.estado === 'VIGENTE' && sal.diasRestantes === 0, JSON.stringify(sal));
  sal = await saludar(-1);
  chequear('Saludo: venció ayer → VENCIDA', sal.estado === 'VENCIDA' && !!sal.fechaFin, JSON.stringify(sal));
  await sql(`UPDATE cliente SET conducta = 'VETADO' WHERE id_persona = $1`, [idp.id_persona]);
  sal = await saludar(19);
  chequear('Saludo: cliente vetado → pasa a recepción, sin decir el motivo', sal.estado === 'RECEPCION' && !/vetad/i.test(JSON.stringify(sal)), JSON.stringify(sal));
  await sql(`UPDATE cliente SET conducta = 'NORMAL' WHERE id_persona = $1`, [idp.id_persona]);
  await sql('DELETE FROM membresia_contratada WHERE id_membresia = $1', [mem.id_membresia]);

  r = await llamar('POST', '/api/v1/clientes/identificar', {});
  chequear('Buscar sin huella → 422', r.estado === 422, JSON.stringify(r.json));

  r = await llamar('POST', '/api/v1/clientes', alta({ telefono: '644' + sufijo + '6', correo: `f${sufijo}@correo.com`, fechaNacimiento: '2001-02-30' }));
  chequear('FA-06 fecha inexistente (30-feb) → 422 con campo', r.estado === 422 && !!r.json.campos?.fechaNacimiento, JSON.stringify(r.json));
  r = await llamar('POST', '/api/v1/clientes', alta({ telefono: '644' + sufijo + '7', correo: `g${sufijo}@correo.com`, huellas: [{ dedo: 2, plantillaBase64: 'A'.repeat(33000), calidad: 90 }, { dedo: 7, plantillaBase64: huellaNueva(), calidad: 90 }] }));
  chequear('FA-06 plantilla demasiado grande → 422 con campo', r.estado === 422 && !!r.json.campos?.['huellas.0.plantillaBase64'], JSON.stringify(r.json));

  // ---- Índice derecho obligatorio + dedos opcionales ----
  r = await llamar('POST', '/api/v1/clientes', alta({ telefono: '643' + sufijo + '0', correo: `d${sufijo}@correo.com`, huellas: [{ dedo: 2, plantillaBase64: huellaNueva(), calidad: 90 }] }));
  chequear('Solo el índice derecho → 201', r.estado === 201 && r.json.huellasEnroladas === 1, JSON.stringify(r.json));
  r = await llamar('POST', '/api/v1/clientes', alta({ telefono: '644' + sufijo + '0', correo: `i${sufijo}@correo.com`, huellas: [{ dedo: 1, plantillaBase64: huellaNueva(), calidad: 90 }, { dedo: 7, plantillaBase64: huellaNueva(), calidad: 90 }] }));
  chequear('Sin el índice derecho → 422 HUELLAS_OBLIGATORIAS', r.estado === 422 && r.json.codigo === 'HUELLAS_OBLIGATORIAS', JSON.stringify(r.json));
  r = await llamar('POST', '/api/v1/clientes', alta({ telefono: '644' + sufijo + '0', correo: `i${sufijo}@correo.com`, huellas: [...dosIndices(), { dedo: 2, plantillaBase64: huellaNueva(), calidad: 90 }] }));
  chequear('Mismo dedo dos veces → 422 DEDO_REPETIDO', r.estado === 422 && r.json.codigo === 'DEDO_REPETIDO', JSON.stringify(r.json));
  const igual = huellaNueva();
  r = await llamar('POST', '/api/v1/clientes', alta({ telefono: '644' + sufijo + '0', correo: `i${sufijo}@correo.com`, huellas: [{ dedo: 2, plantillaBase64: igual, calidad: 90 }, { dedo: 7, plantillaBase64: igual, calidad: 90 }] }));
  chequear('Misma huella capturada en dos dedos → 422 MISMA_HUELLA', r.estado === 422 && r.json.codigo === 'MISMA_HUELLA', JSON.stringify(r.json));

  r = await llamar('POST', '/api/v1/clientes', alta({ telefono: '644' + sufijo + '5', correo: `e${sufijo}@correo.com`, huellas: undefined }));
  chequear('FA-08 sin huella y sin motivo → 422', r.estado === 422 && r.json.codigo === 'MOTIVO_REQUERIDO', JSON.stringify(r.json));
  r = await llamar('POST', '/api/v1/clientes', alta({ telefono: '644' + sufijo + '5', correo: `e${sufijo}@correo.com`, huellas: undefined, observacionesAcceso: 'Sin dedos aptos para lector' }));
  chequear('FA-08 sin huella con motivo → 201', r.estado === 201 && r.json.huellaEnrolada === false, JSON.stringify(r.json));

  r = await llamar('GET', '/api/v1/clientes?q=' + encodeURIComponent('López'));
  chequear('SF-01 búsqueda por nombre devuelve ≥ 2', r.estado === 200 && r.json.length >= 2, JSON.stringify(r.json));
  r = await llamar('GET', '/api/v1/clientes?estatus=ACTIVO');
  chequear('SF-01 filtro por estatus', r.estado === 200 && Array.isArray(r.json));

  // O-04 (CP-27): la búsqueda por nombre no distingue acentos ni mayúsculas.
  // Se da de alta un cliente con acentos y un apellido único por corrida (los dígitos del sufijo pasados a letras),
  // para no depender de los muchos "Ana López" que dejan las corridas anteriores.
  const letras = [...sufijo].map((d) => 'abcdefghij'[Number(d)]).join('');
  const altaAcentos = await llamar('POST', '/api/v1/clientes', alta({
    nombres: 'Íñigo', apellidoPaterno: 'Núñez', apellidoMaterno: 'Ruíz' + letras,
    telefono: '644' + sufijo + '8', correo: `h${sufijo}@correo.com`,
    huellas: [...dosIndices(), { dedo: 4, plantillaBase64: huellaNueva(), calidad: 90 }] })); // + un dedo opcional
  const codigoAcentos = altaAcentos.json.codigo;
  const contiene = (lista: any) => Array.isArray(lista) && lista.some((c: any) => c.codigo === codigoAcentos);
  r = await llamar('GET', '/api/v1/clientes?q=' + encodeURIComponent('inigo nunez ruiz' + letras));
  chequear('O-04 buscar sin acentos encuentra al cliente con acentos', !!codigoAcentos && r.estado === 200 && contiene(r.json),
    JSON.stringify({ alta: altaAcentos.json, busqueda: r.json }));
  r = await llamar('GET', '/api/v1/clientes?q=' + encodeURIComponent('iÑIgO NúñEZ rUIZ' + letras.toUpperCase()));
  chequear('O-04 buscar con mayúsculas y minúsculas mezcladas lo encuentra', !!codigoAcentos && r.estado === 200 && contiene(r.json),
    JSON.stringify(r.json));
  r = await llamar('GET', '/api/v1/clientes?q=' + encodeURIComponent('Zyxwq Qwxyz ' + sufijo));
  chequear('O-04 búsqueda sin coincidencias devuelve 0', r.estado === 200 && Array.isArray(r.json) && r.json.length === 0,
    JSON.stringify(r.json));

  console.log(`\nResultado: ${ok} correctas, ${fallos} fallidas`);
  // Se marca el código de salida y se deja terminar el proceso solo (sin process.exit()):
  // en Windows, salir de golpe con conexiones fetch aún abiertas provoca un fallo de libuv.
  process.exitCode = fallos ? 1 : 0;
})();
