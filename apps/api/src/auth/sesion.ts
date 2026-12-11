// CU-01: tipos, decoradores y parámetros de la sesión. Los usan el guard (sesion.guard.ts) y los controladores.
//
// En un controlador:
//   @Permisos('planes.gestionar')            → la ruta exige ese permiso (si hay varios, basta con uno)
//   @Publico()                               → la ruta no exige sesión (solo /auth/login y /health)
//   metodo(@SesionActual() s: Sesion)        → datos del empleado que hace la petición
// Una ruta sin @Permisos ni @Publico solo exige una sesión vigente (ej. GET /auth/perfil).
import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';

/** Datos de la sesión que el guard deja en la petición después de verificar el token. */
export interface Sesion {
  idSesion: string;
  idEmpleado: number;
  usuario: string;
  nombre: string;
  roles: string[];
  permisos: string[];
  inicio: string;
  expira: string;
}

/**
 * Inicio de sesión apagado mientras no se use: solo LOGIN_ACTIVO=true en .env lo enciende.
 * Apagado, toda petición sin token se atiende como el administrador (AuthService.sesionSinLogin).
 */
export const LOGIN_ACTIVO = () => process.env.LOGIN_ACTIVO === 'true';

export const CLAVE_PERMISOS = 'og:permisos';
export const CLAVE_PUBLICO = 'og:publico';

export const Permisos = (...permisos: string[]) => SetMetadata(CLAVE_PERMISOS, permisos);
export const Publico = () => SetMetadata(CLAVE_PUBLICO, true);

export const SesionActual = createParamDecorator((_: unknown, ctx: ExecutionContext): Sesion => ctx.switchToHttp().getRequest().sesion);

// RE-03 y RE-04. Se pueden ajustar en .env (ej. para confirmarlos con el gimnasio) sin tocar el código.
const entero = (v: string | undefined, porDefecto: number) => (v === undefined || v === '' ? porDefecto : Number(v));
export const SESION_HORAS = () => entero(process.env.SESION_HORAS, 8);
export const INACTIVIDAD_MIN = () => entero(process.env.SESION_INACTIVIDAD_MIN, 30);
export const MAX_INTENTOS = () => entero(process.env.LOGIN_MAX_INTENTOS, 5);
export const BLOQUEO_MIN = () => entero(process.env.LOGIN_BLOQUEO_MIN, 15);
