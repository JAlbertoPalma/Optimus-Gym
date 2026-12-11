// CONTROLADOR: define las rutas HTTP y le pasa el trabajo al servicio.
// No contiene reglas de negocio; solo recibe la petición y regresa lo que responda el servicio.
// Ruta completa = prefijo de main.ts (/api/v1) + este decorador ('clientes') = /api/v1/clientes
import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { Permisos, Sesion, SesionActual } from '../auth/sesion';
import { ClientesService } from './clientes.service';
import { ActualizarClienteDto, DarDeBajaDto } from './gestionar-cliente.dto';
import { HuellaDto, IdentificarHuellaDto, RegistrarClienteDto } from './registrar-cliente.dto';

// CU-01: todas las rutas exigen sesión y el permiso clientes.gestionar (Administrador y Recepcionista).
// @SesionActual() da el empleado que hace la operación, para la bitácora de auditoría.
@Permisos('clientes.gestionar')
@Controller('clientes')
export class ClientesController {
  // NestJS inyecta el servicio automáticamente (ver clientes.module.ts)
  constructor(private readonly svc: ClientesService) {}

  // POST /api/v1/clientes → alta (FB-01). Cuando llega aquí, ValidationPipe (main.ts) ya validó el DTO.
  @Post()
  @HttpCode(201)
  registrar(@Body() dto: RegistrarClienteDto, @SesionActual() s: Sesion) {
    return this.svc.registrarCliente(dto, s.idEmpleado);
  }

  // POST /api/v1/clientes/identificar → ¿de qué cliente es esta huella? (CU-04, buscar por huella). No guarda nada.
  @Post('identificar')
  @HttpCode(200)
  identificar(@Body() dto: IdentificarHuellaDto) {
    return this.svc.identificarPorHuella(dto);
  }

  // GET /api/v1/clientes?q=texto&estatus=ACTIVO → lista y búsqueda (SF-01).
  @Get()
  buscar(@Query('q') q?: string, @Query('estatus') estatus?: string) {
    return this.svc.buscarClientes(q, estatus);
  }

  // GET /api/v1/clientes/:codigo → ficha del cliente (datos, contacto, huellas activas).
  @Get(':codigo')
  ficha(@Param('codigo') codigo: string) {
    return this.svc.obtenerFicha(codigo);
  }

  // PATCH /api/v1/clientes/:codigo → editar datos (SF-02). Solo actualiza lo enviado.
  @Patch(':codigo')
  actualizar(@Param('codigo') codigo: string, @Body() dto: ActualizarClienteDto, @SesionActual() s: Sesion) {
    return this.svc.actualizarCliente(codigo, dto, s.idEmpleado);
  }

  // POST /api/v1/clientes/:codigo/huella → enrolar o reenrolar huella (SF-03 / FA-04).
  @Post(':codigo/huella')
  @HttpCode(201)
  enrolar(@Param('codigo') codigo: string, @Body() dto: HuellaDto, @SesionActual() s: Sesion) {
    return this.svc.enrolarHuella(codigo, dto, s.idEmpleado);
  }

  // POST /api/v1/clientes/:codigo/baja → baja lógica (SF-04); exige motivo.
  @Post(':codigo/baja')
  @HttpCode(200)
  baja(@Param('codigo') codigo: string, @Body() dto: DarDeBajaDto, @SesionActual() s: Sesion) {
    return this.svc.darDeBaja(codigo, dto, s.idEmpleado);
  }

  // POST /api/v1/clientes/:codigo/reactivar → reactivar (SF-04).
  @Post(':codigo/reactivar')
  @HttpCode(200)
  reactivar(@Param('codigo') codigo: string, @SesionActual() s: Sesion) {
    return this.svc.reactivar(codigo, s.idEmpleado);
  }
}
