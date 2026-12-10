// CONTROLADOR DE AUTENTICACIÓN (CU-01 Iniciar sesión). Rutas bajo /api/v1/auth.
import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { AuthService } from './auth.service';
import { LoginDto } from './login.dto';
import { Publico, Sesion, SesionActual } from './sesion';

@Controller('auth')
export class AuthController {
  constructor(private readonly svc: AuthService) {}

  // POST /api/v1/auth/login → { token, usuario, permisos, expira, inactividadMin } (FB-01)
  @Publico()
  @Post('login')
  @HttpCode(200)
  login(@Body() dto: LoginDto) {
    return this.svc.login(dto);
  }

  // POST /api/v1/auth/logout → cierra la sesión del token (SF-01)
  @Post('logout')
  @HttpCode(200)
  logout(@SesionActual() s: Sesion) {
    return this.svc.logout(s);
  }

  // GET /api/v1/auth/perfil → quién está en sesión y sus permisos (para armar el menú al recargar la página)
  @Get('perfil')
  perfil(@SesionActual() s: Sesion) {
    return this.svc.perfil(s);
  }
}
