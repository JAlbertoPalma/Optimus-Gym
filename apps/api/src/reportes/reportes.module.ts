// MÓDULO DE REPORTES (CU-10 Generar reporte de ventas). Lo importa app.module.ts.
import { Module } from '@nestjs/common';
import { ReportesController } from './reportes.controller';
import { ReportesService } from './reportes.service';

@Module({
  controllers: [ReportesController],
  providers: [ReportesService],
})
export class ReportesModule {}
