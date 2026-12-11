// MÓDULO DE AUTENTICACIÓN (CU-01). Lo importa app.module.ts.
// Registra SesionGuard como guard GLOBAL (APP_GUARD): protege TODAS las rutas de la API, incluidas las de
// CU-02, CU-03, CU-04 y CU-10, sin tener que acordarse de ponerlo en cada controlador.
import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { ConfigWebController } from './config-web.controller';
import { SesionGuard } from './sesion.guard';

@Module({
  // JWT_SECRETO se valida al arrancar (main.ts). Algoritmo HS256 (el de omisión).
  imports: [JwtModule.registerAsync({ useFactory: () => ({ secret: process.env.JWT_SECRETO }) })],
  controllers: [AuthController, ConfigWebController],
  providers: [AuthService, { provide: APP_GUARD, useClass: SesionGuard }],
})
export class AuthModule {}
