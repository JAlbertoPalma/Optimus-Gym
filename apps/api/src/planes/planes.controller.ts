// CONTROLADOR DE PLANES (CU-03 Administrar membresías). Rutas bajo /api/v1/planes. Sin reglas de negocio:
// todo está en planes.service.ts. Solo el Administrador (permiso planes.gestionar) usa estas rutas (RE-06);
// la Recepcionista ve los planes activos desde Venta (GET /ventas/catalogo).
import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { Permisos, Sesion, SesionActual } from '../auth/sesion';
import { ConfirmacionDto, CrearPlanDto, EditarPlanDto, FiltroPlanesDto, IdPlanDto } from './planes.dto';
import { PlanesService } from './planes.service';

@Permisos('planes.gestionar')
@Controller('planes')
export class PlanesController {
  constructor(private readonly svc: PlanesService) {}

  // GET /api/v1/planes?q=texto&estado=TODOS|ACTIVOS|INACTIVOS → indicadores y catálogo (SF-01)
  @Get()
  listar(@Query() f: FiltroPlanesDto) {
    return this.svc.listar(f);
  }

  // GET /api/v1/planes/:id → un plan, para el formulario de edición
  @Get(':id')
  obtener(@Param() p: IdPlanDto) {
    return this.svc.obtener(p.id);
  }

  // POST /api/v1/planes → alta (FB-01)
  @Post()
  @HttpCode(201)
  crear(@Body() dto: CrearPlanDto, @SesionActual() s: Sesion) {
    return this.svc.crear(dto, s.idEmpleado);
  }

  // PATCH /api/v1/planes/:id → editar lo enviado (SF-02). Puede responder requiereConfirmacion (FA-08).
  @Patch(':id')
  editar(@Param() p: IdPlanDto, @Body() dto: EditarPlanDto, @SesionActual() s: Sesion) {
    return this.svc.editar(p.id, dto, s.idEmpleado);
  }

  // POST /api/v1/planes/:id/desactivar → SF-03. Puede responder requiereConfirmacion (FA-04).
  @Post(':id/desactivar')
  @HttpCode(200)
  desactivar(@Param() p: IdPlanDto, @Body() dto: ConfirmacionDto, @SesionActual() s: Sesion) {
    return this.svc.desactivar(p.id, dto.confirmado === true, s.idEmpleado);
  }

  // POST /api/v1/planes/:id/activar → SF-04
  @Post(':id/activar')
  @HttpCode(200)
  activar(@Param() p: IdPlanDto, @SesionActual() s: Sesion) {
    return this.svc.activar(p.id, s.idEmpleado);
  }
}
