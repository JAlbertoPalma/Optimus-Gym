// SERVICIO DE AUTENTICACIÓN (CU-01 Iniciar sesión). Lo usan auth.controller.ts y sesion.guard.ts.
//
// Cómo funciona la sesión:
//  1. login() verifica usuario y contraseña, crea una fila en "sesion" y firma un token JWT con su id.
//  2. La aplicación manda el token en cada petición (encabezado Authorization: Bearer <token>).
//  3. El guard (sesion.guard.ts) llama a validarSesion(): revisa la firma del token y que la sesión siga abierta,
//     no haya pasado su vigencia (8 h) ni 30 min sin actividad, y que la cuenta siga activa. Luego revisa el permiso.
// Guardar la sesión en la BD permite cerrarla de verdad (logout, inactividad); un JWT solo no se puede revocar.
//
// Las contraseñas se guardan como hash Argon2 (desde E1, db/semilla.ts); nunca en claro ni en el log (RE-01).
import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { hash, verify } from '@node-rs/argon2';
import { DataSource } from 'typeorm';
import { ErrorNegocio } from '../comun/errores';
import { LoginDto } from './login.dto';
import { BLOQUEO_MIN, INACTIVIDAD_MIN, MAX_INTENTOS, Sesion, SESION_HORAS } from './sesion';

const MSG_INCORRECTOS = 'Usuario o contraseña incorrectos.';
const MSG_NO_DISPONIBLE = 'Cuenta suspendida o bloqueada temporalmente. Solicita al administrador que la reactive.';
const MSG_EXPIRADA = 'Tu sesión expiró. Entra de nuevo para continuar.';

interface Cuenta {
  id_persona: number; nombre_usuario: string; contrasena_hash: string; estatus: string; bloqueado: boolean;
}

@Injectable()
export class AuthService {
  // Hash de una contraseña cualquiera: cuando el usuario no existe se verifica contra él para tardar lo mismo
  // que con un usuario real. Así el tiempo de respuesta no revela qué usuarios existen (RE-02).
  private hashFalso = hash('optimusgym-usuario-inexistente');

  constructor(private readonly ds: DataSource, private readonly jwt: JwtService) {}

  /** FB-01: valida la cuenta, crea la sesión y devuelve el token. FA-02, FA-03 y FA-04 lanzan ErrorNegocio. */
  async login(dto: LoginDto) {
    const [cuenta]: Cuenta[] = await this.ds.query(
      `SELECT id_persona, nombre_usuario, contrasena_hash, estatus, coalesce(bloqueado_hasta > now(), false) AS bloqueado
         FROM empleado WHERE lower(nombre_usuario) = lower($1)`, [dto.usuario]);

    // FA-02 (usuario inexistente): mismo mensaje que contraseña incorrecta y sin intentos restantes
    if (!cuenta) {
      await verify(await this.hashFalso, dto.contrasena).catch(() => false);
      await this.auditar(null, 'LOGIN_FALLIDO', `usuario "${dto.usuario}" (no existe)`);
      throw new ErrorNegocio('CREDENCIALES_INVALIDAS', MSG_INCORRECTOS, 401);
    }

    // FA-03: bloqueada por intentos. Se rechaza aunque la contraseña sea correcta y el intento no cuenta.
    if (cuenta.bloqueado) {
      await this.auditar(cuenta.id_persona, 'LOGIN_FALLIDO', `usuario "${cuenta.nombre_usuario}" (cuenta bloqueada)`);
      throw new ErrorNegocio('CUENTA_NO_DISPONIBLE', MSG_NO_DISPONIBLE, 423);
    }

    const correcta = await verify(cuenta.contrasena_hash, dto.contrasena).catch(() => false);
    if (!correcta) {
      // Suma el intento y, al llegar al máximo, bloquea la cuenta. Una sola sentencia: dos intentos
      // simultáneos no pueden leer el mismo contador (los valores de la derecha son los de ANTES del UPDATE).
      // Con UPDATE … RETURNING, TypeORM devuelve [filas, número de filas afectadas]: r = filas
      const [r] = await this.ds.query(
        `UPDATE empleado
            SET intentos_fallidos = CASE WHEN intentos_fallidos + 1 >= $2 THEN 0 ELSE intentos_fallidos + 1 END,
                bloqueado_hasta   = CASE WHEN intentos_fallidos + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE bloqueado_hasta END
          WHERE id_persona = $1
        RETURNING intentos_fallidos, coalesce(bloqueado_hasta > now(), false) AS bloqueado`,
        [cuenta.id_persona, MAX_INTENTOS(), BLOQUEO_MIN()]);
      await this.auditar(cuenta.id_persona, 'LOGIN_FALLIDO',
        `usuario "${cuenta.nombre_usuario}"${r[0].bloqueado ? ` · cuenta bloqueada ${BLOQUEO_MIN()} min` : ''}`);
      if (r[0].bloqueado) throw new ErrorNegocio('CUENTA_NO_DISPONIBLE', MSG_NO_DISPONIBLE, 423);
      const restantes = MAX_INTENTOS() - r[0].intentos_fallidos;
      throw new ErrorNegocio('CREDENCIALES_INVALIDAS', MSG_INCORRECTOS, 401, undefined, { intentosRestantes: restantes });
    }

    // FA-04: suspendida o dada de baja. Solo se informa con la contraseña correcta.
    if (cuenta.estatus !== 'ACTIVO') {
      await this.auditar(cuenta.id_persona, 'LOGIN_FALLIDO', `usuario "${cuenta.nombre_usuario}" (cuenta ${cuenta.estatus.toLowerCase()})`);
      throw new ErrorNegocio('CUENTA_NO_DISPONIBLE', MSG_NO_DISPONIBLE, 423);
    }

    // Pasos 6 a 8: reinicia el contador, crea la sesión y registra INICIO_SESION, todo junto.
    const idSesion = await this.ds.transaction(async (m) => {
      await m.query('UPDATE empleado SET intentos_fallidos = 0, bloqueado_hasta = NULL, ultimo_acceso = now() WHERE id_persona = $1', [cuenta.id_persona]);
      const [s] = await m.query(
        `INSERT INTO sesion (id_empleado, expira) VALUES ($1, now() + make_interval(hours => $2)) RETURNING id_sesion`,
        [cuenta.id_persona, SESION_HORAS()]);
      await m.query(
        `INSERT INTO registro_auditoria (id_empleado, accion, entidad_afectada, detalle) VALUES ($1,'INICIO_SESION','sesion',$2)`,
        [cuenta.id_persona, `sesión ${s.id_sesion}`]);
      return s.id_sesion as string;
    });

    const token = await this.jwt.signAsync({ sub: cuenta.id_persona, sid: idSesion }, { expiresIn: `${SESION_HORAS()}h` });
    const sesion = await this.validarSesion({ sub: cuenta.id_persona, sid: idSesion });
    return { token, inactividadMin: INACTIVIDAD_MIN(), ...this.perfil(sesion), mensaje: `Bienvenido, ${sesion.nombre}` };
  }

  /** SF-01: cierra la sesión. Después el token ya no sirve aunque su firma siga vigente. */
  async logout(s: Sesion) {
    if (!s.idSesion) return { mensaje: 'Sesión cerrada' }; // login apagado: no hay sesión que cerrar
    await this.ds.transaction(async (m) => {
      await m.query(`UPDATE sesion SET cierre = now(), motivo_cierre = 'LOGOUT' WHERE id_sesion = $1 AND cierre IS NULL`, [s.idSesion]);
      await m.query(
        `INSERT INTO registro_auditoria (id_empleado, accion, entidad_afectada, detalle) VALUES ($1,'CIERRE_SESION','sesion',$2)`,
        [s.idEmpleado, `sesión ${s.idSesion}`]);
    });
    return { mensaje: 'Sesión cerrada' };
  }

  /** Lo que la aplicación necesita para armar el menú: quién es, sus roles, sus permisos y cuándo vence. */
  perfil(s: Sesion) {
    return { usuario: { usuario: s.usuario, nombre: s.nombre, roles: s.roles }, permisos: s.permisos, inicio: s.inicio, expira: s.expira };
  }

  /** Verifica la firma y la vigencia del token. Devuelve su contenido o lanza SESION_EXPIRADA (SF-02). */
  async verificarToken(token: string): Promise<{ sub: number; sid: string }> {
    try {
      const p = await this.jwt.verifyAsync(token, { algorithms: ['HS256'] });
      if (typeof p?.sub !== 'number' || typeof p?.sid !== 'string') throw new Error('token sin datos de sesión');
      return p;
    } catch {
      throw new ErrorNegocio('SESION_EXPIRADA', MSG_EXPIRADA, 401);
    }
  }

  /**
   * SF-04 (parte 1): la sesión del token sigue abierta y la cuenta sigue activa. Registra la actividad.
   * Los roles y permisos se leen en cada petición: una suspensión o un cambio de rol aplica de inmediato.
   */
  async validarSesion(p: { sub: number; sid: string }): Promise<Sesion> {
    // Solo "toca" la sesión si sigue abierta, no venció y no lleva 30 min sin actividad.
    // Ojo: con UPDATE … RETURNING, TypeORM devuelve [filas, número de filas afectadas]
    const [[viva]] = await this.ds.query(
      `UPDATE sesion SET ultima_actividad = now()
        WHERE id_sesion = $1 AND id_empleado = $2 AND cierre IS NULL
          AND expira > now() AND ultima_actividad > now() - make_interval(mins => $3)
      RETURNING to_char(inicio, 'YYYY-MM-DD"T"HH24:MI:SSTZH:TZM') AS inicio, to_char(expira, 'YYYY-MM-DD"T"HH24:MI:SSTZH:TZM') AS expira`,
      [p.sid, p.sub, INACTIVIDAD_MIN()]);
    if (!viva) {
      // Deja constancia de por qué se cerró (si seguía marcada como abierta)
      await this.ds.query(
        `UPDATE sesion SET cierre = now(), motivo_cierre = CASE WHEN expira <= now() THEN 'VENCIDA' ELSE 'INACTIVIDAD' END
          WHERE id_sesion = $1 AND id_empleado = $2 AND cierre IS NULL`, [p.sid, p.sub]);
      throw new ErrorNegocio('SESION_EXPIRADA', MSG_EXPIRADA, 401);
    }

    const e = await this.datosEmpleado(p.sub);
    // Suspendida o dada de baja mientras tenía la sesión abierta → se cierra
    if (!e || e.estatus !== 'ACTIVO') {
      await this.ds.query(`UPDATE sesion SET cierre = now(), motivo_cierre = 'VENCIDA' WHERE id_sesion = $1 AND cierre IS NULL`, [p.sid]);
      throw new ErrorNegocio('CUENTA_NO_DISPONIBLE', MSG_NO_DISPONIBLE, 401);
    }
    return { idSesion: p.sid, idEmpleado: p.sub, usuario: e.usuario, nombre: e.nombre, roles: e.roles, permisos: e.permisos,
      inicio: viva.inicio, expira: viva.expira };
  }

  /**
   * Login apagado (LOGIN_ACTIVO distinto de true): la petición se atiende como el administrador, sin crear sesión.
   * Así las ventas, los cambios y la auditoría siguen quedando a nombre de un empleado.
   */
  async sesionSinLogin(): Promise<Sesion> {
    const [a] = await this.ds.query(
      `SELECT e.id_persona FROM empleado e JOIN empleado_rol er USING (id_persona) JOIN rol r USING (id_rol)
        WHERE r.nombre = 'Administrador' AND e.estatus = 'ACTIVO'
        ORDER BY (e.nombre_usuario = 'admin') DESC, e.id_persona LIMIT 1`);
    if (!a) throw new ErrorNegocio('SIN_ADMINISTRADOR', 'No hay un administrador activo. Ejecuta npm run db:semilla.', 500);
    const e = await this.datosEmpleado(a.id_persona);
    return { idSesion: '', idEmpleado: a.id_persona, usuario: e.usuario, nombre: e.nombre, roles: e.roles, permisos: e.permisos,
      inicio: '', expira: '' };
  }

  /** Nombre, estatus, roles y permisos de un empleado. */
  private async datosEmpleado(idEmpleado: number) {
    const [e] = await this.ds.query(
      `SELECT e.nombre_usuario AS usuario, e.estatus, trim(p.nombres || ' ' || p.apellido_paterno) AS nombre,
              coalesce((SELECT array_agg(r.nombre ORDER BY r.nombre) FROM empleado_rol er JOIN rol r USING (id_rol)
                         WHERE er.id_persona = e.id_persona), '{}') AS roles,
              coalesce((SELECT array_agg(DISTINCT pe.clave ORDER BY pe.clave) FROM empleado_rol er
                          JOIN rol_permiso rp USING (id_rol) JOIN permiso pe USING (id_permiso)
                         WHERE er.id_persona = e.id_persona), '{}') AS permisos
         FROM empleado e JOIN persona p USING (id_persona) WHERE e.id_persona = $1`, [idEmpleado]);
    return e;
  }

  private async auditar(idEmpleado: number | null, accion: string, detalle: string) {
    await this.ds.query(
      `INSERT INTO registro_auditoria (id_empleado, accion, entidad_afectada, detalle) VALUES ($1,$2,'sesion',$3)`,
      [idEmpleado, accion, detalle.slice(0, 400)]);
  }
}
