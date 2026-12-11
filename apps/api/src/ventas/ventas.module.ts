// MÓDULO DE VENTAS (CU-04 Registrar venta de membresía). Lo importa app.module.ts.
import { Module } from '@nestjs/common';
import { VentasController } from './ventas.controller';
import { VentasService } from './ventas.service';

@Module({
  controllers: [VentasController],
  providers: [VentasService],
  exports: [VentasService],
})
export class VentasModule {}
