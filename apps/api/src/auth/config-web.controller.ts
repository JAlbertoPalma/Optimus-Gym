// GET /config.js: le dice a la interfaz web si se usa el inicio de sesión. Lo cargan las páginas antes de sesion.js y login.js.
//  - Login encendido → window.OG_SIN_LOGIN = null (la interfaz pide iniciar sesión).
//  - Login apagado   → window.OG_SIN_LOGIN = { usuario, permisos } del administrador con el que se trabaja.
import { Controller, Get, Header } from '@nestjs/common';
import { AuthService } from './auth.service';
import { LOGIN_ACTIVO, Publico } from './sesion';

@Publico()
@Controller('config.js')
export class ConfigWebController {
  constructor(private readonly auth: AuthService) {}

  @Get()
  @Header('Content-Type', 'application/javascript; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  async config() {
    const perfil = LOGIN_ACTIVO() ? null : this.auth.perfil(await this.auth.sesionSinLogin());
    return `window.OG_SIN_LOGIN = ${JSON.stringify(perfil)};`;
  }
}
