// Pruebas UNITARIAS de los cálculos del CU-10 (src/reportes/calculos-reporte.ts).
// No necesitan la API ni la base de datos:  npm run api:probar:calculos-reporte
// Las pruebas describen el comportamiento CORRECTO: si una falla, el error está en el código, no en la prueba.
import { ErrorNegocio } from '../src/comun/errores';
import { corteCuadra, esFechaReal, porcentaje, promedioCent, resolverPeriodo } from '../src/reportes/calculos-reporte';

let ok = 0, fallos = 0;
function chequear(nombre: string, cond: boolean, extra: unknown = '') {
  console.log(`${cond ? '  ✔' : '  ✘'} ${nombre}${cond ? '' : '  → ' + JSON.stringify(extra)}`);
  cond ? ok++ : fallos++;
}
/** Código del ErrorNegocio que lanza fn, o 'SIN_ERROR'. */
function errorDe(fn: () => unknown): string {
  try { fn(); return 'SIN_ERROR'; } catch (e) { return e instanceof ErrorNegocio ? e.codigo : 'OTRO_ERROR'; }
}

console.log('Pruebas unitarias · CU-10 cálculos del reporte');

// ---- Fechas reales ----
chequear('2026-12-06 es real', esFechaReal('2026-12-06'));
chequear('2026-02-30 no existe', !esFechaReal('2026-02-30'));
chequear('2028-02-29 existe (bisiesto)', esFechaReal('2028-02-29'));
chequear('2026-13-01 no existe', !esFechaReal('2026-13-01'));
chequear('Texto que no es fecha', !esFechaReal('06/12/2026') && !esFechaReal(undefined));

// ---- SF-01 periodos (hoy: domingo 2026-12-06) ----
const hoy = '2026-12-06';
let p = resolverPeriodo('HOY', hoy);
chequear('Hoy → solo hoy', p.desde === hoy && p.hasta === hoy, p);
p = resolverPeriodo('SEMANA', hoy);
chequear('Esta semana (domingo) → desde el lunes 2026-11-30', p.desde === '2026-11-30' && p.hasta === hoy, p);
p = resolverPeriodo('SEMANA', '2026-12-07');
chequear('Esta semana (lunes) → solo ese lunes', p.desde === '2026-12-07' && p.hasta === '2026-12-07', p);
p = resolverPeriodo('MES', hoy);
chequear('Este mes → del 1 a hoy', p.desde === '2026-12-01' && p.hasta === hoy, p);
p = resolverPeriodo('SEMANA', '2027-01-02');
chequear('Esta semana cruza de año (sáb 2027-01-02 → lun 2026-12-28)', p.desde === '2026-12-28', p);
p = resolverPeriodo('RANGO', hoy, '2026-11-01', '2026-11-30');
chequear('Rango válido se respeta', p.desde === '2026-11-01' && p.hasta === '2026-11-30', p);
p = resolverPeriodo('RANGO', hoy, hoy, hoy);
chequear('Rango de un solo día (hoy) es válido', p.desde === hoy && p.hasta === hoy, p);

// ---- FA-02 / FA-03 ----
chequear('FA-03 rango sin desde → RANGO_INCOMPLETO', errorDe(() => resolverPeriodo('RANGO', hoy, undefined, hoy)) === 'RANGO_INCOMPLETO');
chequear('FA-03 rango sin hasta → RANGO_INCOMPLETO', errorDe(() => resolverPeriodo('RANGO', hoy, hoy, '')) === 'RANGO_INCOMPLETO');
chequear('FA-02 desde > hasta → RANGO_INVALIDO', errorDe(() => resolverPeriodo('RANGO', hoy, '2026-12-05', '2026-12-01')) === 'RANGO_INVALIDO');
chequear('FA-02 hasta futura → RANGO_INVALIDO', errorDe(() => resolverPeriodo('RANGO', hoy, '2026-12-01', '2026-12-07')) === 'RANGO_INVALIDO');
chequear('FA-02 fecha inexistente → RANGO_INVALIDO', errorDe(() => resolverPeriodo('RANGO', hoy, '2026-11-31', '2026-12-01')) === 'RANGO_INVALIDO');
chequear('Rango de 366 días se permite', errorDe(() => resolverPeriodo('RANGO', hoy, '2025-12-06', hoy)) === 'SIN_ERROR');
chequear('Rango de 367 días → RANGO_INVALIDO', errorDe(() => resolverPeriodo('RANGO', hoy, '2025-12-05', hoy)) === 'RANGO_INVALIDO');

// ---- RE-01 el corte cuadra ----
const total = { totalCent: 150000, ventas: 3 };
chequear('Cuadra: por plan y por método suman el total',
  corteCuadra(total, [{ totalCent: 100000, ventas: 2 }, { totalCent: 50000, ventas: 1 }], [{ totalCent: 150000, ventas: 3 }, { totalCent: 0, ventas: 0 }]));
chequear('No cuadra: falta un centavo en los métodos',
  !corteCuadra(total, [{ totalCent: 150000, ventas: 3 }], [{ totalCent: 149999, ventas: 3 }]));
chequear('No cuadra: mismo importe pero distinto número de ventas',
  !corteCuadra(total, [{ totalCent: 150000, ventas: 2 }], [{ totalCent: 150000, ventas: 3 }]));
chequear('Sin ventas cuadra en cero', corteCuadra({ totalCent: 0, ventas: 0 }, [], [{ totalCent: 0, ventas: 0 }]));

// ---- Promedio y porcentaje ----
chequear('Promedio $1,000.00 / 3 = $333.33', promedioCent({ totalCent: 100000, ventas: 3 }) === 33333, promedioCent({ totalCent: 100000, ventas: 3 }));
chequear('Promedio sin ventas = 0', promedioCent({ totalCent: 0, ventas: 0 }) === 0);
chequear('Porcentaje 1 de 3 = 33.3 %', porcentaje(1, 3) === 33.3, porcentaje(1, 3));
chequear('Porcentaje sobre 0 = 0', porcentaje(0, 0) === 0);

console.log(`\nResultado: ${ok} correctas, ${fallos} fallidas`);
process.exitCode = fallos ? 1 : 0;
