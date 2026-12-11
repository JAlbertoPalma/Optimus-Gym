// GUARD GLOBAL (CU-01 SF-04): se ejecuta ANTES de cada ruta de la API. Se registra en auth.module.ts (APP_GUARD).
//  1. Si la ruta es @Publico() → pasa.
//  2. Lee el token del encabezado Authorization: Bearer <token>. Sin token → 401 SIN_SESION.
//  3. Verifica la firma, la vigencia y que la sesión siga abierta y activa → si no, 401 SESION_EXPIRADA (SF-02).
//  4. Si la ruta tiene @Permisos(...), el empleado debe tener al menos uno → si no, 403 SIN_PERMISO (FA-08).
//  5. Deja los datos de la sesión en la petición; el controlador los recibe con @SesionActual().
// Con el login apagado (LOGIN_ACTIVO distinto de true), una petición sin token se atiende como el administrador.
// RE-05: así el permiso se verifica en el servidor aunque alguien llame a la API sin pasar por el menú.
import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ErrorNegocio } from '../comun/errores';
import { AuthService } from './auth.service';
import { CLAVE_PERMISOS, CLAVE_PUBLICO, LOGIN_ACTIVO, Sesion } from './sesion';

@Injectable()
export class SesionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly auth: AuthService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const objetivos = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(CLAVE_PUBLICO, objetivos)) return true;

    const req = ctx.switchToHttp().getRequest();
    const [tipo, token] = String(req.headers?.authorization ?? '').split(' ');
    let sesion: Sesion;
    if (tipo === 'Bearer' && token) sesion = await this.auth.validarSesion(await this.auth.verificarToken(token));
    else if (!LOGIN_ACTIVO()) sesion = await this.auth.sesionSinLogin();
    else throw new ErrorNegocio('SIN_SESION', 'Inicia sesión para continuar.', 401);

    const requeridos = this.reflector.getAllAndOverride<string[]>(CLAVE_PERMISOS, objetivos) ?? [];
    if (requeridos.length && !requeridos.some((p) => sesion.permisos.includes(p)))
      throw new ErrorNegocio('SIN_PERMISO', 'No cuenta con permisos para realizar esta acción.', 403);

    req.sesion = sesion;
    return true;
  }
}
