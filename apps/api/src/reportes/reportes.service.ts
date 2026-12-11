// SERVICIO DE REPORTES: reglas del CU-10 Generar reporte de ventas. Lo llama reportes.controller.ts.
//
// Es SOLO LECTURA (RE-02): consulta las ventas que registra CU-04 (tabla pago + membresia_contratada).
//  - Las ventas CANCELADAS no suman en el total ni en los desgloses; se cuentan aparte (RE-03, FA-06).
//  - El periodo son días completos en la hora local del gimnasio (RE-05; la zona se fija en app.module.ts).
//  - El total, la suma por plan y la suma por método deben cuadrar; si no, no se muestra nada (RE-01, FA-04).
// Todas las consultas de un reporte se hacen en una transacción REPEATABLE READ de solo lectura: ven la misma
// "foto" de la BD, así una venta que entra a media consulta no puede descuadrar los desgloses.
import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { Sesion } from '../auth/sesion';
import { ErrorNegocio, esErrorDeConexion } from '../comun/errores';
import { aCentavos, aPesos } from '../ventas/calculos-venta';
import { METODOS_PAGO } from '../ventas/registrar-venta.dto';
import { corteCuadra, Grupo, porcentaje, promedioCent, resolverPeriodo } from './calculos-reporte';
import { FiltroDetalleDto, FiltroReporteDto } from './reportes.dto';

export const POR_PAGINA = 20;
const MSG_FA04 = 'No fue posible generar el reporte. Intente nuevamente.';
const ETIQUETA_METODO: Record<string, string> = { EFECTIVO: 'Efectivo', TARJETA: 'Tarjeta', TRANSFERENCIA: 'Transferencia' };

/** Condiciones SQL comunes (alias pa = pago, mc = membresia_contratada) y sus parámetros. */
interface Alcance { where: string; params: unknown[] }

@Injectable()
export class ReportesService {
  constructor(private readonly ds: DataSource) {}

  /** FB-01: resumen del periodo (indicadores, por plan, por método, por día). Permiso reportes.ver. */
  async generar(f: FiltroReporteDto, s: Sesion) {
    return this.leer(async (m) => {
      const hoy = await this.hoy(m);
      const periodo = resolverPeriodo(f.periodo ?? 'HOY', hoy, f.desde, f.hasta);
      const filtros = await this.describirFiltros(m, f);
      const alcance = this.alcance(periodo, f);
      const r = await this.resumen(m, alcance, periodo);
      return {
        periodo: { tipo: f.periodo ?? 'HOY', ...periodo }, filtros, ...r,
        ...(await this.generacion(m, s)),
      };
    });
  }

  /** SF-03: listado de ventas del periodo, 20 por página, incluidas las canceladas con su motivo. */
  async detalle(f: FiltroDetalleDto) {
    return this.leer(async (m) => {
      const hoy = await this.hoy(m);
      const periodo = resolverPeriodo(f.periodo ?? 'HOY', hoy, f.desde, f.hasta);
      const { where, params } = this.alcance(periodo, f, true);
      const pagina = f.pagina ?? 1;
      const [{ total }] = await m.query(
        `SELECT count(*)::int AS total FROM pago pa JOIN membresia_contratada mc USING (id_membresia) WHERE ${where}`, params);
      const ventas = await this.listaVentas(m, where, params, `LIMIT ${POR_PAGINA} OFFSET ${(pagina - 1) * POR_PAGINA}`);
      return { periodo, pagina, porPagina: POR_PAGINA, total, paginas: Math.max(1, Math.ceil(total / POR_PAGINA)), ventas };
    });
  }

  /**
   * FA-05 (propuesta): "Mi corte de hoy" para Recepción. Solo el día actual y las ventas que registró ese empleado,
   * con el efectivo a entregar. Permiso reportes.ver_propio.
   */
  async miCorte(s: Sesion) {
    return this.leer(async (m) => {
      const hoy = await this.hoy(m);
      const periodo = { desde: hoy, hasta: hoy };
      const alcance = this.alcance(periodo, {});
      alcance.params.push(s.idEmpleado);
      alcance.where += ` AND pa.id_empleado = $${alcance.params.length}`;
      const r = await this.resumen(m, alcance, periodo);
      const efectivo = r.porMetodo.find((x) => x.metodo === 'EFECTIVO')!;
      const ventas = await this.listaVentas(m, alcance.where.replace(`pa.estatus = 'PAGADO'`, 'true'), alcance.params, '');
      return {
        periodo, total: r.total, ventas: r.ventas, promedio: r.promedio, canceladas: r.canceladas, porMetodo: r.porMetodo,
        efectivoAEntregar: efectivo.total, sinVentas: r.sinVentas, mensaje: r.mensaje,
        detalle: ventas, ...(await this.generacion(m, s)),
      };
    });
  }

  // ------------------------------------------------------------------ auxiliares

  /** Ejecuta las consultas en una transacción de solo lectura. FA-04: cualquier falla → sin resultados parciales. */
  private async leer<T>(op: (m: EntityManager) => Promise<T>): Promise<T> {
    try {
      return await this.ds.transaction('REPEATABLE READ', async (m) => {
        await m.query('SET TRANSACTION READ ONLY');
        return op(m);
      });
    } catch (e) {
      if (e instanceof ErrorNegocio) throw e;
      if (esErrorDeConexion(e)) throw new ErrorNegocio('BD_NO_DISPONIBLE', MSG_FA04, 503);
      console.error(e);
      throw new ErrorNegocio('ERROR_REPORTE', MSG_FA04, 500);
    }
  }

  private async hoy(m: EntityManager): Promise<string> {
    const [r] = await m.query(`SELECT to_char(CURRENT_DATE,'YYYY-MM-DD') AS hoy`);
    return r.hoy;
  }

  /**
   * Filtro SQL del periodo y de los filtros opcionales. Los límites son días completos:
   * fecha_hora >= desde 00:00 y < (hasta + 1 día) 00:00. Así entra todo el último día, hasta 23:59:59.999.
   * Por omisión solo ventas PAGADAS; con incluirCanceladas también las CANCELADAS (para el detalle).
   */
  private alcance(p: { desde: string; hasta: string }, f: FiltroReporteDto, incluirCanceladas = false): Alcance {
    const params: unknown[] = [p.desde, p.hasta];
    const cond = [`pa.fecha_hora >= $1::date`, `pa.fecha_hora < $2::date + 1`, incluirCanceladas ? 'true' : `pa.estatus = 'PAGADO'`];
    if (f.idTipo) { params.push(f.idTipo); cond.push(`mc.id_tipo = $${params.length}`); }
    if (f.metodo) { params.push(f.metodo); cond.push(`pa.metodo_pago = $${params.length}`); }
    return { where: cond.join(' AND '), params };
  }

  /** Indicadores y desgloses; verifica que cuadren (FA-04). */
  private async resumen(m: EntityManager, a: Alcance, p: { desde: string; hasta: string }) {
    const desde = `FROM pago pa JOIN membresia_contratada mc USING (id_membresia) WHERE ${a.where}`;
    const [tot] = await m.query(`SELECT count(*)::int AS ventas, coalesce(sum(pa.monto), 0) AS total ${desde}`, a.params);
    // Canceladas: mismo periodo y filtros, pero estatus CANCELADO (FA-06)
    const [can] = await m.query(
      `SELECT count(*)::int AS n FROM pago pa JOIN membresia_contratada mc USING (id_membresia)
        WHERE ${a.where.replace(`pa.estatus = 'PAGADO'`, `pa.estatus = 'CANCELADO'`)}`, a.params);
    // Por plan: nombre como está HOY en el catálogo (CU-03), agrupado por id para que un cambio de nombre no lo parta en dos
    const planes = await m.query(
      `SELECT mc.id_tipo AS "idTipo", t.nombre AS plan, count(*)::int AS ventas, sum(pa.monto) AS total
         ${desde.replace('WHERE', 'JOIN tipo_membresia t ON t.id_tipo = mc.id_tipo WHERE')}
        GROUP BY mc.id_tipo, t.nombre ORDER BY sum(pa.monto) DESC, t.nombre`, a.params);
    const metodos = await m.query(
      `SELECT pa.metodo_pago AS metodo, count(*)::int AS ventas, sum(pa.monto) AS total ${desde} GROUP BY pa.metodo_pago`, a.params);
    const dias = await m.query(
      `SELECT to_char(d, 'YYYY-MM-DD') AS fecha, coalesce(v.ventas, 0)::int AS ventas, coalesce(v.total, 0) AS total
         FROM generate_series($1::date, $2::date, interval '1 day') AS d
         LEFT JOIN (SELECT pa.fecha_hora::date AS dia, count(*) AS ventas, sum(pa.monto) AS total ${desde} GROUP BY 1) v ON v.dia = d::date
        ORDER BY d`, a.params);

    const total: Grupo = { totalCent: aCentavos(tot.total), ventas: tot.ventas };
    const gPlan = planes.map((x: any) => ({ ...x, totalCent: aCentavos(x.total) }));
    // El corte de caja siempre muestra los tres métodos, aunque alguno quede en $0.00
    const gMetodo = METODOS_PAGO.map((metodo) => {
      const x = metodos.find((r: any) => r.metodo === metodo);
      return { metodo, etiqueta: ETIQUETA_METODO[metodo], ventas: x?.ventas ?? 0, totalCent: x ? aCentavos(x.total) : 0 };
    });
    if (!corteCuadra(total, gPlan, gMetodo)) {
      console.error('CU-10 FA-04: el corte no cuadra', { total, gPlan, gMetodo });
      throw new ErrorNegocio('REPORTE_INCONSISTENTE', MSG_FA04, 500);
    }

    const sinVentas = total.ventas === 0;
    return {
      total: aPesos(total.totalCent), ventas: total.ventas, promedio: aPesos(promedioCent(total)), canceladas: can.n,
      porPlan: gPlan.map((x: any) => ({ idTipo: x.idTipo, plan: x.plan, ventas: x.ventas, total: aPesos(x.totalCent), porcentaje: porcentaje(x.totalCent, total.totalCent) })),
      porMetodo: gMetodo.map((x) => ({ metodo: x.metodo, etiqueta: x.etiqueta, ventas: x.ventas, total: aPesos(x.totalCent), porcentaje: porcentaje(x.totalCent, total.totalCent) })),
      porDia: dias.map((x: any) => ({ fecha: x.fecha, ventas: x.ventas, total: Number(x.total) })),
      cuadra: true, // si no cuadrara, ya se lanzó REPORTE_INCONSISTENTE
      sinVentas,
      mensaje: sinVentas ? 'No hay ventas registradas en el periodo seleccionado.' : 'El corte cuadra con el total.',
      rango: p,
    };
  }

  /** Filas del detalle (folio, fecha, cliente, plan, método, importe, empleado, estatus). */
  private async listaVentas(m: EntityManager, where: string, params: unknown[], limite: string) {
    const filas = await m.query(
      `SELECT pa.folio_recibo AS folio, to_char(pa.fecha_hora, 'YYYY-MM-DD HH24:MI') AS "fechaHora",
              pc.codigo AS "clienteCodigo", trim(pc.nombres || ' ' || pc.apellido_paterno || ' ' || coalesce(pc.apellido_materno, '')) AS cliente,
              coalesce(pa.plan_nombre, t.nombre) AS plan, pa.metodo_pago AS metodo, pa.monto AS importe,
              e.nombre_usuario AS empleado, pa.estatus, pa.motivo_cancelacion AS "motivoCancelacion"
         FROM pago pa
         JOIN membresia_contratada mc USING (id_membresia)
         JOIN tipo_membresia t ON t.id_tipo = mc.id_tipo
         JOIN persona pc ON pc.id_persona = mc.id_cliente
         JOIN empleado e ON e.id_persona = pa.id_empleado
        WHERE ${where}
        ORDER BY pa.fecha_hora DESC, pa.id_pago DESC ${limite}`, params);
    return filas.map((f: any) => ({ ...f, importe: Number(f.importe) }));
  }

  /** Texto de los filtros aplicados (SF-02, se muestran bajo el título). 404 si el plan no existe. */
  private async describirFiltros(m: EntityManager, f: FiltroReporteDto) {
    let plan: string | null = null;
    if (f.idTipo) {
      const [t] = await m.query('SELECT nombre FROM tipo_membresia WHERE id_tipo = $1', [f.idTipo]);
      if (!t) throw new ErrorNegocio('NO_ENCONTRADO', 'No existe el plan seleccionado.', 404);
      plan = t.nombre;
    }
    return { idTipo: f.idTipo ?? null, plan, metodo: f.metodo ?? null, metodoEtiqueta: f.metodo ? ETIQUETA_METODO[f.metodo] : null };
  }

  /** RE-07: fecha, hora y usuario que generó el reporte. */
  private async generacion(m: EntityManager, s: Sesion) {
    const [r] = await m.query(`SELECT to_char(now(), 'YYYY-MM-DD HH24:MI:SS') AS ahora`);
    return { generadoEn: r.ahora, generadoPor: { usuario: s.usuario, nombre: s.nombre } };
  }
}
