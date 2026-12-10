// CÁLCULOS DEL CU-10 (funciones puras: no tocan la BD). Las usa reportes.service.ts y se prueban en
// test/calculos-reporte.ts. Fechas como texto 'AAAA-MM-DD' (mismo criterio que ventas/calculos-venta.ts);
// dinero en CENTAVOS enteros para que las sumas cuadren exacto.
import { ErrorNegocio } from '../comun/errores';
import { diasEntre, diaSemanaIso, sumarDias } from '../ventas/calculos-venta';

export const PERIODOS = ['HOY', 'SEMANA', 'MES', 'RANGO'] as const;
export type Periodo = (typeof PERIODOS)[number];

/** Rango máximo de un reporte: un año. Evita consultas enormes por error (RE-06). */
export const MAX_DIAS_RANGO = 366;

/** ¿'AAAA-MM-DD' es una fecha real? (rechaza 2026-02-30, 2026-13-01…) */
export function esFechaReal(f: string | undefined): f is string {
  if (!f || !/^\d{4}-\d{2}-\d{2}$/.test(f)) return false;
  const [a, m, d] = f.split('-').map(Number);
  const dt = new Date(Date.UTC(a, m - 1, d));
  return dt.getUTCFullYear() === a && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * SF-01: convierte el periodo elegido en fechas desde/hasta (días completos, ambos incluidos).
 *  - HOY: solo hoy · SEMANA: del lunes de esta semana a hoy · MES: del día 1 a hoy · RANGO: las fechas capturadas.
 * FA-03: rango sin alguna fecha → RANGO_INCOMPLETO. FA-02: fecha inexistente, futura o desde > hasta → RANGO_INVALIDO.
 */
export function resolverPeriodo(periodo: Periodo, hoy: string, desde?: string, hasta?: string): { desde: string; hasta: string } {
  if (periodo === 'HOY') return { desde: hoy, hasta: hoy };
  if (periodo === 'SEMANA') return { desde: sumarDias(hoy, 1 - diaSemanaIso(hoy)), hasta: hoy };
  if (periodo === 'MES') return { desde: hoy.slice(0, 8) + '01', hasta: hoy };

  if (!desde || !hasta) {
    const campos: Record<string, string> = {};
    if (!desde) campos.desde = 'Obligatoria';
    if (!hasta) campos.hasta = 'Obligatoria';
    throw new ErrorNegocio('RANGO_INCOMPLETO', 'Seleccione la fecha inicial y la fecha final.', 422, campos);
  }
  const campos: Record<string, string> = {};
  if (!esFechaReal(desde)) campos.desde = 'Fecha inexistente';
  else if (desde > hoy) campos.desde = 'No puede ser futura';
  if (!esFechaReal(hasta)) campos.hasta = 'Fecha inexistente';
  else if (hasta > hoy) campos.hasta = 'No puede ser futura';
  if (!Object.keys(campos).length && desde > hasta) { campos.desde = 'Es posterior a la fecha final'; campos.hasta = 'Es anterior a la fecha inicial'; }
  if (Object.keys(campos).length) throw new ErrorNegocio('RANGO_INVALIDO', 'El rango de fechas no es válido.', 422, campos);
  if (diasEntre(desde, hasta) + 1 > MAX_DIAS_RANGO)
    throw new ErrorNegocio('RANGO_INVALIDO', `El rango de fechas no es válido. El máximo es de ${MAX_DIAS_RANGO} días.`, 422,
      { desde: 'Rango mayor a un año', hasta: 'Rango mayor a un año' });
  return { desde, hasta };
}

export interface Grupo { totalCent: number; ventas: number }

/**
 * RE-01 / FA-04: el total, la suma por plan y la suma por método deben ser iguales (en importe y en número de ventas).
 * Si no cuadran no se muestra nada (sería un corte de caja equivocado).
 */
export function corteCuadra(total: Grupo, porPlan: Grupo[], porMetodo: Grupo[]): boolean {
  const suma = (gs: Grupo[]) => gs.reduce((a, g) => ({ totalCent: a.totalCent + g.totalCent, ventas: a.ventas + g.ventas }), { totalCent: 0, ventas: 0 });
  const p = suma(porPlan), m = suma(porMetodo);
  return p.totalCent === total.totalCent && m.totalCent === total.totalCent && p.ventas === total.ventas && m.ventas === total.ventas;
}

/** Venta promedio en centavos (redondeada). 0 si no hubo ventas. */
export const promedioCent = (g: Grupo) => (g.ventas ? Math.round(g.totalCent / g.ventas) : 0);

/** Porcentaje del total con un decimal (para las barras de "Ventas por plan"). */
export const porcentaje = (parteCent: number, totalCent: number) => (totalCent ? Math.round((parteCent * 1000) / totalCent) / 10 : 0);
