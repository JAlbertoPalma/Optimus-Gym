// Pruebas de humo del CU-01 Iniciar sesión (y de la verificación de permisos que usan los demás CU).
// Se ejecutan con la API encendida:  npm run api:probar:sesion
// Requieren la migración 0006 y la semilla. Son RE-EJECUTABLES: crean empleados de prueba con usuario aleatorio
// directo en la BD (CU-08 aún no existe) y ajustan fechas en la BD para simular inactividad o bloqueos vencidos.
// Las pruebas describen el comportamiento CORRECTO: si una falla, el error está en el código, no en la prueba.
import 'dotenv/config';
import { createHmac } from 'crypto';
import { base, empleadoDePrueba, llamarApi, sql, tokenDe } from './sesion-prueba';

let ok = 0, fallos = 0;
function chequear(nombre: string, cond: boolean, extra: unknown = '') {
  console.log(`${cond ? '  ✔' : '  ✘'} ${nombre}${cond ? '' : '  → ' + (typeof extra === 'string' ? extra : JSON.stringify(extra))}`);
  cond ? ok++ : fallos++;
}
const login = (usuario: string, contrasena: string) => llamarApi('POST', '/api/v1/auth/login', { usuario, contrasena }, null);
const conToken = (t: string | null, m: string, ruta: string, cuerpo?: unknown) => llamarApi(m, ruta, cuerpo, t);
/** id de la sesión que lleva el token (campo "sid" del JWT). */
const sid = (token: string) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).sid as string;

(async () => {
  console.log('Pruebas de humo · CU-01 Iniciar sesión');

  // ---- Rutas públicas y sin sesión (SF-04) ----
  let r = await conToken(null, 'GET', '/health');
  chequear('/health no exige sesión (pantalla de acceso, FA-05)', r.estado === 200 && r.json.baseDeDatos === 'conectada', r.json);
  // Con el login apagado (LOGIN_ACTIVO distinto de true) una petición sin token entra como el administrador
  const loginActivo = (await (await fetch(base + '/config.js')).text()).includes('OG_SIN_LOGIN = null');
  console.log(`  (login ${loginActivo ? 'encendido' : 'apagado'})`);
  r = await conToken(null, 'GET', '/api/v1/auth/perfil');
  if (!loginActivo) {
    chequear('Login apagado: sin token se entra como administrador', r.estado === 200 && r.json.usuario?.roles?.includes('Administrador'), r.json);
    r = await conToken(null, 'POST', '/api/v1/auth/logout');
    chequear('Login apagado: cerrar sesión sin token no falla', r.estado === 200, r.json);
  } else {
    chequear('Sin token → 401 SIN_SESION (perfil)', r.estado === 401, r.json);
  }
  r = await conToken(null, 'GET', '/api/v1/clientes');
  if (loginActivo) chequear('Sin token → 401 SIN_SESION', r.estado === 401 && r.json.codigo === 'SIN_SESION', r.json);
  r = await conToken('esto.no.es-un-token', 'GET', '/api/v1/clientes');
  chequear('Token mal formado → 401 SESION_EXPIRADA', r.estado === 401 && r.json.codigo === 'SESION_EXPIRADA', r.json);
  // Token con la forma correcta pero firmado con otro secreto: nadie puede fabricar una sesión
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const cuerpoFalso = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ sub: 1, sid: '00000000-0000-0000-0000-000000000000', exp: 9_999_999_999 });
  const falso = cuerpoFalso + '.' + createHmac('sha256', 'otro-secreto-que-no-es-el-del-servidor').update(cuerpoFalso).digest('base64url');
  r = await conToken(falso, 'GET', '/api/v1/clientes');
  chequear('Token firmado con otro secreto → 401 SESION_EXPIRADA', r.estado === 401 && r.json.codigo === 'SESION_EXPIRADA', r.json);
  const sinFirma = b64({ alg: 'none', typ: 'JWT' }) + '.' + b64({ sub: 1, sid: '00000000-0000-0000-0000-000000000000' }) + '.';
  r = await conToken(sinFirma, 'GET', '/api/v1/clientes');
  chequear('Token sin firma (alg none) → 401', r.estado === 401, r.json);

  // ---- FA-01 campos vacíos ----
  r = await login('', '');
  chequear('FA-01 usuario y contraseña vacíos → 422 con ambos campos', r.estado === 422 && !!r.json.campos?.usuario && !!r.json.campos?.contrasena, r.json);
  r = await llamarApi('POST', '/api/v1/auth/login', { usuario: 'admin' }, null);
  chequear('FA-01 sin contraseña → 422 "Ingrese su usuario y su contraseña."', r.estado === 422 && r.json.campos?.contrasena === 'Ingrese su usuario y su contraseña.', r.json);

  // ---- FB-01 ----
  const rec = await empleadoDePrueba('Recepcionista');
  r = await login(rec.usuario.toUpperCase(), rec.contrasena);
  chequear('FB-01 entra (usuario sin distinguir mayúsculas) → 200 con token', r.estado === 200 && typeof r.json.token === 'string', r.json);
  const tRec = r.json.token as string;
  chequear('FB-01 devuelve nombre, rol y permisos del rol', r.json.usuario?.roles?.includes('Recepcionista') && r.json.permisos?.includes('ventas.registrar') && !r.json.permisos?.includes('planes.gestionar'), r.json);
  const horas = (new Date(r.json.expira).getTime() - new Date(r.json.inicio).getTime()) / 3_600_000;
  chequear('RE-04 la sesión vence a las 8 h y avisa 30 min de inactividad', Math.abs(horas - 8) < 0.01 && r.json.inactividadMin === 30, { horas, inactividad: r.json.inactividadMin });
  let [cuenta] = await sql('SELECT intentos_fallidos, ultimo_acceso FROM empleado WHERE id_persona = $1', [rec.id]);
  chequear('FB-01 paso 6: contador en 0 y último acceso registrado', cuenta.intentos_fallidos === 0 && cuenta.ultimo_acceso !== null, cuenta);
  let aud = await sql(`SELECT 1 FROM registro_auditoria WHERE id_empleado = $1 AND accion = 'INICIO_SESION'`, [rec.id]);
  chequear('FB-01 paso 8: auditoría INICIO_SESION', aud.length === 1, aud.length);
  r = await conToken(tRec, 'GET', '/api/v1/auth/perfil');
  chequear('GET /auth/perfil con el token → mismo usuario', r.estado === 200 && r.json.usuario?.usuario === rec.usuario, r.json);

  // ---- FA-02 ----
  r = await login('no_existe_' + Date.now(), 'loquesea');
  chequear('FA-02 usuario inexistente → 401 "Usuario o contraseña incorrectos." sin intentos restantes',
    r.estado === 401 && r.json.mensaje === 'Usuario o contraseña incorrectos.' && r.json.intentosRestantes === undefined, r.json);
  aud = await sql(`SELECT 1 FROM registro_auditoria WHERE accion = 'LOGIN_FALLIDO' AND id_empleado IS NULL AND detalle LIKE '%no_existe_%' AND fecha_hora > now() - interval '1 minute'`);
  chequear('FA-02 usuario inexistente → auditoría LOGIN_FALLIDO con el usuario capturado', aud.length >= 1, aud.length);
  r = await login(rec.usuario, 'incorrecta');
  chequear('FA-02 contraseña incorrecta → mismo mensaje, 4 intentos restantes',
    r.estado === 401 && r.json.mensaje === 'Usuario o contraseña incorrectos.' && r.json.intentosRestantes === 4, r.json);
  aud = await sql(`SELECT detalle FROM registro_auditoria WHERE id_empleado = $1 AND accion = 'LOGIN_FALLIDO'`, [rec.id]);
  chequear('RE-01 la contraseña capturada no queda en la auditoría', aud.length === 1 && !aud[0].detalle.includes('incorrecta'), aud);
  r = await login(rec.usuario, rec.contrasena);
  chequear('Entrar bien reinicia el contador (RE-03)', r.estado === 200, r.json);
  r = await login(rec.usuario, 'incorrecta');
  chequear('Después de entrar, el siguiente error vuelve a dejar 4 intentos', r.json.intentosRestantes === 4, r.json);

  // ---- FA-03 bloqueo por intentos ----
  const blo = await empleadoDePrueba('Recepcionista');
  for (let i = 1; i <= 4; i++) r = await login(blo.usuario, 'mal' + i);
  chequear('FA-03 4 errores → queda 1 intento', r.estado === 401 && r.json.intentosRestantes === 1, r.json);
  r = await login(blo.usuario, 'mal5');
  chequear('FA-03 5.º error → 423 CUENTA_NO_DISPONIBLE (bloqueada)', r.estado === 423 && r.json.codigo === 'CUENTA_NO_DISPONIBLE', r.json);
  r = await login(blo.usuario, blo.contrasena);
  chequear('FA-03 bloqueada: rechaza aunque la contraseña sea correcta', r.estado === 423 && r.json.mensaje.includes('bloqueada temporalmente'), r.json);
  [cuenta] = await sql(`SELECT round(extract(epoch FROM bloqueado_hasta - now()) / 60) AS min FROM empleado WHERE id_persona = $1`, [blo.id]);
  chequear('RE-03 el bloqueo dura 15 minutos', Number(cuenta.min) === 15, cuenta);
  await sql(`UPDATE empleado SET bloqueado_hasta = now() - interval '1 second' WHERE id_persona = $1`, [blo.id]);
  r = await login(blo.usuario, blo.contrasena);
  chequear('FA-03 al terminar el bloqueo puede entrar', r.estado === 200, r.json);

  // ---- FA-04 cuenta suspendida ----
  const sus = await empleadoDePrueba('Recepcionista');
  const tSus = await tokenDe(sus.usuario, sus.contrasena);
  await sql(`UPDATE empleado SET estatus = 'SUSPENDIDO', motivo_baja = 'Prueba', fecha_baja = now() WHERE id_persona = $1`, [sus.id]);
  r = await login(sus.usuario, sus.contrasena);
  chequear('FA-04 suspendida con contraseña correcta → 423', r.estado === 423 && r.json.codigo === 'CUENTA_NO_DISPONIBLE', r.json);
  r = await login(sus.usuario, 'incorrecta');
  chequear('FA-04 suspendida con contraseña incorrecta → 401 genérico (no revela el estado)', r.estado === 401 && r.json.codigo === 'CREDENCIALES_INVALIDAS', r.json);
  r = await conToken(tSus, 'GET', '/api/v1/clientes');
  chequear('Suspendida con sesión abierta → la siguiente petición se rechaza (401)', r.estado === 401, r.json);

  // ---- FA-08 / RE-05 permisos por rol ----
  r = await conToken(tRec, 'GET', '/api/v1/clientes?q=zzzz');
  chequear('Recepción → Clientes permitido', r.estado === 200, r.json);
  r = await conToken(tRec, 'GET', '/api/v1/ventas/catalogo');
  chequear('Recepción → Venta permitido', r.estado === 200, r.json);
  r = await conToken(tRec, 'GET', '/api/v1/planes');
  chequear('FA-08 Recepción → Membresías: 403 "No cuenta con permisos para realizar esta acción."',
    r.estado === 403 && r.json.mensaje === 'No cuenta con permisos para realizar esta acción.', r.json);
  r = await conToken(tRec, 'POST', '/api/v1/planes', { nombre: 'X', duracionDias: 1, precio: 1, diasSemana: [1] });
  chequear('FA-08 Recepción no puede crear planes aunque llame a la API directo', r.estado === 403, r.json);
  r = await conToken(tRec, 'GET', '/api/v1/reportes/ventas');
  chequear('FA-08 Recepción → reporte completo: 403', r.estado === 403, r.json);
  r = await conToken(tRec, 'GET', '/api/v1/reportes/mi-corte');
  chequear('Recepción → su corte del día permitido', r.estado === 200, r.json);
  const ins = await empleadoDePrueba('Entrenador');
  const tIns = await tokenDe(ins.usuario, ins.contrasena);
  r = await conToken(tIns, 'GET', '/api/v1/clientes');
  chequear('Instructor → Clientes: 403 (en C1 solo ve el panel)', r.estado === 403, r.json);
  // Iniciar el lector de huella exige el permiso de clientes (sin él no se lanza nada en la computadora)
  r = await conToken(tIns, 'POST', '/api/v1/lector/iniciar');
  chequear('Instructor → iniciar el lector de huella: 403', r.estado === 403, r.json);
  // Con el login apagado esta llamada sí se permite (e iniciaría el lector), así que no se hace
  if (loginActivo) r = await llamarApi('POST', '/api/v1/lector/iniciar', undefined, null);
  if (loginActivo) chequear('Iniciar el lector sin sesión → 401', r.estado === 401, r.json);
  r = await conToken(tIns, 'GET', '/api/v1/auth/perfil');
  chequear('Instructor → perfil sí (menú con Panel)', r.estado === 200 && r.json.permisos?.length === 0, r.json);
  // Un cambio de rol aplica en la siguiente petición, sin volver a entrar
  await sql(`DELETE FROM empleado_rol WHERE id_persona = $1`, [rec.id]);
  r = await conToken(tRec, 'GET', '/api/v1/clientes?q=zzzz');
  chequear('Quitar el rol aplica de inmediato → 403', r.estado === 403, r.json);
  await sql(`INSERT INTO empleado_rol SELECT $1, id_rol FROM rol WHERE nombre = 'Recepcionista'`, [rec.id]);

  // ---- SF-02 sesión vencida o inactiva ----
  const ina = await empleadoDePrueba('Recepcionista');
  const tIna = await tokenDe(ina.usuario, ina.contrasena);
  await sql(`UPDATE sesion SET ultima_actividad = now() - interval '29 minutes' WHERE id_sesion = $1`, [sid(tIna)]);
  r = await conToken(tIna, 'GET', '/api/v1/auth/perfil');
  chequear('SF-02 con 29 min sin actividad sigue abierta (y se renueva)', r.estado === 200, r.json);
  await sql(`UPDATE sesion SET ultima_actividad = now() - interval '31 minutes' WHERE id_sesion = $1`, [sid(tIna)]);
  r = await conToken(tIna, 'GET', '/api/v1/auth/perfil');
  chequear('SF-02 con 31 min sin actividad → 401 SESION_EXPIRADA', r.estado === 401 && r.json.codigo === 'SESION_EXPIRADA', r.json);
  let [ses] = await sql('SELECT motivo_cierre FROM sesion WHERE id_sesion = $1', [sid(tIna)]);
  chequear('SF-02 la sesión queda cerrada por INACTIVIDAD', ses.motivo_cierre === 'INACTIVIDAD', ses);
  const ven = await empleadoDePrueba('Recepcionista');
  const tVen = await tokenDe(ven.usuario, ven.contrasena);
  await sql(`UPDATE sesion SET expira = now() - interval '1 second' WHERE id_sesion = $1`, [sid(tVen)]);
  r = await conToken(tVen, 'GET', '/api/v1/auth/perfil');
  [ses] = await sql('SELECT motivo_cierre FROM sesion WHERE id_sesion = $1', [sid(tVen)]);
  chequear('RE-04 pasada la vigencia de 8 h → 401 y cierre VENCIDA', r.estado === 401 && ses.motivo_cierre === 'VENCIDA', { r: r.json, ses });

  // ---- SF-01 cerrar sesión ----
  r = await conToken(tRec, 'POST', '/api/v1/auth/logout');
  chequear('SF-01 cerrar sesión → 200', r.estado === 200, r.json);
  r = await conToken(tRec, 'GET', '/api/v1/auth/perfil');
  chequear('SF-01 el token ya no sirve después de cerrar sesión → 401', r.estado === 401 && r.json.codigo === 'SESION_EXPIRADA', r.json);
  aud = await sql(`SELECT 1 FROM registro_auditoria WHERE id_empleado = $1 AND accion = 'CIERRE_SESION'`, [rec.id]);
  chequear('SF-01 auditoría CIERRE_SESION', aud.length === 1, aud.length);

  // ---- Cada operación queda a nombre del empleado en sesión (ya no del usuario demo) ----
  const adm = await empleadoDePrueba('Administrador');
  const tAdm = await tokenDe(adm.usuario, adm.contrasena);
  r = await conToken(tAdm, 'POST', '/api/v1/clientes', {
    nombres: 'Sesion', apellidoPaterno: 'Prueba', fechaNacimiento: '1990-01-01', sexo: 'M',
    telefono: '57' + String(Date.now()).slice(-8), correo: `s${Date.now()}@correo.com`,
    contactoEmergencia: { nombre: 'Contacto', telefono: '5712345678' }, observacionesAcceso: 'Prueba CU-01',
  });
  aud = await sql(`SELECT a.id_empleado FROM registro_auditoria a JOIN persona p ON p.id_persona = a.id_persona WHERE p.codigo = $1`, [r.json.codigo]);
  chequear('El alta de un cliente queda auditada con el empleado de la sesión', r.estado === 201 && aud[0]?.id_empleado === adm.id, { r: r.json, aud });

  console.log(`\nResultado: ${ok} correctas, ${fallos} fallidas`);
  process.exitCode = fallos ? 1 : 0;
})().catch((e) => { console.error(e); process.exitCode = 1; });
