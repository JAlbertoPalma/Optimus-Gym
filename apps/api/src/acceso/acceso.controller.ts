// CONTROLADOR DE SALUDO DEL PANEL (panel.html): el cliente apoya el dedo (o escribe su código) al llegar y se le saluda.
import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { Permisos } from '../auth/sesion';
import { AccesoService } from './acceso.service';
import { SaludoDto } from './saludo.dto';

@Permisos('clientes.gestionar', 'ventas.registrar')
@Controller('acceso')
export class AccesoController {
  constructor(private readonly svc: AccesoService) {}

  // POST /api/v1/acceso/saludo { plantillaBase64 } o { codigo } → quién es y cómo va su membresía.
  // 404 HUELLA_NO_ENCONTRADA si nadie tiene esa huella · 404 NO_ENCONTRADO si ningún cliente tiene ese código.
  @Post('saludo')
  @HttpCode(200)
  saludo(@Body() dto: SaludoDto) {
    return this.svc.saludo(dto);
  }
}
