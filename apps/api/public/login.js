// Optimus Gym · CU-01 Iniciar sesión · pantalla de acceso (sin framework).
// FB-01: valida que haya datos (FA-01), llama a POST /api/v1/auth/login y guarda la sesión en sessionStorage.
// Los mensajes salen arriba del formulario: rojo para error y ámbar para cuenta no disponible (RE-08).
const $ = (s) => document.querySelector(s);
const form = $('#form');
const btn = $('#entrar');
const params = new URLSearchParams(location.search);
let bdDisponible = true;

// Login apagado (LOGIN_ACTIVO en .env): no hay nada que pedir, se va directo al sistema
if (window.OG_SIN_LOGIN) {
  const volver = params.get('volver');
  location.replace(volver && volver.startsWith('/') && !volver.startsWith('//') && !volver.includes('login.html') ? volver : 'panel.html');
}

function mensaje(texto, tipo = 'error') {
  const m = $('#mensaje');
  m.textContent = texto;
  m.className = 'aviso ' + tipo;
  m.hidden = !texto;
}
function errorCampo(campo, texto) {
  $(`[data-error="${campo}"]`).textContent = texto || '';
  $('#' + campo).classList.toggle('con-error', !!texto);
}

// Mensajes al llegar (cierre de sesión o sesión vencida)
if (params.get('motivo') === 'cerrada') mensaje('Cerraste sesión.', 'info');

// FA-05: estado de la base de datos (GET /health no exige sesión)
async function revisarBd() {
  try {
    const r = await fetch('/health');
    bdDisponible = r.ok;
  } catch { bdDisponible = false; }
  $('#punto-bd').className = 'punto ' + (bdDisponible ? 'ok' : 'mal');
  $('#texto-bd').textContent = bdDisponible ? 'Base de datos local conectada' : 'Base de datos local sin conexión';
  btn.textContent = bdDisponible ? 'Entrar' : 'Reintentar';
  return bdDisponible;
}
revisarBd();

// FA-06: estado del lector (solo informa). Por ahora solo existe el lector de PRUEBA de la laptop
// (herramientas/lector-laptop); si no está corriendo, las huellas se simulan.
fetch('http://localhost:3101/estado')
  .then((r) => (r.ok ? r.json() : null))
  .then((j) => {
    if (!j || !j.listo) return;
    $('#punto-lector').className = 'punto ok';
    $('#texto-lector').textContent = 'Lector de prueba de la laptop conectado';
  })
  .catch(() => {});

// SF-03: mostrar u ocultar la contraseña
$('#ver').addEventListener('click', () => {
  const c = $('#contrasena');
  const ver = c.type === 'password';
  c.type = ver ? 'text' : 'password';
  $('#ver').textContent = ver ? 'Ocultar' : 'Mostrar';
  $('#ver').setAttribute('aria-pressed', String(ver));
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (btn.disabled) return; // FA-09: un solo intento a la vez
  mensaje('');
  errorCampo('usuario'); errorCampo('contrasena');

  // FA-05: con el botón en "Reintentar" primero se vuelve a revisar la conexión
  if (!bdDisponible && !(await revisarBd())) {
    mensaje('No hay conexión con la base de datos. Intenta de nuevo; si persiste, avisa al administrador.');
    return;
  }

  const usuario = $('#usuario').value.trim();
  const contrasena = $('#contrasena').value;
  // FA-01: no se consulta la base de datos si falta un dato
  if (!usuario || !contrasena) {
    if (!usuario) errorCampo('usuario', 'Obligatorio');
    if (!contrasena) errorCampo('contrasena', 'Obligatoria');
    mensaje('Ingrese su usuario y su contraseña.');
    $(usuario ? '#contrasena' : '#usuario').focus();
    return;
  }

  btn.disabled = true;
  const textoBoton = btn.textContent;
  btn.textContent = 'Entrando…';
  try {
    const r = await fetch('/api/v1/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario, contrasena }),
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok) {
      const { token, usuario: u, permisos, inicio, expira, inactividadMin } = j;
      sessionStorage.setItem('og.sesion', JSON.stringify({ token, usuario: u, permisos, inicio, expira, inactividadMin }));
      // Regresa a la página que pidió la sesión (solo rutas locales) o al panel
      const volver = params.get('volver');
      location.replace(volver && volver.startsWith('/') && !volver.startsWith('//') && !volver.includes('login.html') ? volver : 'panel.html');
      return;
    }
    $('#contrasena').value = ''; // FA-02 paso 4
    if (j.codigo === 'CUENTA_NO_DISPONIBLE') mensaje(j.mensaje, 'ambar');
    else if (j.codigo === 'CREDENCIALES_INVALIDAS')
      mensaje(j.mensaje + (j.intentosRestantes ? ` Te quedan ${j.intentosRestantes} ${j.intentosRestantes === 1 ? 'intento' : 'intentos'} antes del bloqueo.` : ''));
    else if (j.codigo === 'BD_NO_DISPONIBLE') { mensaje(j.mensaje); await revisarBd(); }
    else mensaje(j.mensaje || 'No se pudo iniciar sesión.');
    $('#contrasena').focus();
  } catch {
    mensaje('No se pudo conectar con el servidor. Revisa que la API esté encendida.');
  } finally {
    btn.disabled = false;
    if (btn.textContent === 'Entrando…') btn.textContent = bdDisponible ? 'Entrar' : textoBoton;
  }
});
