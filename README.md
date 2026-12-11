# OptimusGym

Sistema de gestión de gimnasio con acceso biométrico. Proyecto Integrador ITSON · RUP · Construcción C1.

**Avance actual: Construcción C1.** CU-01 Iniciar sesión (token JWT + sesión en BD, bloqueo por intentos, inactividad, permisos por rol verificados en la API), CU-03 Administrar membresías (catálogo de planes con días de venta) y CU-10 Generar reporte de ventas (por plan y por día; "Mis ventas de hoy" para Recepción) + migraciones 0006, 0007 (código de cliente de 5 dígitos) y 0008 (correo opcional) + pantallas web de acceso, panel, membresías y reportes con el logo del gimnasio + lector de huella de **prueba** con el sensor de la laptop + **311 pruebas automáticas** en verde.

**Cierre de E1 (`v0.1.0-e1`):** CU-02 Administrar Clientes completo en la API (alta, búsqueda sin distinguir acentos, ficha, edición, enrolamiento y reenrolamiento de huella, baja lógica y reactivación) + CU-04 Registrar venta de membresía (planes, cobro, vigencia por reemplazo y recibo) + migraciones 0001 a 0005 + interfaz web provisional + 117 pruebas automáticas en verde. Hallazgos H-01 a H-04 de CU-04 corregidos. Bitácora de cambios aprobados en [`CAMBIOS.md`](CAMBIOS.md).

## Requisitos
- Git, Node.js LTS (20 o 22), PostgreSQL 14+ (y DBeaver para ver las tablas)
- VS Code con extensiones: ESLint, Prettier, PostgreSQL/SQLTools (opcional), REST Client (opcional)

## Primeros pasos
```bash
npm install                       # en la raíz del proyecto
cp apps/api/.env.example apps/api/.env     # Windows: copy apps\api\.env.example apps\api\.env
# edita apps/api/.env y pon TU contraseña de PostgreSQL en DATABASE_URL
createdb -U postgres optimusgym   # o créala desde DBeaver/pgAdmin con nombre: optimusgym
npm run db:reiniciar              # crea las tablas + datos iniciales (BORRA lo que hubiera)
npm run api:dev                   # API en http://localhost:3000
```
- Interfaz web: abre http://localhost:3000 → entra directo como administrador (**el login está apagado por ahora**). Para pedir usuario y contraseña: `LOGIN_ACTIVO=true` en `apps/api/.env` y reiniciar la API (cuentas de desarrollo: `admin` / `admin123` y `recepcion` / `recepcion123`)
- Salud: http://localhost:3000/health
- Si la API no arranca y dice "Configuración inválida", revisa los valores de `apps/api/.env`.

### Después de hacer `git pull`
```bash
npm install          # por si cambiaron dependencias
npm run db:migrar    # aplica solo las migraciones nuevas, sin borrar datos
npm run db:semilla   # agrega datos iniciales nuevos (ej. permisos por rol y la cuenta recepcion); no duplica ni cambia precios
```
**Desde C1** la API no arranca sin `JWT_SECRETO` (mínimo 32 caracteres) en `apps/api/.env`. Copia las líneas nuevas de `apps/api/.env.example` y genera tu secreto con:
`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`

## Pruebas
Con la API encendida, en otra terminal. Las suites se pueden repetir sin reiniciar la base de datos.
```bash
npm run api:probar           # alta (índice derecho obligatorio), búsqueda (incluye O-04, sin acentos) → 40 correctas
npm run api:probar:gestion   # ficha, edición, huella, baja/reactivar → 27 correctas
npm run api:probar:venta     # CU-04 venta, pagos, duplicados, reemplazo de membresía → 41 correctas
npm run api:probar:calculos  # CU-04 cálculos (no requiere la API encendida) → 43 correctas
npm run api:probar:sesion    # CU-01 login, bloqueo, inactividad, cierre y permisos por rol → 46 correctas
npm run api:probar:planes    # CU-03 alta, validaciones, duplicados, edición, FA-08, días de venta, activar/desactivar → 44 correctas
npm run api:probar:reportes  # CU-10 totales, desgloses, canceladas, límites del día, rangos, Mi corte → 40 correctas
npm run api:probar:calculos-reporte  # CU-10 periodos y verificación del corte (no requiere la API) → 27 correctas
npm run api:probar:comparador # comparador de huellas, simulado y de la laptop (no requiere la API) → 11 correctas
npm run api:probar:todo      # todas las anteriores en orden
```
Total: **311 pruebas automáticas**. Las suites de C1 crean empleados y planes de prueba con nombre aleatorio y ajustan fechas directo en la BD (para simular inactividad o una venta de ayer). Los planes de prueba quedan desactivados al terminar.

## Huellas y lector de PRUEBA (sensor de la laptop)
El lector es solo un **puente**: captura la imagen de cada toque y la entrega. La **API** compara (duplicados), cifra (AES-256-GCM) y guarda en `plantilla_biometrica`; el lector no guarda ni compara nada. Cuando llegue el lector definitivo solo se reemplaza el puente. **La versión final usará un lector de huella con su SDK**; por ahora se usa el sensor Goodix (USB 27C6:5503) de Windows, que entrega imágenes de 80×64 píxeles.

- **Alta del cliente:** el **índice derecho es obligatorio**; los demás dedos son opcionales ("+ Agregar dedo"). Si el cliente no puede registrar huella, **Registrar sin huella** con el motivo en Observaciones de acceso (FA-08).
- **Capturar:** cada dedo tiene su botón. Si el lector no está corriendo, la pantalla lo inicia (`POST /api/v1/lector/iniciar`) y Windows pide permiso de administrador una vez (solo a esos programas les entrega la imagen). El servicio corre oculto; al capturar aparece un aviso pequeño al frente ("Índice derecho · toque 1 de 3") y al terminar regresa el foco al navegador. Cada dedo son 3 toques: levántalo y muévelo un poco entre toques.
- **Detenerlo:** `herramientas/lector-laptop/detener-lector.cmd`. Bitácora: `%TEMP%\optimusgym-lector.log`.
- **Equipos sin sensor (solo desarrollo):** abre `index.html?huellaSimulada` y "Capturar" genera plantillas aleatorias sin lector.

Limitaciones del sensor de la laptop: solo ve unos 4×3 mm del dedo y cada comparación tarda ~0.8 s, así que sirve para demostrar con pocas personas, no para identificar entre cientos de clientes. El umbral es `UMBRAL_HUELLA_LAPTOP` (63 por defecto). Para ver la detección de duplicados (FA-05), registra el mismo dedo en otro cliente.

## API (prefijo `/api/v1`)
> **Login apagado por ahora:** mientras `LOGIN_ACTIVO` no sea `true` en `.env`, una petición sin token se atiende como el administrador y la API solo responde en esta computadora. Debe encenderse antes de usarse en el gimnasio. Lo siguiente aplica con el login encendido.

**Desde C1 todas las rutas exigen sesión** (encabezado `Authorization: Bearer <token>`), excepto `POST /auth/login` y `GET /health`. Sin token → 401 `SIN_SESION`; sesión cerrada, vencida (8 h) o con 30 min sin actividad → 401 `SESION_EXPIRADA`; sin el permiso del rol → 403 `SIN_PERMISO`.

| Método | Ruta | Qué hace | CU-01 |
|---|---|---|---|
| POST | `/auth/login` | Entrar: `{ usuario, contrasena }` → token, usuario, roles, permisos, vigencia | FB-01 |
| POST | `/auth/logout` | Cerrar sesión (el token deja de servir) | SF-01 |
| GET | `/auth/perfil` | Quién está en sesión y sus permisos | SF-04 |

| Permiso | Administrador | Recepcionista | Entrenador |
|---|:-:|:-:|:-:|
| `clientes.gestionar` (CU-02) | ✔ | ✔ | |
| `ventas.registrar` (CU-04) | ✔ | ✔ | |
| `planes.consultar` / `planes.gestionar` (CU-03) | ✔ / ✔ | ✔ / — | |
| `reportes.ver` / `reportes.ver_propio` (CU-10) | ✔ / ✔ | — / ✔ | |
| `usuarios.gestionar` (CU-08, C2) | ✔ | | |

| Método | Ruta | Qué hace | CU-02 |
|---|---|---|---|
| POST | `/clientes` | Registrar cliente (`huellas`: índice derecho 2 obligatorio + opcionales; o sin huellas con motivo) | FB-01, FA-08 |
| GET | `/clientes?q=&estatus=` | Buscar / listar | SF-01 |
| GET | `/clientes/:codigo` | Ficha del cliente | — |
| PATCH | `/clientes/:codigo` | Editar datos (solo lo enviado) | SF-02 |
| POST | `/clientes/identificar` | Buscar por huella: devuelve a qué cliente pertenece (no guarda nada; lo usa Venta) | CU-04 |
| POST | `/lector/iniciar` | Inicia el servicio de PRUEBA del lector de la laptop (permiso `clientes.gestionar`) | — |
| POST | `/clientes/:codigo/huella` | Enrolar / reenrolar huella | SF-03, FA-04 |
| POST | `/clientes/:codigo/baja` | Baja lógica (motivo obligatorio) | SF-04 |
| POST | `/clientes/:codigo/reactivar` | Reactivar | SF-04 |

| Método | Ruta | Qué hace | CU-04 |
|---|---|---|---|
| GET | `/ventas/catalogo` | Planes activos y métodos de pago | — |
| GET | `/ventas/clientes/:codigo` | Cliente, membresía vigente y estado de acceso | — |
| POST | `/ventas/cotizar` | Calcula precio, total y vigencia (no guarda) | — |
| POST | `/ventas` | Registra la venta (idempotente por `claveIdempotencia`) | FB |
| GET | `/ventas/:folio` | Recibo de una venta (reimpresión) | — |

**Búsqueda de clientes (SF-01):** el nombre y los apellidos se comparan **sin distinguir acentos ni mayúsculas** ("ana lopez" encuentra a "Ana López"; O-04). Código, teléfono y correo se comparan tal cual (`ILIKE`). La pantalla de venta usa el mismo endpoint.

| Método | Ruta | Qué hace | CU-03 (`planes.gestionar`) |
|---|---|---|---|
| GET | `/planes?q=&estado=TODOS\|ACTIVOS\|INACTIVOS` | Indicadores y catálogo (con membresías vigentes por plan) | SF-01 |
| GET | `/planes/:id` | Un plan (formulario de edición) | — |
| POST | `/planes` | Alta | FB-01 |
| PATCH | `/planes/:id` | Editar lo enviado; con vigentes y cambio de precio/duración responde `requiereConfirmacion` hasta recibir `confirmado: true` | SF-02, FA-08 |
| POST | `/planes/:id/desactivar` | Desactivar (si es el único activo pide `confirmado: true`) | SF-03, FA-04 |
| POST | `/planes/:id/activar` | Activar | SF-04 |

| Método | Ruta | Qué hace | CU-10 |
|---|---|---|---|
| GET | `/reportes/ventas?periodo=HOY\|SEMANA\|MES\|RANGO&desde=&hasta=&idTipo=&metodo=` | Total, ventas, promedio, canceladas, por plan, por método, por día | FB-01 (`reportes.ver`) |
| GET | `/reportes/ventas/detalle?…&pagina=` | Listado paginado (20), incluye canceladas | SF-03 (`reportes.ver`) |
| GET | `/reportes/mi-corte` | Ventas propias de hoy (pantalla "Mis ventas de hoy") | FA-05 (`reportes.ver_propio`) |

| Método | Ruta | Qué hace | Permiso |
|---|---|---|---|
| POST | `/acceso/saludo` | Saludo del Panel: de quién es la huella (o el código) y cuántos días le quedan (solo informa; no guarda la visita ni abre el torniquete) | `clientes.gestionar` o `ventas.registrar` |

Pantallas: `login.html`, `panel.html` (espera la huella o, si se activa, el código del cliente y lo saluda), `index.html` (clientes), `venta.html` (o `venta.html?cliente=00001`), `planes.html`, `reportes.html`. El menú muestra solo las opciones del rol.

### Reglas del CU-01
- **Contraseñas** con hash Argon2 (desde E1). Mismo mensaje si el usuario no existe o la contraseña está mal; el usuario se busca sin distinguir mayúsculas.
- **5 intentos fallidos seguidos** bloquean la cuenta **15 minutos** (aunque después se escriba bien la contraseña). Entrar bien reinicia el contador. Una cuenta `SUSPENDIDO` o `INACTIVO` no entra.
- **Sesión:** máximo **8 horas** y se cierra con **30 minutos sin actividad**. Se guarda en la tabla `sesion`, así el cierre de sesión invalida el token. Roles y permisos se leen en cada petición: un cambio de rol o una suspensión aplica de inmediato.
- **Auditoría:** `INICIO_SESION`, `LOGIN_FALLIDO` (con el usuario capturado, nunca la contraseña) y `CIERRE_SESION`. Las operaciones de CU-02, CU-03 y CU-04 quedan a nombre del empleado en sesión.
- Valores ajustables en `.env`: `LOGIN_ACTIVO`, `SESION_HORAS`, `SESION_INACTIVIDAD_MIN`, `LOGIN_MAX_INTENTOS`, `LOGIN_BLOQUEO_MIN`.

### Reglas del CU-03
- Los planes **no se borran**: se desactivan. Un plan inactivo deja de venderse; las membresías ya vendidas no cambian.
- **Nombre único** sin distinguir mayúsculas ni acentos (índice en la BD). El nombre solo se puede cambiar si el plan no tiene ventas.
- Cambiar precio o duración solo afecta **ventas nuevas** (cada pago guarda una copia del plan con que se vendió).
- **Días de venta:** días de la semana (`dias_semana`, al menos uno) y, opcionalmente, días del mes (`dias_disponibles`, ej. Precio especial el 1 y el 15). En Venta un plan aparece solo si hoy cumple los dos.
- Cada cambio va en una transacción con su auditoría: `ALTA_PLAN`, `MODIFICACION_PLAN` (valor anterior → nuevo), `DESACTIVACION_PLAN`, `ACTIVACION_PLAN`.

### Reglas del CU-10
- **Solo lectura.** Las ventas canceladas no suman; se cuentan aparte y aparecen en el detalle con su motivo.
- Los periodos son días completos en la hora de Hermosillo (`ZONA_HORARIA`, se aplica a cada conexión con PostgreSQL). "Esta semana" empieza el lunes. Rango máximo: 366 días; no se aceptan fechas futuras.
- El total, la suma por plan y la suma por método deben cuadrar; si no, no se muestra nada (`REPORTE_INCONSISTENTE`). Todas las consultas de un reporte ven la misma foto de la BD (transacción `REPEATABLE READ` de solo lectura).
- **Exportar PDF** en la web usa "Imprimir → Guardar como PDF" con el nombre `Corte_AAAA-MM-DD`; en Electron será `printToPDF`.

### Reglas del CU-04
- **Precios** se leen de `tipo_membresia`; el servidor recalcula el total (el navegador no envía importes a cobrar).
- **Planes por día del mes:** `tipo_membresia.dias_disponibles` (ej. Precio especial solo el 1 y el 15); fuera de esos días no aparece en el catálogo ni se puede cobrar.
- **Tarjeta y transferencia** se cobran fuera del sistema; solo se registra el método de pago (sin referencia).
- **Sin promociones por ahora** (la migración 0004 elimina las tablas de promociones).
- **Vigencia ("la nueva reemplaza a la anterior"):** los días NO se apilan. La membresía nueva siempre inicia hoy y la anterior deja de contar (queda en el historial). La membresía actual es la última vendida. Fin = inicio + duración − 1.
- **Reemplazo de una membresía vigente:** solo si le faltan **menos de 7 días** para vencer (si no → `MEMBRESIA_VIGENTE`) y si el plan nuevo vence **después** que ella (el mismo día o antes → `PLAN_VENCE_ANTES`). Cuando se permite, se advierte que se sobrescribirá su fecha de vencimiento.
- **Transaccional y sin duplicados:** membresía + pago + bitácora en una transacción; candado por cliente y `clave_idempotencia` única.
- **Acceso:** se deriva de las membresías pagadas vigentes. El torniquete aún no está integrado.
- **Permisos:** permiso `ventas.registrar` (Administrador y Recepcionista). La venta queda a nombre del empleado en sesión.

## Estructura
```
apps/api/
  db/migraciones/0001_modelo_fase1.sql          modelo de datos Fase 1 (11 tablas)
  db/migraciones/0002_cu02_gestion_clientes.sql dirección y versionado de huellas (activa/inactiva)
  db/migraciones/0003_cu04_venta_membresia.sql  datos del cobro y folio de venta
  db/migraciones/0004_cu04_sin_promociones.sql  elimina las promociones
  db/migraciones/0005_cu04_planes_y_pagos.sql   planes por día del mes, nuevos precios, quita la referencia de pago
  db/migraciones/0006_c1_sesion_planes_reportes.sql  sesiones, permisos por rol, bloqueo de cuentas, días de la semana, nombre de plan único, índice del reporte
  db/migraciones/0007_codigo_cinco_digitos.sql  código de cliente de 5 dígitos (00001 … 99999)
  db/{migrar,semilla,reiniciar}.ts
  src/main.ts        arranque de la API y validación de la configuración
  db/migraciones/0008_correo_opcional.sql       el correo del cliente es opcional
  src/auth/          CU-01: login, sesión, guard global de sesión y permisos (@Permisos, @Publico, @SesionActual)
  src/planes/        CU-03: controlador, servicio y DTOs del catálogo de planes
  src/reportes/      CU-10: controlador, servicio, DTOs y cálculos puros (calculos-reporte.ts)
  src/clientes/      CU-02: controlador, servicio y DTOs (registrar y gestionar)
  src/ventas/        CU-04: controlador, servicio, DTOs y cálculos puros (calculos-venta.ts)
  src/comun/         errores (incluye 503 sin base de datos), cifrado AES-256-GCM, zona horaria
  src/huellas/       comparador: SIMULADO (byte a byte) y del lector de PRUEBA de la laptop (alineación de imágenes)
  public/            interfaz web: sesion.js (token, menú por rol, inactividad) · login.html/js · panel.html
                     index.html, app.js, estilos.css (CU-02) · venta.html/js/css (CU-04)
                     planes.html/js (CU-03) · reportes.html/js (CU-10) · c1.css · logo.png
  test/humo.ts           pruebas del alta y la búsqueda
  test/humo-gestion.ts   pruebas de la gestión del cliente
  test/humo-venta.ts     pruebas de la venta de membresía (CU-04)
  test/calculos-venta.ts pruebas unitarias de los cálculos del CU-04 (y días de venta del CU-03)
  test/sesion-prueba.ts  ayudas comunes: iniciar sesión, consultas directas y empleados de prueba
  test/humo-sesion.ts    pruebas del CU-01 · humo-planes.ts del CU-03 · humo-reportes.ts del CU-10
  test/calculos-reporte.ts pruebas unitarias de los cálculos del CU-10
  test/comparador-huellas.ts pruebas unitarias del comparador (huellas sintéticas)
herramientas/lector-laptop/  puente de PRUEBA con el sensor de huella de la laptop (servicio oculto + iniciar/detener)
```

## Notas importantes
- Solo desarrollo: cuentas `admin` / `admin123` y `recepcion` / `recepcion123`, clave de cifrado y `JWT_SECRETO` de ejemplo. Nunca subir `.env` a Git.
- Las cuentas se crean con la semilla hasta que exista CU-08 (C2).
- Código de cliente: 5 dígitos, solo números (`00001`), generado por la BD.
- Las huellas son simuladas, o del lector de prueba de la laptop (que guarda las imágenes de los toques, cifradas). Con el lector real se guardarán solo minucias cifradas.
- Commits: Conventional Commits (`feat:`, `fix:`, `docs:`).

## Pendiente de la iteración C1
1. **Integración del SDK del lector de huellas** real, en lugar del comparador simulado, y pruebas de rendimiento (< 1 s).
2. **Aplicación de escritorio Electron + React** (acceso, CU-02, CU-03, CU-04 y CU-10), que sustituirá a la interfaz web provisional y usará esta misma API.
3. **CU-08** Administrar usuarios y roles (C2): crear cuentas, suspender, desbloquear y restablecer contraseñas.
