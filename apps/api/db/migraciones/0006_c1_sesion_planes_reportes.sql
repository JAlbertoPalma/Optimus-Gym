-- OptimusGym · Migración 0006 · Iteración C1 (CU-01, CU-03 y CU-10) · PostgreSQL 14+
-- 1. CU-01 Iniciar sesión: bloqueo por intentos, cuentas suspendidas, sesiones y permisos por rol.
-- 2. CU-03 Administrar membresías: días de la semana en que se vende un plan y nombre único sin acentos.
-- 3. CU-10 Generar reporte de ventas: índice para consultar pagos por fecha y estatus.
-- Los permisos de cada rol (rol_permiso) los carga db/semilla.ts.

-- ============================================================================ CU-01
-- Estado de la cuenta del empleado:
--  - intentos_fallidos: intentos seguidos con contraseña incorrecta; vuelve a 0 al entrar o al bloquearse.
--  - bloqueado_hasta: tras 5 intentos fallidos la cuenta no entra hasta esta hora (RE-03, 15 min).
--  - ultimo_acceso: fecha y hora del último inicio de sesión correcto.
ALTER TABLE empleado
  ADD COLUMN intentos_fallidos SMALLINT NOT NULL DEFAULT 0 CHECK (intentos_fallidos >= 0),
  ADD COLUMN bloqueado_hasta   TIMESTAMPTZ,
  ADD COLUMN ultimo_acceso     TIMESTAMPTZ;

-- FA-04: el administrador puede SUSPENDER una cuenta (CU-08) sin darla de baja. Igual que la baja, exige motivo.
ALTER TABLE empleado DROP CONSTRAINT IF EXISTS empleado_estatus_check;
ALTER TABLE empleado ADD CONSTRAINT empleado_estatus_check CHECK (estatus IN ('ACTIVO','SUSPENDIDO','INACTIVO'));

-- El usuario se busca sin distinguir mayúsculas (FB-01 paso 4): "Admin" y "admin" no pueden ser dos cuentas.
CREATE UNIQUE INDEX ux_empleado_usuario ON empleado (lower(nombre_usuario));

-- Permisos (matriz por rol). Ej.: planes.gestionar, reportes.ver. RE-05: se verifican en la API, no solo en el menú.
CREATE TABLE permiso (
  id_permiso  SERIAL PRIMARY KEY,
  clave       VARCHAR(40) NOT NULL UNIQUE,
  descripcion VARCHAR(200)
);

CREATE TABLE rol_permiso (
  id_rol     INT NOT NULL REFERENCES rol (id_rol),
  id_permiso INT NOT NULL REFERENCES permiso (id_permiso),
  PRIMARY KEY (id_rol, id_permiso)
);

-- Sesiones. El token JWT lleva el id de la sesión; el servidor la revisa en cada petición, así funcionan
-- el cierre de sesión (SF-01) y el cierre por inactividad (SF-02), que un JWT solo no puede revocar.
--  - expira: inicio + 8 horas (RE-04, un turno).
--  - ultima_actividad: se actualiza en cada petición; 30 min sin actividad cierran la sesión.
--  - cierre / motivo_cierre: NULL mientras está abierta.
CREATE TABLE sesion (
  id_sesion        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  id_empleado      INT NOT NULL REFERENCES empleado (id_persona),
  inicio           TIMESTAMPTZ NOT NULL DEFAULT now(),
  ultima_actividad TIMESTAMPTZ NOT NULL DEFAULT now(),
  expira           TIMESTAMPTZ NOT NULL,
  cierre           TIMESTAMPTZ,
  motivo_cierre    VARCHAR(15) CHECK (motivo_cierre IN ('LOGOUT','INACTIVIDAD','VENCIDA')),
  CHECK ((cierre IS NULL) = (motivo_cierre IS NULL))
);
CREATE INDEX ix_sesion_empleado ON sesion (id_empleado, inicio);

-- LOGIN_FALLIDO con un usuario que no existe no tiene empleado al cual asociarse (FA-02).
-- El usuario capturado se guarda en "detalle".
ALTER TABLE registro_auditoria ALTER COLUMN id_empleado DROP NOT NULL;

-- ============================================================================ CU-03
-- Días de la SEMANA en que se vende el plan (RE-04): 1 = lunes … 7 = domingo (ISO). Al menos uno.
-- Se conserva dias_disponibles (días del MES, migración 0005) para planes como "Precio especial" (1 y 15).
-- Un plan se ofrece en CU-04 solo si hoy cumple los dos.
ALTER TABLE tipo_membresia
  ADD COLUMN dias_semana SMALLINT[] NOT NULL DEFAULT '{1,2,3,4,5,6,7}'
  CHECK (cardinality(dias_semana) > 0 AND 1 <= ALL (dias_semana) AND 7 >= ALL (dias_semana));

-- RE-03: nombre único sin distinguir mayúsculas ni acentos ("Básico" = "basico").
-- Mismas letras que normalizarTexto() en clientes.service.ts.
CREATE UNIQUE INDEX ux_tipo_membresia_nombre_norm
  ON tipo_membresia (translate(lower(nombre), 'áéíóúüñàèìòù', 'aeiouunaeiou'));

-- ============================================================================ CU-10
-- RE-06: el reporte filtra pagos por fecha y estatus.
CREATE INDEX ix_pago_fecha_estatus ON pago (fecha_hora, estatus);
