// SEMILLA: `npm run db:semilla`. Inserta los datos mínimos para que el sistema funcione:
// roles, permisos por rol, tipos de membresía y las cuentas de desarrollo "admin" y "recepcion".
// Se puede ejecutar varias veces sin duplicar nada gracias a ON CONFLICT DO NOTHING
// y a la revisión de si "admin" ya existe.
import { hash } from '@node-rs/argon2';
import { nuevoCliente } from './conexion';

export async function sembrar(): Promise<void> {
  const db = nuevoCliente();
  await db.connect();
  try {
    await db.query('BEGIN');
    // Roles del sistema: [nombre, descripción]
    for (const [n, d] of [
      ['Administrador', 'Acceso total al sistema'],
      ['Recepcionista', 'Altas de clientes, enrolamiento biométrico y cobros'],
      ['Entrenador', 'Consulta de clases y asistencia'],
    ]) await db.query('INSERT INTO rol (nombre, descripcion) VALUES ($1,$2) ON CONFLICT (nombre) DO NOTHING', [n, d]);

    // CU-01: permisos y matriz por rol. La API verifica estos permisos en cada ruta (src/auth/permisos.guard.ts).
    // Solo se AGREGAN: si el administrador quitó un permiso a un rol, la semilla no lo vuelve a poner
    // mientras ese rol ya tenga algún permiso.
    for (const [clave, d] of [
      ['clientes.gestionar', 'CU-02: registrar, consultar, editar, enrolar huella y dar de baja clientes'],
      ['ventas.registrar', 'CU-04: cobrar membresías y reimprimir recibos'],
      ['planes.consultar', 'CU-03: ver los planes activos (desde Venta)'],
      ['planes.gestionar', 'CU-03: dar de alta, editar, activar y desactivar planes'],
      ['reportes.ver', 'CU-10: reporte de ventas de cualquier periodo'],
      ['reportes.ver_propio', 'CU-10: corte del día con las ventas propias'],
      ['usuarios.gestionar', 'CU-08: administrar usuarios y roles (C2)'],
    ]) await db.query('INSERT INTO permiso (clave, descripcion) VALUES ($1,$2) ON CONFLICT (clave) DO NOTHING', [clave, d]);
    const matriz: Record<string, string[]> = {
      Administrador: ['clientes.gestionar', 'ventas.registrar', 'planes.consultar', 'planes.gestionar', 'reportes.ver', 'reportes.ver_propio', 'usuarios.gestionar'],
      Recepcionista: ['clientes.gestionar', 'ventas.registrar', 'planes.consultar', 'reportes.ver_propio'],
      Entrenador: [], // En C1 el Instructor solo ve el panel (CU-01, puntos por confirmar)
    };
    for (const [rol, claves] of Object.entries(matriz)) {
      const yaTiene = await db.query('SELECT 1 FROM rol_permiso rp JOIN rol r USING (id_rol) WHERE r.nombre = $1 LIMIT 1', [rol]);
      if (yaTiene.rowCount) continue;
      await db.query(
        `INSERT INTO rol_permiso (id_rol, id_permiso)
         SELECT r.id_rol, p.id_permiso FROM rol r JOIN permiso p ON p.clave = ANY($2) WHERE r.nombre = $1`, [rol, claves]);
    }

    // Tipos de membresía: [nombre, duración en días, precio, descripción del acceso, días del mes en que se vende (null = todos)]
    // Los precios solo se fijan al crear el plan; si ya existe, NO se tocan (los cambia el administrador
    // o una migración, como la 0005).
    for (const [n, dias, precio, detalles, diasDisponibles] of [
      ['Visita', 1, 50, 'Acceso por un día al área de pesas y cardio', null],
      ['Semanal', 7, 200, 'Acceso ilimitado al gimnasio durante 7 días', null],
      ['Mensual', 30, 600, 'Acceso ilimitado al gimnasio durante 30 días', null],
      ['Estudiante', 30, 550, 'Acceso ilimitado durante 30 días. Presentar credencial escolar vigente', null],
      ['Precio especial', 30, 550, 'Acceso ilimitado durante 30 días. Solo se vende el día 1 y el 15 de cada mes', [1, 15]],
      ['Trimestral', 90, 1500, 'Acceso ilimitado al gimnasio durante 90 días', null],
      ['Anual', 365, 5200, 'Acceso ilimitado al gimnasio durante 365 días', null],
    ]) {
      await db.query(
        'INSERT INTO tipo_membresia (nombre, duracion_dias, precio, detalles, dias_disponibles) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (nombre) DO NOTHING',
        [n, dias, precio, detalles, diasDisponibles]);
      await db.query('UPDATE tipo_membresia SET detalles = $2 WHERE nombre = $1 AND detalles IS NULL', [n, detalles]);
    }

    // Empleado administrador: primero su registro en persona, luego en empleado y su rol
    const ya = await db.query("SELECT 1 FROM empleado WHERE nombre_usuario = 'admin'");
    if (ya.rowCount === 0) {
      const p = await db.query(
        `INSERT INTO persona (nombres, apellido_paterno, fecha_nacimiento, sexo, telefono, correo)
         VALUES ('Administrador','Sistema','1990-01-01','O','0000000000','admin@optimusgym.local') RETURNING id_persona`);
      const id = p.rows[0].id_persona;
      // SOLO DESARROLLO: contraseña inicial admin123 (se cambiará desde CU-08).
      // Se guarda el hash Argon2, nunca la contraseña en texto plano.
      await db.query("INSERT INTO empleado (id_persona, nombre_usuario, contrasena_hash) VALUES ($1,'admin',$2)", [id, await hash('admin123')]);
      await db.query("INSERT INTO empleado_rol SELECT $1, id_rol FROM rol WHERE nombre='Administrador'", [id]);
    }

    // SOLO DESARROLLO: cuenta de Recepción (recepcion / recepcion123) para probar los permisos por rol.
    // Las cuentas reales las creará el administrador en CU-08 (C2).
    const yaRecepcion = await db.query("SELECT 1 FROM empleado WHERE lower(nombre_usuario) = 'recepcion'");
    if (yaRecepcion.rowCount === 0) {
      const p = await db.query(
        `INSERT INTO persona (nombres, apellido_paterno, fecha_nacimiento, sexo, telefono, correo)
         VALUES ('Recepción','Turno','1995-01-01','O','0000000001','recepcion@optimusgym.local') RETURNING id_persona`);
      const id = p.rows[0].id_persona;
      await db.query("INSERT INTO empleado (id_persona, nombre_usuario, contrasena_hash) VALUES ($1,'recepcion',$2)", [id, await hash('recepcion123')]);
      await db.query("INSERT INTO empleado_rol SELECT $1, id_rol FROM rol WHERE nombre='Recepcionista'", [id]);
    }
    await db.query('COMMIT');
    console.log('Semilla aplicada (roles, permisos, tipos de membresía, usuarios admin y recepcion).');
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    await db.end();
  }
}

// Solo se ejecuta si este archivo se corre directamente (no cuando lo importa reiniciar.ts)
if (require.main === module) sembrar().catch((e) => { console.error(e.message); process.exit(1); });
