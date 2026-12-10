// Pruebas de humo del CU-10 Generar reporte de ventas.
// Se ejecutan con la API encendida:  npm run api:probar:reportes
// Son RE-EJECUTABLES y no dependen de las ventas que ya haya en la BD: crean un plan de prueba propio y filtran
// el reporte por ese plan, así los totales esperados son exactos. Para probar ventas canceladas y el límite del día
// ajustan pagos de prueba directo en la BD (CU-04 aún no cancela ventas).
// Las pruebas describen el comportamiento CORRECTO: si una falla, el error está en el código, no en la prueba.
import 'dotenv/config';
import { randomBytes, randomUUID } from 'crypto';
import { diaSemanaIso, sumarDias } from '../src/ventas/calculos-venta';
import { empleadoDePrueba, llamarApi, sql, tokenDe } from './sesion-prueba';

let ok = 0, fallos = 0;
function chequear(nombre: string, cond: boolean, extra: unknown = '') {
  console.log(`${cond ? '  ✔' : '  ✘'} ${nombre}${cond ? '' : '  → ' + (typeof extra === 'string' ? extra : JSON.stringify(extra))}`);
  cond ? ok++ : fallos++;
}
const llamar = (m: string, ruta: string, cuerpo?: unknown) => llamarApi(m, ruta, cuerpo);
const digitos = (n: number) => Array.from(randomBytes(n), (b) => b % 10).join('');
const PRECIO = 321.45;

async function crearCliente() {
  const r = await llamar('POST', '/api/v1/clientes', {
    nombres: 'Reporte', apellidoPaterno: 'Prueba', fechaNacimiento: '1993-03-03', sexo: 'F',
    telefono: '55' + digitos(8), correo: `r${digitos(9)}@correo.com`,
    contactoEmergencia: { nombre: 'Contacto', telefono: '55' + digitos(8) }, observacionesAcceso: 'Prueba CU-10 sin huella',
  });
  if (r.estado !== 201) throw new Error('No se pudo crear cliente de prueba: ' + JSON.stringify(r.json));
  return r.json.codigo as string;
}
async function vender(idTipo: number, metodoPago: string, token?: string) {
  const r = await llamarApi('POST', '/api/v1/ventas', {
    claveIdempotencia: randomUUID(), codigoCliente: await crearCliente(), idTipo, metodoPago,
    importeRecibido: metodoPago === 'EFECTIVO' ? 400 : undefined, totalEsperado: PRECIO,
  }, token);
  if (r.estado !== 201) throw new Error('No se pudo registrar la venta de prueba: ' + JSON.stringify(r.json));
  return r.json.folio as string;
}
const q = (o: Record<string, unknown>) => '?' + Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');

(async () => {
  console.log('Pruebas de humo · CU-10 Generar reporte de ventas');
  const [{ hoy }] = await sql(`SELECT to_char(CURRENT_DATE,'YYYY-MM-DD') AS hoy`);
  const ayer = sumarDias(hoy, -1);

  // Plan propio de esta corrida: el reporte filtrado por él solo ve las ventas de esta prueba
  let r = await llamar('POST', '/api/v1/planes', { nombre: `Plan Reporte ${digitos(6)}`, duracionDias: 30, precio: PRECIO, diasSemana: [1, 2, 3, 4, 5, 6, 7] });
  if (r.estado !== 201) throw new Error('No se pudo crear el plan de prueba: ' + JSON.stringify(r.json));
  const idTipo = r.json.plan.idTipo as number;

  // ---- FA-01 sin ventas ----
  r = await llamar('GET', '/api/v1/reportes/ventas' + q({ idTipo }));
  chequear('FA-01 sin ventas → indicadores en $0.00 y "No hay ventas registradas en el periodo seleccionado."',
    r.estado === 200 && r.json.sinVentas === true && r.json.total === 0 && r.json.ventas === 0
    && r.json.mensaje === 'No hay ventas registradas en el periodo seleccionado.', r.json);
  chequear('FA-01 el corte por método muestra los tres métodos en $0.00', r.json.porMetodo?.length === 3 && r.json.porMetodo.every((m: any) => m.total === 0), r.json.porMetodo);

  // ---- Ventas de prueba: 3 en efectivo, 1 con tarjeta, 1 por transferencia (admin) ----
  const folios: string[] = [];
  for (const m of ['EFECTIVO', 'EFECTIVO', 'EFECTIVO', 'TARJETA', 'TRANSFERENCIA']) folios.push(await vender(idTipo, m));

  // ---- FB-01 ----
  r = await llamar('GET', '/api/v1/reportes/ventas' + q({ periodo: 'HOY', idTipo }));
  const totalEsperado = Math.round(PRECIO * 5 * 100) / 100;
  chequear('FB-01 total y número de ventas del periodo', r.estado === 200 && r.json.ventas === 5 && r.json.total === totalEsperado, { ventas: r.json.ventas, total: r.json.total, esperado: totalEsperado });
  chequear('FB-01 venta promedio', r.json.promedio === PRECIO, r.json.promedio);
  const met = Object.fromEntries((r.json.porMetodo ?? []).map((m: any) => [m.metodo, m]));
  chequear('FB-01 corte por método: efectivo 3, tarjeta 1, transferencia 1',
    met.EFECTIVO?.ventas === 3 && met.TARJETA?.ventas === 1 && met.TRANSFERENCIA?.ventas === 1
    && met.EFECTIVO?.total === Math.round(PRECIO * 300) / 100, met);
  chequear('FB-01 ventas por plan: un renglón con el 100 %', r.json.porPlan?.length === 1 && r.json.porPlan[0].idTipo === idTipo && r.json.porPlan[0].porcentaje === 100, r.json.porPlan);
  chequear('RE-01 "El corte cuadra con el total."', r.json.cuadra === true && r.json.mensaje === 'El corte cuadra con el total.', r.json.mensaje);
  chequear('FB-01 ventas por día (hoy) = total', r.json.porDia?.length === 1 && r.json.porDia[0].fecha === hoy && r.json.porDia[0].total === totalEsperado, r.json.porDia);
  chequear('RE-07 fecha, hora y usuario que generó el reporte', r.json.generadoPor?.usuario === 'admin' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(r.json.generadoEn ?? ''), r.json);
  chequear('SF-02 los filtros aplicados se informan (plan)', r.json.filtros?.idTipo === idTipo && !!r.json.filtros?.plan, r.json.filtros);

  // ---- SF-02 filtro por método ----
  r = await llamar('GET', '/api/v1/reportes/ventas' + q({ idTipo, metodo: 'TARJETA' }));
  chequear('SF-02 filtro método Tarjeta → solo 1 venta', r.json.ventas === 1 && r.json.total === PRECIO && r.json.filtros?.metodoEtiqueta === 'Tarjeta', r.json);
  r = await llamar('GET', '/api/v1/reportes/ventas' + q({ metodo: 'CHEQUE' }));
  chequear('Método no válido → 422', r.estado === 422, r.json);
  r = await llamar('GET', '/api/v1/reportes/ventas' + q({ idTipo: 999999 }));
  chequear('Plan inexistente en el filtro → 404', r.estado === 404, r.json);

  // ---- FA-06 / RE-03 canceladas ----
  await sql(`UPDATE pago SET estatus = 'CANCELADO', motivo_cancelacion = 'Prueba CU-10' WHERE folio_recibo = $1`, [folios[4]]);
  r = await llamar('GET', '/api/v1/reportes/ventas' + q({ idTipo }));
  chequear('FA-06 la venta cancelada no suma y se cuenta aparte',
    r.json.ventas === 4 && r.json.total === Math.round(PRECIO * 400) / 100 && r.json.canceladas === 1
    && r.json.porMetodo.find((m: any) => m.metodo === 'TRANSFERENCIA')?.ventas === 0, r.json);

  // ---- SF-03 detalle ----
  r = await llamar('GET', '/api/v1/reportes/ventas/detalle' + q({ idTipo }));
  chequear('SF-03 detalle: 5 ventas (incluye la cancelada), página 1 de 1', r.estado === 200 && r.json.total === 5 && r.json.paginas === 1 && r.json.ventas?.length === 5, r.json);
  const can = r.json.ventas?.find((v: any) => v.folio === folios[4]);
  chequear('SF-03 / FA-06 la cancelada aparece con estatus y motivo', can?.estatus === 'CANCELADO' && can?.motivoCancelacion === 'Prueba CU-10', can);
  const fila = r.json.ventas?.find((v: any) => v.folio === folios[0]);
  chequear('SF-03 cada fila trae folio, fecha y hora, cliente, plan, método, importe y empleado',
    !!fila?.fechaHora && !!fila?.cliente && !!fila?.plan && fila?.metodo === 'EFECTIVO' && fila?.importe === PRECIO && fila?.empleado === 'admin', fila);
  r = await llamar('GET', '/api/v1/reportes/ventas/detalle' + q({ idTipo, pagina: 2 }));
  chequear('SF-03 página 2 vacía', r.estado === 200 && r.json.ventas?.length === 0, r.json);
  r = await llamar('GET', '/api/v1/reportes/ventas/detalle' + q({ pagina: 0 }));
  chequear('Página 0 → 422', r.estado === 422, r.json);

  // ---- RE-05 límites del día: una venta de ayer a las 23:59:59 cuenta ayer, no hoy ----
  await sql(`UPDATE pago SET fecha_hora = $2::date + time '23:59:59' WHERE folio_recibo = $1`, [folios[3], ayer]);
  r = await llamar('GET', '/api/v1/reportes/ventas' + q({ periodo: 'RANGO', desde: ayer, hasta: ayer, idTipo }));
  chequear('RE-05 venta de ayer 23:59:59 entra en el reporte de ayer', r.json.ventas === 1 && r.json.porMetodo.find((m: any) => m.metodo === 'TARJETA')?.ventas === 1, r.json);
  r = await llamar('GET', '/api/v1/reportes/ventas' + q({ periodo: 'HOY', idTipo }));
  chequear('RE-05 …y no en el de hoy', r.json.ventas === 3, r.json.ventas);
  r = await llamar('GET', '/api/v1/reportes/ventas' + q({ periodo: 'RANGO', desde: ayer, hasta: hoy, idTipo }));
  chequear('Rango ayer-hoy: 4 ventas y una barra por día', r.json.ventas === 4 && r.json.porDia?.length === 2, r.json.porDia);

  // ---- SF-01 periodos ----
  r = await llamar('GET', '/api/v1/reportes/ventas' + q({ periodo: 'SEMANA', idTipo }));
  chequear('SF-01 Esta semana: del lunes a hoy', r.json.periodo?.desde === sumarDias(hoy, 1 - diaSemanaIso(hoy)) && r.json.periodo?.hasta === hoy, r.json.periodo);
  r = await llamar('GET', '/api/v1/reportes/ventas' + q({ periodo: 'MES', idTipo }));
  chequear('SF-01 Este mes: del día 1 a hoy', r.json.periodo?.desde === hoy.slice(0, 8) + '01' && r.json.periodo?.hasta === hoy, r.json.periodo);
  r = await llamar('GET', '/api/v1/reportes/ventas' + q({ periodo: 'RANGO', desde: ayer }));
  chequear('FA-03 rango sin fecha final → "Seleccione la fecha inicial y la fecha final."', r.estado === 422 && r.json.codigo === 'RANGO_INCOMPLETO' && r.json.mensaje === 'Seleccione la fecha inicial y la fecha final.', r.json);
  r = await llamar('GET', '/api/v1/reportes/ventas' + q({ periodo: 'RANGO', desde: hoy, hasta: ayer }));
  chequear('FA-02 desde posterior a hasta → "El rango de fechas no es válido."', r.estado === 422 && r.json.mensaje === 'El rango de fechas no es válido.', r.json);
  r = await llamar('GET', '/api/v1/reportes/ventas' + q({ periodo: 'RANGO', desde: hoy, hasta: sumarDias(hoy, 1) }));
  chequear('FA-02 fecha futura → 422 RANGO_INVALIDO', r.estado === 422 && r.json.codigo === 'RANGO_INVALIDO' && !!r.json.campos?.hasta, r.json);
  r = await llamar('GET', '/api/v1/reportes/ventas' + q({ periodo: 'RANGO', desde: '2026-02-30', hasta: hoy }));
  chequear('FA-02 fecha inexistente (30 de febrero) → 422', r.estado === 422 && !!r.json.campos?.desde, r.json);
  r = await llamar('GET', '/api/v1/reportes/ventas' + q({ periodo: 'RANGO', desde: sumarDias(hoy, -400), hasta: hoy }));
  chequear('Rango mayor a un año → 422', r.estado === 422 && r.json.codigo === 'RANGO_INVALIDO', r.json);
  r = await llamar('GET', '/api/v1/reportes/ventas' + q({ periodo: 'AYER' }));
  chequear('Periodo no válido → 422', r.estado === 422, r.json);

  // ---- RE-02 solo lectura ----
  const [antes] = await sql(`SELECT count(*)::int AS n, coalesce(sum(monto),0)::text AS s FROM pago`);
  await llamar('GET', '/api/v1/reportes/ventas' + q({ periodo: 'MES' }));
  await llamar('GET', '/api/v1/reportes/ventas/detalle' + q({ periodo: 'MES' }));
  const [despues] = await sql(`SELECT count(*)::int AS n, coalesce(sum(monto),0)::text AS s FROM pago`);
  chequear('RE-02 generar el reporte no cambia las ventas', antes.n === despues.n && antes.s === despues.s, { antes, despues });

  // ---- FA-05 Recepción: solo su corte del día ----
  const rec = await empleadoDePrueba('Recepcionista');
  const tRec = await tokenDe(rec.usuario, rec.contrasena);
  r = await llamarApi('GET', '/api/v1/reportes/ventas', undefined, tRec);
  chequear('FA-05 Recepción no ve el reporte completo → 403', r.estado === 403, r.json);
  r = await llamarApi('GET', '/api/v1/reportes/mi-corte', undefined, tRec);
  chequear('FA-05 Mi corte sin ventas propias → $0.00', r.estado === 200 && r.json.ventas === 0 && r.json.efectivoAEntregar === 0 && r.json.sinVentas === true, r.json);
  await vender(idTipo, 'EFECTIVO', tRec);
  await vender(idTipo, 'TARJETA', tRec);
  r = await llamarApi('GET', '/api/v1/reportes/mi-corte', undefined, tRec);
  chequear('FA-05 Mi corte: solo hoy y solo sus 2 ventas (no las del admin)',
    r.json.ventas === 2 && r.json.total === Math.round(PRECIO * 200) / 100 && r.json.periodo?.desde === hoy && r.json.detalle?.length === 2, r.json);
  chequear('FA-05 efectivo a entregar = sus ventas en efectivo', r.json.efectivoAEntregar === PRECIO, r.json.efectivoAEntregar);
  chequear('FA-05 indica quién generó el corte', r.json.generadoPor?.usuario === rec.usuario, r.json.generadoPor);

  // Limpieza: el plan de prueba se desactiva (no se borra) para no llenar la pantalla de Venta
  await llamar('POST', `/api/v1/planes/${idTipo}/desactivar`, { confirmado: true });

  console.log(`\nResultado: ${ok} correctas, ${fallos} fallidas`);
  process.exitCode = fallos ? 1 : 0;
})().catch((e) => { console.error(e); process.exitCode = 1; });
