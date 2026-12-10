// CONTROLADOR DE REPORTES (CU-10 Generar reporte de ventas). Rutas bajo /api/v1/reportes. Solo lectura.
//  - Administrador (reportes.ver): reporte de cualquier periodo, con filtros y detalle.
//  - Recepción (reportes.ver_propio): solo "Mi corte de hoy" con sus propias ventas (FA-05, propuesta).
import { Controller, Get, Query } from '@nestjs/common';
import { Permisos, Sesion, SesionActual } from '../auth/sesion';
import { FiltroDetalleDto, FiltroReporteDto } from './reportes.dto';
import { ReportesService } from './reportes.service';

@Controller('reportes')
export class ReportesController {
  constructor(private readonly svc: ReportesService) {}

  // GET /api/v1/reportes/ventas?periodo=HOY|SEMANA|MES|RANGO&desde=&hasta=&idTipo=&metodo= → resumen (FB-01)
  @Permisos('reportes.ver')
  @Get('ventas')
  generar(@Query() f: FiltroReporteDto, @SesionActual() s: Sesion) {
    return this.svc.generar(f, s);
  }

  // GET /api/v1/reportes/ventas/detalle?…&pagina=1 → listado paginado (SF-03)
  @Permisos('reportes.ver')
  @Get('ventas/detalle')
  detalle(@Query() f: FiltroDetalleDto) {
    return this.svc.detalle(f);
  }

  // GET /api/v1/reportes/mi-corte → corte del día con las ventas del empleado en sesión (FA-05)
  @Permisos('reportes.ver_propio')
  @Get('mi-corte')
  miCorte(@SesionActual() s: Sesion) {
    return this.svc.miCorte(s);
  }
}
