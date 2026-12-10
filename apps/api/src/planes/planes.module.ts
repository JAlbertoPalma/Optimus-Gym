// MÓDULO DE PLANES (CU-03 Administrar membresías). Lo importa app.module.ts.
import { Module } from '@nestjs/common';
import { PlanesController } from './planes.controller';
import { PlanesService } from './planes.service';

@Module({
  controllers: [PlanesController],
  providers: [PlanesService],
})
export class PlanesModule {}
