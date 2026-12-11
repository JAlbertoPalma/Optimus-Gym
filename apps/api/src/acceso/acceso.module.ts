// MÓDULO DEL SALUDO DEL PANEL. Lo importa app.module.ts. Usa los servicios de clientes y de ventas.
import { Module } from '@nestjs/common';
import { ClientesModule } from '../clientes/clientes.module';
import { VentasModule } from '../ventas/ventas.module';
import { AccesoController } from './acceso.controller';
import { AccesoService } from './acceso.service';

@Module({ imports: [ClientesModule, VentasModule], controllers: [AccesoController], providers: [AccesoService] })
export class AccesoModule {}
