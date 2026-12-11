// Optimus Gym · CU-01 Iniciar sesión · sesión en la interfaz web provisional (sin framework).
// Se carga ANTES del script de cada página protegida (index.html, venta.html, planes.html, reportes.html, panel.html):
//  1. Sin token guardado → manda a login.html (y regresa a esta página al entrar).
//  2. Agrega "Authorization: Bearer <token>" a toda llamada a /api/ (envuelve fetch: app.js y venta.js no cambian).
//  3. Si la API responde que la sesión expiró (401) → diálogo "Tu sesión expiró" y vuelta al acceso (SF-02).
//  4. Cierra la sesión tras 30 min sin actividad en la pantalla (RE-04; el servidor también lo verifica).
//  5. Arma el menú con las opciones que permite el rol (FB-01 paso 9) y el botón Cerrar sesión (SF-01).
//  6. Si la página exige un permiso (<body data-permiso="…">) que el rol no tiene → manda al Panel (FA-08).
// Con el login apagado (config.js deja window.OG_SIN_LOGIN) solo se hacen 5 y 6, sin Cerrar sesión: se entra como administrador.
// El token se guarda en sessionStorage: se borra al cerrar la pestaña o la ventana.
(function () {
  const CLAVE = 'og.sesion';
  const leer = () => { try { return JSON.parse(sessionStorage.getItem(CLAVE) || 'null'); } catch { return null; } };
  const sinLogin = window.OG_SIN_LOGIN || null;
  if (sinLogin) sessionStorage.removeItem(CLAVE); // un token de antes ya no se usa
  const guardada = sinLogin || leer();

  function irALogin(motivo) {
    sessionStorage.removeItem(CLAVE);
    const volver = location.pathname + location.search + location.hash;
    location.replace('login.html?volver=' + encodeURIComponent(volver) + (motivo ? '&motivo=' + motivo : ''));
  }

  if (!sinLogin && !guardada?.token) { irALogin(); return; }

  // ---------------------------------------------------------------- 2 y 3: token en cada llamada
  const fetchOriginal = window.fetch.bind(window);
  let expirada = false;
  if (!sinLogin) window.fetch = async (recurso, opciones = {}) => {
    const url = typeof recurso === 'string' ? recurso : recurso.url;
    if (!url.startsWith('/api/') && !url.startsWith(location.origin + '/api/')) return fetchOriginal(recurso, opciones);
    if (expirada) return new Response(JSON.stringify({ codigo: 'SESION_EXPIRADA', mensaje: 'Tu sesión expiró' }), { status: 401 });
    const headers = new Headers(opciones.headers || {});
    headers.set('Authorization', 'Bearer ' + guardada.token);
    const r = await fetchOriginal(recurso, { ...opciones, headers });
    if (r.status === 401) {
      // Una respuesta 401 de la API siempre significa sin sesión válida: SESION_EXPIRADA, SIN_SESION o CUENTA_NO_DISPONIBLE
      const j = await r.clone().json().catch(() => ({}));
      sesionExpirada(j.mensaje);
    }
    return r;
  };

  // ---------------------------------------------------------------- SF-02: diálogo de sesión expirada
  function sesionExpirada(mensaje) {
    if (expirada) return;
    expirada = true;
    sessionStorage.removeItem(CLAVE);
    const fondo = document.createElement('div');
    fondo.className = 'og-modal-fondo';
    fondo.innerHTML = `
      <div class="og-modal" role="alertdialog" aria-modal="true" aria-labelledby="og-exp-titulo">
        <h2 id="og-exp-titulo">Tu sesión expiró</h2>
        <p>${esc(mensaje && !/expir/i.test(mensaje) ? mensaje : 'Pasó el tiempo de la sesión o hubo 30 minutos sin actividad. Ninguna operación pendiente se envió.')}</p>
        <div class="og-modal-acciones"><button type="button" class="og-boton-primario">Entrar de nuevo</button></div>
      </div>`;
    document.body.appendChild(fondo);
    const b = fondo.querySelector('button');
    b.addEventListener('click', () => irALogin());
    b.focus();
  }

  // ---------------------------------------------------------------- 4: inactividad
  const minutos = Number(guardada.inactividadMin) || 30;
  let ultimo = Date.now();
  for (const ev of ['mousedown', 'keydown', 'touchstart', 'wheel']) addEventListener(ev, () => { ultimo = Date.now(); }, { passive: true });
  if (!sinLogin) setInterval(() => {
    if (expirada) return;
    if (Date.now() - ultimo >= minutos * 60_000) {
      fetchOriginal('/api/v1/auth/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + guardada.token } }).catch(() => {});
      sesionExpirada();
    } else if (Date.now() >= new Date(guardada.expira).getTime()) {
      sesionExpirada('Se cumplió el tiempo máximo de la sesión (8 horas). Entra de nuevo.');
    }
  }, 15_000);

  // ---------------------------------------------------------------- 5 y 6: menú según el rol
  const tiene = (p) => (guardada.permisos || []).includes(p);
  const OPCIONES = [
    { texto: 'Panel', href: 'panel.html', visible: () => true },
    { texto: 'Clientes', href: 'index.html#/', visible: () => tiene('clientes.gestionar') },
    { texto: 'Membresías', href: 'planes.html', visible: () => tiene('planes.gestionar') },
    { texto: 'Venta', href: 'venta.html', visible: () => tiene('ventas.registrar') },
    { texto: 'Reportes', href: 'reportes.html', visible: () => tiene('reportes.ver') || tiene('reportes.ver_propio') },
    { texto: 'Usuarios', href: null, visible: () => tiene('usuarios.gestionar'), nota: 'Disponible en C2 (CU-08)' },
  ];

  // Iconos del menú (trazos SVG de 24×24). Los usa también panel.html
  const ICONOS = {
    Panel: '<path d="M3 11 12 4l9 7M5 10v10h14V10M10 20v-6h4v6"/>',
    Clientes: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.500 6.500 0 0 1 13 0M16 4.800a3.500 3.500 0 0 1 0 6.400M18 14.500a6.500 6.500 0 0 1 3.500 5.500"/>',
    'Membresías': '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h4"/>',
    Venta: '<rect x="2.500" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.800"/><path d="M6 12h.01M18 12h.01"/>',
    Reportes: '<path d="M4 20h16M7 20v-7M12 20V5M17 20v-10"/>',
    Usuarios: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  };
  const icono = (nombre) => `<svg class="icono" viewBox="0 0 24 24" aria-hidden="true">${ICONOS[nombre] || ''}</svg>`;

  function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function armarMenu() {
    const actual = location.pathname.split('/').pop() || 'index.html';
    const requerido = document.body.dataset.permiso;
    if (requerido && !requerido.split(' ').some(tiene)) {
      location.replace('panel.html?sinPermiso=1');
      return;
    }
    const items = OPCIONES.filter((o) => o.visible()).map((o) => {
      if (!o.href) return `<span class="nav-item deshabilitado" title="${esc(o.nota)}">${icono(o.texto)}${esc(o.texto)}</span>`;
      const activo = o.href.split('#')[0] === actual;
      return `<a class="nav-item${activo ? ' activo' : ''}" href="${o.href}"${activo ? ' aria-current="page"' : ''}>${icono(o.texto)}${esc(o.texto)}</a>`;
    }).join('');
    const u = guardada.usuario || {};
    const inicio = guardada.inicio ? new Date(guardada.inicio).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }) : '';

    // Páginas con barra lateral (venta.html y las de C1): se reemplaza su menú
    const lateral = document.querySelector('.lateral');
    if (lateral) {
      lateral.querySelector('#usuario-nombre') && (lateral.querySelector('#usuario-nombre').textContent = u.nombre || u.usuario || '');
      lateral.querySelector('#usuario-rol') && (lateral.querySelector('#usuario-rol').textContent = (u.roles || []).join(', '));
      const nav = lateral.querySelector('nav');
      if (nav) nav.innerHTML = items;
      if (!sinLogin && !lateral.querySelector('.og-pie-sesion')) {
        const pie = document.createElement('div');
        pie.className = 'og-pie-sesion';
        pie.innerHTML = `<div class="og-inicio">Sesión desde las ${esc(inicio)}</div><button type="button" class="og-cerrar">Cerrar sesión</button>`;
        lateral.appendChild(pie);
      }
    }
    // index.html (CU-02) usa una barra superior: se reemplazan sus enlaces y se agrega quién está en sesión
    const navSuperior = document.querySelector('header nav');
    if (navSuperior && !lateral) {
      navSuperior.innerHTML = OPCIONES.filter((o) => o.visible() && o.href).map((o) => `<a class="boton-enlace" href="${o.href}">${esc(o.texto)}</a>`).join('')
        + (tiene('clientes.gestionar') ? '<a class="boton-enlace" href="index.html#/nuevo">Registrar cliente</a>' : '')
        + `<span class="og-quien">${esc(u.nombre || u.usuario)} · ${esc((u.roles || []).join(', '))}</span>`
        + (sinLogin ? '' : '<button type="button" class="og-cerrar boton-enlace">Cerrar sesión</button>');
    }
    document.querySelectorAll('.og-cerrar').forEach((b) => b.addEventListener('click', cerrarSesion));
  }

  // ---------------------------------------------------------------- SF-01: cerrar sesión
  async function cerrarSesion() {
    // Si la página registró una función para saber si hay cambios sin guardar, se pregunta antes de salir
    if (typeof window.OG_hayCambios === 'function' && window.OG_hayCambios()
      && !confirm('Existen cambios sin guardar. ¿Desea cerrar sesión y perderlos?')) return;
    try { await window.fetch('/api/v1/auth/logout', { method: 'POST' }); } catch { /* sin conexión: igual se descarta */ }
    expirada = true;
    sessionStorage.removeItem(CLAVE);
    location.replace('login.html?motivo=cerrada');
  }

  // Estilos mínimos del diálogo y del pie de sesión, para que funcionen en cualquier página
  const estilos = document.createElement('style');
  estilos.textContent = `
    .og-modal-fondo{position:fixed;inset:0;background:rgba(10,16,22,.6);display:flex;align-items:center;justify-content:center;z-index:9999}
    .og-modal{background:#fff;color:#1c2733;border-radius:8px;padding:22px 24px;max-width:420px;width:calc(100% - 32px);box-shadow:0 10px 30px rgba(0,0,0,.3);font:14px/1.45 "Segoe UI",system-ui,sans-serif}
    .og-modal h2{margin:0 0 8px;font-size:18px}
    .og-modal-acciones{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}
    .og-boton-primario{background:#e8661a;color:#fff;border:0;border-radius:6px;padding:9px 16px;font:inherit;font-weight:600;cursor:pointer}
    .og-pie-sesion{position:absolute;bottom:0;left:0;right:0;padding:12px 16px;border-top:1px solid rgba(255,255,255,.08)}
    .og-inicio{font-size:12px;color:#8d98a5;margin-bottom:6px}
    .og-cerrar{background:transparent;color:#c9d1da;border:1px solid #3a4754;border-radius:6px;padding:6px 10px;font:inherit;font-size:13px;cursor:pointer;width:100%}
    .og-cerrar:hover{background:#2f3b47;color:#fff}
    header nav .og-cerrar{width:auto}
    .og-quien{color:#8fa3b8;font-size:13px;margin-left:8px}
    @media print{.og-modal-fondo{display:none}}`;
  document.head.appendChild(estilos);

  // Datos para las páginas (ej. reportes.js decide si muestra el reporte completo o "Mi corte")
  window.OG = { sesion: guardada, tiene, esc, icono };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', armarMenu);
  else armarMenu();
})();
