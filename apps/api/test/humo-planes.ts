// Pruebas de humo del CU-03 Administrar membresías.
// Se ejecutan con la API encendida:  npm run api:probar:planes
// Son RE-EJECUTABLES: cada corrida crea planes con nombre aleatorio. No desactiva los planes existentes
// (FA-04 "único plan activo" no se prueba aquí para no vaciar el catálogo de la base de desarrollo).
// Las pruebas describen el comportamiento CORRECTO: si una falla, el error está en el código, no en la prueba.
import 'dotenv/config';
import { randomBytes, randomUUID } from 'crypto';
import { diaSemanaIso } from '../src/ventas/calculos-venta';
import { empleadoDePrueba, llamarApi, sql, tokenDe } from './sesion-prueba';

let ok = 0, fallos = 0;
function chequear(nombre: string, cond: boolean, extra: unknown = '') {
  console.log(`${cond ? '  ✔' : '  ✘'} ${nombre}${cond ? '' : '  → ' + (typeof extra === 'string' ? extra : JSON.stringify(extra))}`);
  cond ? ok++ : fallos++;
}
const llamar = (m: string, ruta: string, cuerpo?: unknown) => llamarApi(m, ruta, cuerpo);
const digitos = (n: number) => Array.from(randomBytes(n), (b) => b % 10).join('');
const TODOS = [1, 2, 3, 4, 5, 6, 7];

async function crearCliente() {
  const r = await llamar('POST', '/api/v1/clientes', {
    nombres: 'Planes', apellidoPaterno: 'Prueba', fechaNacimiento: '1994-04-04', sexo: 'M',
    telefono: '58' + digitos(8), correo: `p${digitos(9)}@correo.com`,
    contactoEmergencia: { nombre: 'Contacto', telefono: '58' + digitos(8) }, observacionesAcceso: 'Prueba CU-03 sin huella',
  });
  if (r.estado !== 201) throw new Error('No se pudo crear cliente de prueba: ' + JSON.stringify(r.json));
  return r.json.codigo as string;
}
async function vender(codigoCliente: string, idTipo: number, precio: number) {
  return llamar('POST', '/api/v1/ventas', { claveIdempotencia: randomUUID(), codigoCliente, idTipo, metodoPago: 'EFECTIVO', importeRecibido: precio, totalEsperado: precio });
}

(async () => {
  console.log('Pruebas de humo · CU-03 Administrar membresías');
  const nombre = `Plan Prueba ${digitos(6)}`;

  // ---- FA-01 / FA-02 validaciones ----
  let r = await llamar('POST', '/api/v1/planes', {});
  chequear('FA-01 sin datos → 422 con nombre, duración, precio y días de venta',
    r.estado === 422 && ['nombre', 'duracionDias', 'precio', 'diasSemana'].every((c) => r.json.campos?.[c]), r.json);
  chequear('FA-01 mensaje "Complete todos los campos obligatorios antes de continuar."',
    r.json.campos?.nombre === 'Complete todos los campos obligatorios antes de continuar.', r.json.campos);
  r = await llamar('POST', '/api/v1/planes', { nombre, duracionDias: 30, precio: 0, diasSemana: TODOS });
  chequear('FA-02 precio 0 → "El precio debe ser mayor que cero."', r.estado === 422 && r.json.campos?.precio === 'El precio debe ser mayor que cero.', r.json);
  r = await llamar('POST', '/api/v1/planes', { nombre, duracionDias: 30, precio: 10.123, diasSemana: TODOS });
  chequear('FA-02 precio con 3 decimales → 422', r.estado === 422 && !!r.json.campos?.precio, r.json);
  r = await llamar('POST', '/api/v1/planes', { nombre, duracionDias: 1.5, precio: 100, diasSemana: TODOS });
  chequear('FA-02 duración no entera → 422', r.estado === 422 && r.json.campos?.duracionDias?.includes('entero'), r.json);
  r = await llamar('POST', '/api/v1/planes', { nombre, duracionDias: 0, precio: 100, diasSemana: TODOS });
  chequear('FA-02 duración 0 → 422', r.estado === 422 && !!r.json.campos?.duracionDias, r.json);
  r = await llamar('POST', '/api/v1/planes', { nombre, duracionDias: 30, precio: 100, diasSemana: [] });
  chequear('FA-02 ningún día de venta → "Seleccione al menos un día de venta."', r.estado === 422 && r.json.campos?.diasSemana === 'Seleccione al menos un día de venta.', r.json);
  r = await llamar('POST', '/api/v1/planes', { nombre, duracionDias: 30, precio: 100, diasSemana: [0, 8] });
  chequear('FA-02 día de la semana fuera de 1-7 → 422', r.estado === 422 && !!r.json.campos?.diasSemana, r.json);

  // ---- FB-01 alta ----
  r = await llamar('POST', '/api/v1/planes', { nombre: '  ' + nombre + '  ', duracionDias: 30, precio: 480.5, diasSemana: [7, 1, 2, 3, 4, 5, 6], detalles: 'Plan de prueba' });
  chequear('FB-01 alta → 201 "Plan registrado correctamente."', r.estado === 201 && r.json.mensaje === 'Plan registrado correctamente.', r.json);
  const plan = r.json.plan;
  chequear('FB-01 queda Activo, nombre recortado, precio con centavos y días ordenados',
    plan?.activa === true && plan?.nombre === nombre && plan?.precio === 480.5 && plan?.diasSemana?.join() === TODOS.join(), plan);
  let aud = await sql(`SELECT detalle FROM registro_auditoria WHERE accion = 'ALTA_PLAN' AND id_registro_afectado = $1`, [plan.idTipo]);
  chequear('FB-01 paso 7: auditoría ALTA_PLAN', aud.length === 1, aud);
  r = await llamar('GET', '/api/v1/ventas/catalogo');
  chequear('RE-07 el plan nuevo aparece de inmediato en Venta (CU-04)', r.json.planes?.some((p: any) => p.idTipo === plan.idTipo), r.json.planes?.map((p: any) => p.nombre));

  // ---- FA-03 nombre duplicado ----
  r = await llamar('POST', '/api/v1/planes', { nombre: nombre.toUpperCase().replace('PLAN', 'PLÁN'), duracionDias: 7, precio: 100, diasSemana: TODOS });
  chequear('FA-03 mismo nombre con mayúsculas y acento → 409 "Ya existe un plan con ese nombre."',
    r.estado === 409 && r.json.codigo === 'NOMBRE_DUPLICADO' && r.json.campos?.nombre === 'Ya existe un plan con ese nombre.', r.json);

  // ---- SF-01 consultar y filtrar ----
  r = await llamar('GET', '/api/v1/planes?q=' + encodeURIComponent(nombre.toLowerCase().replace('plan', 'plán')));
  chequear('SF-01 búsqueda sin distinguir mayúsculas ni acentos', r.estado === 200 && r.json.planes?.length === 1 && r.json.planes[0].idTipo === plan.idTipo, r.json);
  chequear('SF-01 cada plan trae vigentes, ventas y estado', r.json.planes?.[0]?.vigentes === 0 && r.json.planes?.[0]?.ventas === 0 && r.json.planes?.[0]?.nombreEditable === true, r.json.planes?.[0]);
  chequear('SF-01 indicadores: activos, inactivos, vigentes y más vendido del mes',
    typeof r.json.indicadores?.activos === 'number' && typeof r.json.indicadores?.inactivos === 'number'
    && typeof r.json.indicadores?.membresiasVigentes === 'number' && 'masVendidoMes' in (r.json.indicadores ?? {}), r.json.indicadores);
  r = await llamar('GET', '/api/v1/planes?estado=INACTIVOS');
  chequear('SF-01 filtro Inactivos solo trae inactivos', r.estado === 200 && r.json.planes.every((p: any) => !p.activa), r.json.planes?.length);
  r = await llamar('GET', '/api/v1/planes?estado=OTRO');
  chequear('Estado no válido → 422', r.estado === 422, r.json);
  r = await llamar('GET', '/api/v1/planes/999999');
  chequear('Plan inexistente → 404', r.estado === 404, r.json);
  r = await llamar('GET', '/api/v1/planes/abc');
  chequear('Id no numérico → 422', r.estado === 422, r.json);

  // ---- SF-02 editar ----
  r = await llamar('PATCH', `/api/v1/planes/${plan.idTipo}`, { precio: 480.5, diasSemana: [...TODOS].reverse() });
  chequear('SF-02 sin cambios reales → 422 SIN_CAMBIOS', r.estado === 422 && r.json.codigo === 'SIN_CAMBIOS', r.json);
  r = await llamar('PATCH', `/api/v1/planes/${plan.idTipo}`, { precio: 500, detalles: '' });
  chequear('SF-02 sin vigentes: cambia el precio sin pedir confirmación', r.estado === 200 && r.json.requiereConfirmacion === false && r.json.plan?.precio === 500 && r.json.plan?.detalles === null, r.json);
  aud = await sql(`SELECT detalle FROM registro_auditoria WHERE accion = 'MODIFICACION_PLAN' AND id_registro_afectado = $1`, [plan.idTipo]);
  chequear('SF-02 auditoría MODIFICACION_PLAN con valor anterior y nuevo', aud.length === 1 && aud[0].detalle.includes('$480.50 → $500.00'), aud);
  r = await llamar('PATCH', `/api/v1/planes/${plan.idTipo}`, { nombre: nombre + ' B' });
  chequear('SF-02 sin ventas, el nombre sí se puede cambiar', r.estado === 200 && r.json.plan?.nombre === nombre + ' B', r.json);

  // ---- FA-08 cambio de precio con membresías vigentes (y RE-01 integridad histórica) ----
  const cliente = await crearCliente();
  const venta = await vender(cliente, plan.idTipo, 500);
  chequear('Se vende el plan de prueba (CU-04)', venta.estado === 201, venta.json);
  r = await llamar('PATCH', `/api/v1/planes/${plan.idTipo}`, { precio: 650 });
  chequear('FA-08 con vigentes y sin confirmar → requiereConfirmacion con el aviso',
    r.estado === 200 && r.json.requiereConfirmacion === true && r.json.vigentes === 1 && r.json.precioAnterior === 500
    && r.json.mensaje.includes('El cambio aplica solo a ventas nuevas'), r.json);
  r = await llamar('GET', `/api/v1/planes/${plan.idTipo}`);
  chequear('FA-08 sin confirmar NO se guardó el precio', r.json.precio === 500 && r.json.vigentes === 1, r.json);
  r = await llamar('PATCH', `/api/v1/planes/${plan.idTipo}`, { precio: 650, confirmado: true });
  chequear('FA-08 confirmado → se guarda', r.estado === 200 && r.json.plan?.precio === 650, r.json);
  r = await llamar('GET', `/api/v1/ventas/${venta.json.folio}`);
  chequear('RE-01 la venta anterior conserva su precio ($500)', r.json.total === 500 && r.json.precioOriginal === 500, r.json);
  r = await llamar('PATCH', `/api/v1/planes/${plan.idTipo}`, { detalles: 'Solo detalles' });
  chequear('FA-08 cambiar solo los detalles no pide confirmación', r.estado === 200 && r.json.requiereConfirmacion === false, r.json);
  r = await llamar('PATCH', `/api/v1/planes/${plan.idTipo}`, { nombre: nombre + ' C' });
  chequear('SF-02 con ventas el nombre ya no se puede cambiar → 409 NOMBRE_NO_EDITABLE', r.estado === 409 && r.json.codigo === 'NOMBRE_NO_EDITABLE', r.json);

  // ---- Días de venta (RE-04) en CU-04 ----
  const [{ hoy }] = await sql(`SELECT to_char(CURRENT_DATE,'YYYY-MM-DD') AS hoy`);
  const otroDia = (diaSemanaIso(hoy) % 7) + 1; // cualquier día de la semana que NO sea hoy
  r = await llamar('POST', '/api/v1/planes', { nombre: `Plan Dia ${digitos(6)}`, duracionDias: 7, precio: 99, diasSemana: [otroDia] });
  const planOtroDia = r.json.plan;
  r = await llamar('GET', '/api/v1/ventas/catalogo');
  chequear('Un plan que no se vende hoy (día de la semana) no aparece en Venta', r.estado === 200 && !r.json.planes.some((p: any) => p.idTipo === planOtroDia?.idTipo), planOtroDia);
  r = await llamar('POST', '/api/v1/ventas/cotizar', { idTipo: planOtroDia.idTipo });
  chequear('…y no se puede cotizar → 404 PLAN_NO_DISPONIBLE', r.estado === 404 && r.json.codigo === 'PLAN_NO_DISPONIBLE', r.json);
  r = await llamar('PATCH', `/api/v1/planes/${planOtroDia.idTipo}`, { diasSemana: TODOS });
  r = await llamar('POST', '/api/v1/ventas/cotizar', { idTipo: planOtroDia.idTipo });
  chequear('Al agregar el día de hoy ya se puede vender', r.estado === 200, r.json);

  // ---- SF-03 desactivar / SF-04 activar ----
  r = await llamar('POST', `/api/v1/planes/${plan.idTipo}/desactivar`, {});
  chequear('SF-03 desactivar → "Plan desactivado correctamente."', r.estado === 200 && r.json.mensaje === 'Plan desactivado correctamente.' && r.json.plan?.activa === false, r.json);
  r = await llamar('GET', '/api/v1/ventas/catalogo');
  chequear('SF-03 el plan inactivo ya no se ofrece en Venta', !r.json.planes.some((p: any) => p.idTipo === plan.idTipo), r.json.planes?.length);
  r = await llamar('POST', '/api/v1/ventas', { claveIdempotencia: randomUUID(), codigoCliente: await crearCliente(), idTipo: plan.idTipo, metodoPago: 'EFECTIVO', importeRecibido: 650, totalEsperado: 650 });
  chequear('SF-03 no se puede vender un plan inactivo → 404 PLAN_NO_DISPONIBLE', r.estado === 404 && r.json.codigo === 'PLAN_NO_DISPONIBLE', r.json);
  r = await llamar('GET', `/api/v1/ventas/clientes/${cliente}`);
  chequear('SF-03 las membresías vigentes no se afectan', r.json.membresiaVigente?.plan === nombre + ' B', r.json.membresiaVigente);
  r = await llamar('POST', `/api/v1/planes/${plan.idTipo}/desactivar`, {});
  chequear('Desactivar un plan inactivo → 409 YA_INACTIVO', r.estado === 409 && r.json.codigo === 'YA_INACTIVO', r.json);
  r = await llamar('POST', `/api/v1/planes/${plan.idTipo}/activar`, {});
  chequear('SF-04 activar → "Plan activado correctamente."', r.estado === 200 && r.json.mensaje === 'Plan activado correctamente.', r.json);
  r = await llamar('POST', `/api/v1/planes/${plan.idTipo}/activar`, {});
  chequear('Activar un plan activo → 409 YA_ACTIVO', r.estado === 409 && r.json.codigo === 'YA_ACTIVO', r.json);
  aud = await sql(`SELECT accion FROM registro_auditoria WHERE id_registro_afectado = $1 AND entidad_afectada = 'tipo_membresia' ORDER BY id_auditoria`, [plan.idTipo]);
  chequear('RE-05 auditoría de cada cambio (alta, 4 ediciones, desactivación, activación)',
    aud.map((a: any) => a.accion).join() === 'ALTA_PLAN,MODIFICACION_PLAN,MODIFICACION_PLAN,MODIFICACION_PLAN,MODIFICACION_PLAN,DESACTIVACION_PLAN,ACTIVACION_PLAN', aud);

  // ---- FA-07 permisos ----
  const rec = await empleadoDePrueba('Recepcionista');
  r = await llamarApi('PATCH', `/api/v1/planes/${plan.idTipo}`, { precio: 1 }, await tokenDe(rec.usuario, rec.contrasena));
  chequear('FA-07 Recepción no puede editar planes → 403', r.estado === 403, r.json);
  r = await llamar('GET', `/api/v1/planes/${plan.idTipo}`);
  chequear('FA-07 no se guardó nada', r.json.precio === 650, r.json);

  // Limpieza: los planes de prueba se desactivan (no se borran, RE-02) para no llenar la pantalla de Venta
  for (const id of [plan.idTipo, planOtroDia.idTipo]) await llamar('POST', `/api/v1/planes/${id}/desactivar`, { confirmado: true });

  console.log(`\nResultado: ${ok} correctas, ${fallos} fallidas`);
  process.exitCode = fallos ? 1 : 0;
})().catch((e) => { console.error(e); process.exitCode = 1; });
