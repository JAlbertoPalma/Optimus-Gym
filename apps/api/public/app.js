// OptimusGym · Demo CU-02 Administrar Clientes · interfaz de una sola página (SPA).
// Sin framework ni proceso de build. Navegación por "rutas de hash":
//   #/                      → lista y búsqueda (SF-01)
//   #/nuevo                 → registrar cliente (FB-01 y flujos alternos)
//   #/cliente/00001         → ficha + ventanas para editar (SF-02), enrolar/reenrolar
//                             huella (SF-03) y dar de baja/reactivar (SF-04)
//
// REGLA DE SEGURIDAD: TODO dato que llega de la API se escapa con esc() antes de
// insertarse en el HTML, para evitar inyección (XSS) si un dato trae < > " etc.

const app = document.querySelector('#app');
const API = '/api/v1/clientes';

// Escapa texto para insertarlo con seguridad dentro del HTML.
function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Llama a la API y devuelve { ok, estado, json } sin lanzar excepción.
async function api(metodo, ruta, cuerpo) {
  const r = await fetch(ruta, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
  let json = {};
  try { json = await r.json(); } catch { /* respuesta sin cuerpo */ }
  return { ok: r.ok, estado: r.status, json };
}

// ----- Huellas: captura con el lector -----
// La comunicación con el lector está en huella.js (se carga antes que este archivo).
// Dedos con la numeración estándar ANSI/NIST (la misma de la API): 1–5 mano derecha, 6–10 mano izquierda.
const NOMBRES_DEDOS = {
  1: 'Pulgar derecho', 2: 'Índice derecho', 3: 'Medio derecho', 4: 'Anular derecho', 5: 'Meñique derecho',
  6: 'Pulgar izquierdo', 7: 'Índice izquierdo', 8: 'Medio izquierdo', 9: 'Anular izquierdo', 10: 'Meñique izquierdo',
};
const DEDOS_OBLIGATORIOS = [2, 7];
const TOQUES = 3;
// Solo desarrollo, para equipos sin sensor: index.html?huellaSimulada genera plantillas aleatorias sin lector.
const HUELLA_SIMULADA = new URLSearchParams(location.search).has('huellaSimulada');

/**
 * Captura un dedo con 3 toques. avisar(texto) muestra el avance y dibujar(toque) la última imagen.
 * Devuelve { dedo, plantillaBase64, calidad } listo para la API.
 */
async function capturarDedo(dedo, avisar, dibujar) {
  if (HUELLA_SIMULADA) {
    const bytes = new Uint8Array(64); crypto.getRandomValues(bytes);
    return { dedo, plantillaBase64: base64DeBytes(bytes), calidad: 90 };
  }
  await asegurarLector(avisar);
  const toques = [];
  try {
    for (let i = 1; i <= TOQUES; i++) {
      avisar(`${NOMBRES_DEDOS[dedo]}: apoya el dedo en el sensor de la laptop (toque ${i} de ${TOQUES})…`);
      const t = await capturarToque(NOMBRES_DEDOS[dedo],
        i === 1 ? `Apoya el dedo en el sensor · toque 1 de ${TOQUES}` : `Levántalo y vuelve a apoyarlo, un poco movido · toque ${i} de ${TOQUES}`);
      toques.push(t);
      dibujar?.(t);
    }
  } finally {
    terminarCaptura();
  }
  return { dedo, plantillaBase64: plantillaDeToques(toques), calidad: Math.min(...toques.map((t) => t.calidad)) };
}

// ----- Mensajes y errores por campo (comunes a todas las pantallas/modales) -----
function limpiarMensajes(scope) {
  scope.querySelectorAll('.error-campo').forEach((e) => (e.textContent = ''));
  const m = scope.querySelector('.mensaje');
  if (m) { m.className = 'mensaje'; m.textContent = ''; }
}
// Pinta la respuesta de la API: errores junto a su campo y un mensaje de negocio general.
function mostrarRespuesta(scope, ok, json) {
  limpiarMensajes(scope);
  const m = scope.querySelector('.mensaje');
  if (ok) { if (m) { m.className = 'mensaje mensaje-exito visible'; m.textContent = '✔ ' + (json.mensaje || 'Operación realizada'); } return; }
  const sinCampo = [];
  if (json.campos) {
    for (const [campo, msg] of Object.entries(json.campos)) {
      const el = scope.querySelector(`[data-error="${CSS.escape(campo)}"]`);
      if (el) el.textContent = msg; else sinCampo.push(msg);
    }
  }
  if (m) {
    m.className = 'mensaje mensaje-error visible';
    m.textContent = '✘ ' + (json.mensaje || 'Ocurrió un error') + (sinCampo.length ? ' (' + sinCampo.join('; ') + ')' : '');
  }
}
// ----- Formularios: * = obligatorio, (opcional) = se puede dejar vacío -----
const REQ = '<span class="req" aria-hidden="true">*</span>';
const OPC = '<span class="opc">(opcional)</span>';
/** Revisa los campos con el atributo required. Si falta alguno lo marca, lo enfoca y devuelve false. */
function completos(form, scope = form) {
  const vacios = [...form.querySelectorAll('[required]')].filter((c) => !c.value.trim());
  if (!vacios.length) return true;
  mostrarRespuesta(scope, false, { mensaje: 'Faltan datos obligatorios (los marcados con *).',
    campos: Object.fromEntries(vacios.map((c) => [c.dataset.campo || c.name, 'Obligatorio'])) });
  vacios[0].focus();
  return false;
}
// Título y botón de la parte superior de cada pantalla
function encabezado(titulo, subtitulo, accionHtml) {
  document.querySelector('#titulo').textContent = titulo;
  document.querySelector('#subtitulo').innerHTML = subtitulo;
  document.querySelector('#accion-encabezado').innerHTML = accionHtml;
}
const VOLVER = '<a class="boton-claro" href="#/">← Volver a clientes</a>';
const iniciales = (nombre) => nombre.split(/\s+/).slice(0, 2).map((p) => p[0] || '').join('').toUpperCase();

let recienRegistrado = null; // código del cliente que se acaba de registrar (para mostrarlo en grande)
let mensajePendiente = null; // mensaje de éxito a mostrar al recargar la ficha

// ----- Ventanas modales -----
function cerrarModal() { document.querySelector('.fondo-modal')?.remove(); }
function abrirModal(titulo, contenidoHtml) {
  cerrarModal();
  const fondo = document.createElement('div');
  fondo.className = 'fondo-modal';
  fondo.innerHTML = `<div class="modal" role="dialog" aria-modal="true">
      <div class="modal-encabezado"><h2>${esc(titulo)}</h2><button class="cerrar" type="button" aria-label="Cerrar">×</button></div>
      ${contenidoHtml}
      <div class="mensaje"></div>
    </div>`;
  document.body.appendChild(fondo);
  fondo.addEventListener('click', (e) => { if (e.target === fondo) cerrarModal(); });
  fondo.querySelector('.cerrar').addEventListener('click', cerrarModal);
  return fondo.querySelector('.modal');
}

// =============================== PANTALLA: LISTA (SF-01) ===============================
function pantallaLista() {
  encabezado('Clientes', 'Busca a un cliente y haz clic en él para ver su ficha.', '<a class="boton-primario" href="#/nuevo">+ Registrar cliente</a>');
  app.innerHTML = `
    <section>
      <div class="barra-filtros">
        <div><label>Buscar</label><input id="q" placeholder="Nombre, código, teléfono o correo…" autocomplete="off"></div>
        <div>
          <label>Estatus</label>
          <select id="estatus">
            <option value="">Todos</option>
            <option value="ACTIVO">Activos</option>
            <option value="INACTIVO">Inactivos</option>
          </select>
        </div>
      </div>
      <table>
        <thead><tr><th>Código</th><th>Nombre</th><th>Teléfono</th><th>Huella</th><th>Estatus</th></tr></thead>
        <tbody id="filas"></tbody>
      </table>
      <div id="vacio" class="vacio" style="display:none">Sin resultados.</div>
    </section>`;

  const q = app.querySelector('#q');
  const estatus = app.querySelector('#estatus');
  async function cargar() {
    const params = new URLSearchParams();
    if (q.value.trim()) params.set('q', q.value.trim());
    if (estatus.value) params.set('estatus', estatus.value);
    const { json } = await api('GET', API + '?' + params.toString());
    const filas = app.querySelector('#filas');
    const vacio = app.querySelector('#vacio');
    const lista = Array.isArray(json) ? json : [];
    if (!lista.length) { filas.innerHTML = ''; vacio.style.display = 'block'; return; }
    vacio.style.display = 'none';
    filas.innerHTML = lista.map((c) => {
      const nombre = `${c.nombres || ''} ${c.apellidoPaterno || ''} ${c.apellidoMaterno || ''}`.trim();
      const clase = c.estatus === 'ACTIVO' ? 'activo' : 'inactivo';
      return `<tr>
        <td>${esc(c.codigo)}</td>
        <td><span class="avatar" aria-hidden="true">${esc(iniciales(nombre))}</span>${esc(nombre)}</td>
        <td>${esc(c.telefono)}</td>
        <td>${c.huellaEnrolada ? '✔' : '—'}</td>
        <td><span class="etiqueta-estatus ${clase}">${esc(c.estatus)}</span></td>
      </tr>`;
    }).join('');
    // Al hacer clic en una fila se abre la ficha. Se usa el código del dato (no del HTML).
    filas.querySelectorAll('tr').forEach((tr, i) => tr.addEventListener('click', () => { location.hash = '#/cliente/' + encodeURIComponent(lista[i].codigo); }));
  }
  q.addEventListener('input', cargar);    // búsqueda en tiempo real
  estatus.addEventListener('change', cargar);
  cargar();
}

// =============================== PANTALLA: REGISTRAR (FB-01) ===============================
function pantallaNuevo() {
  encabezado('Registrar cliente', `Los campos con ${REQ} son obligatorios.`, VOLVER);
  app.innerHTML = `
    <form id="form-nuevo" class="alta" novalidate>
      <div class="alta-columnas">
        <div>
          <section>
            <h2 class="titulo-paso"><span class="paso">1</span>Datos personales</h2>
            <div class="campos">
              <div class="c2"><label for="n-nombres">Nombres ${REQ}</label><input id="n-nombres" name="nombres" maxlength="80" autocomplete="off" required><div class="error-campo" data-error="nombres"></div></div>
              <div class="c2"><label for="n-paterno">Apellido paterno ${REQ}</label><input id="n-paterno" name="apellidoPaterno" maxlength="60" autocomplete="off" required><div class="error-campo" data-error="apellidoPaterno"></div></div>
              <div class="c2"><label for="n-materno">Apellido materno ${OPC}</label><input id="n-materno" name="apellidoMaterno" maxlength="60" autocomplete="off"><div class="error-campo" data-error="apellidoMaterno"></div></div>
              <div class="c2"><label for="n-fecha">Fecha de nacimiento ${REQ}</label><input id="n-fecha" type="date" name="fechaNacimiento" required><div class="error-campo" data-error="fechaNacimiento"></div></div>
              <div class="c2"><label for="n-sexo">Sexo ${REQ}</label><select id="n-sexo" name="sexo" required><option value="">Selecciona…</option><option value="F">Femenino</option><option value="M">Masculino</option><option value="O">Otro</option></select><div class="error-campo" data-error="sexo"></div></div>
              <div class="c2"><label for="n-telefono">Teléfono ${REQ}</label><input id="n-telefono" name="telefono" inputmode="tel" placeholder="10 dígitos" autocomplete="off" required><div class="error-campo" data-error="telefono"></div></div>
              <div class="c4"><label for="n-correo">Correo ${OPC}</label><input id="n-correo" name="correo" type="email" maxlength="120" placeholder="nombre@ejemplo.com" autocomplete="off"><div class="error-campo" data-error="correo"></div></div>
            </div>
          </section>
          <section>
            <h2 class="titulo-paso"><span class="paso">2</span>Contacto de emergencia</h2>
            <div class="campos">
              <div class="c2"><label for="n-cenombre">Nombre ${REQ}</label><input id="n-cenombre" name="ceNombre" data-campo="contactoEmergencia.nombre" maxlength="120" autocomplete="off" required><div class="error-campo" data-error="contactoEmergencia.nombre"></div></div>
              <div class="c2"><label for="n-cetel">Teléfono ${REQ}</label><input id="n-cetel" name="ceTelefono" data-campo="contactoEmergencia.telefono" inputmode="tel" placeholder="10 dígitos" autocomplete="off" required><div class="error-campo" data-error="contactoEmergencia.telefono"></div></div>
              <div class="c2"><label for="n-ceparen">Parentesco ${OPC}</label><input id="n-ceparen" name="ceParentesco" maxlength="40" placeholder="Madre, hermano…" autocomplete="off"></div>
            </div>
          </section>
        </div>
        <section>
          <h2 class="titulo-paso"><span class="paso">3</span>Huellas</h2>
          <div id="lista-dedos" class="lista-dedos"></div>
          <div class="agregar-dedo">
            <select id="dedo-extra" aria-label="Otro dedo"></select>
            <button type="button" class="secundario" id="btn-agregar-dedo">+ Agregar dedo</button>
          </div>
          <div id="estado-lector" class="estado-lector" role="status" hidden></div>
          <div class="error-campo" data-error="huellas"></div>
          <label for="n-obs">Observaciones de acceso ${OPC}</label>
          <textarea id="n-obs" name="observacionesAcceso" maxlength="250" placeholder="Si se registra sin huella, escribe aquí el motivo"></textarea>
          <div class="error-campo" data-error="observacionesAcceso"></div>
        </section>
      </div>
      <div class="barra-guardar">
        <div class="mensaje" role="alert"></div>
        <a class="boton-enlace" href="#/">Cancelar</a>
        <button type="button" class="secundario" id="btn-sin-huella">Registrar sin huella</button>
        <button type="submit" id="btn-registrar">Registrar cliente</button>
      </div>
    </form>`;

  const form = app.querySelector('#form-nuevo');
  const estado = form.querySelector('#estado-lector');
  const avisar = (texto, tipo = 'info') => { estado.hidden = false; estado.className = 'estado-lector ' + tipo; estado.textContent = texto; };
  const dedos = [...DEDOS_OBLIGATORIOS];   // dedos en la lista, en orden
  const capturadas = new Map();            // dedo → { dedo, plantillaBase64, calidad }
  const vistas = new Map();                // dedo → último toque, para la vista previa
  let capturando = false;

  function pintarDedos() {
    form.querySelector('#lista-dedos').innerHTML = dedos.map((d) => {
      const c = capturadas.get(d), obligatorio = DEDOS_OBLIGATORIOS.includes(d);
      return `<div class="fila-dedo${c ? ' capturada' : ''}" data-dedo="${d}">
          <canvas aria-hidden="true"></canvas>
          <div class="info-dedo">
            <strong>${esc(NOMBRES_DEDOS[d])}</strong> ${obligatorio ? REQ : OPC}
            <div class="estado-dedo">${c ? `✔ Lista · calidad ${esc(c.calidad)}` : 'Pendiente'}</div>
          </div>
          <button type="button" class="${c ? 'secundario' : ''}" data-capturar ${capturando ? 'disabled' : ''}>${c ? 'Repetir' : 'Capturar'}</button>
          ${obligatorio ? '' : `<button type="button" class="secundario" data-quitar ${capturando ? 'disabled' : ''}>Quitar</button>`}
        </div>`;
    }).join('');
    for (const [d, t] of vistas) { const c = form.querySelector(`.fila-dedo[data-dedo="${d}"] canvas`); if (c) dibujarToque(c, t); }
    const libres = Object.keys(NOMBRES_DEDOS).map(Number).filter((d) => !dedos.includes(d));
    form.querySelector('#dedo-extra').innerHTML = libres.map((d) => `<option value="${d}">${esc(NOMBRES_DEDOS[d])}</option>`).join('');
    form.querySelector('.agregar-dedo').hidden = !libres.length;
    form.querySelector('#btn-agregar-dedo').disabled = capturando;
    form.querySelector('#btn-registrar').disabled = capturando;
    form.querySelector('#btn-sin-huella').disabled = capturando;
  }
  pintarDedos();

  form.querySelector('#btn-agregar-dedo').addEventListener('click', () => {
    dedos.push(Number(form.querySelector('#dedo-extra').value)); pintarDedos();
  });
  form.querySelector('#lista-dedos').addEventListener('click', async (e) => {
    const fila = e.target.closest('.fila-dedo'); if (!fila) return;
    const dedo = Number(fila.dataset.dedo);
    if (e.target.matches('[data-quitar]')) { dedos.splice(dedos.indexOf(dedo), 1); capturadas.delete(dedo); vistas.delete(dedo); pintarDedos(); return; }
    if (!e.target.matches('[data-capturar]')) return;
    capturando = true; pintarDedos();
    const lienzo = () => form.querySelector(`.fila-dedo[data-dedo="${dedo}"] canvas`);
    try {
      const h = await capturarDedo(dedo, avisar, (t) => { vistas.set(dedo, t); dibujarToque(lienzo(), t); });
      capturadas.set(dedo, h);
      avisar(`${NOMBRES_DEDOS[dedo]} capturado (calidad ${h.calidad}).`, 'exito');
    } catch (err) {
      avisar(err.message, 'error');
    } finally {
      capturando = false; pintarDedos();
    }
  });

  const datos = () => {
    const v = (n) => form.querySelector(`[name="${n}"]`).value.trim();
    return {
      nombres: v('nombres'), apellidoPaterno: v('apellidoPaterno'), apellidoMaterno: v('apellidoMaterno') || undefined,
      fechaNacimiento: v('fechaNacimiento'), sexo: v('sexo'), telefono: v('telefono'), correo: v('correo') || undefined,
      contactoEmergencia: { nombre: v('ceNombre'), telefono: v('ceTelefono'), parentesco: v('ceParentesco') || undefined },
      observacionesAcceso: v('observacionesAcceso') || undefined,
    };
  };
  async function enviar(cuerpo, boton) {
    const texto = boton.textContent;
    boton.disabled = true; boton.textContent = 'Guardando…';
    const r = await api('POST', API, cuerpo);
    boton.disabled = false; boton.textContent = texto;
    mostrarRespuesta(form, r.ok, r.json);
    if (r.ok) { recienRegistrado = r.json.codigo; location.hash = '#/cliente/' + encodeURIComponent(r.json.codigo); }
  }

  // Registrar: con los dos índices (y los dedos opcionales que se hayan capturado)
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!completos(form)) return;
    const faltan = DEDOS_OBLIGATORIOS.filter((d) => !capturadas.has(d));
    if (faltan.length) {
      mostrarRespuesta(form, false, { mensaje: `Falta capturar: ${faltan.map((d) => NOMBRES_DEDOS[d]).join(' y ')}. Si el cliente no puede registrar huella, usa "Registrar sin huella".`,
        campos: { huellas: 'Captura el índice derecho y el índice izquierdo' } });
      return;
    }
    enviar({ ...datos(), huellas: dedos.filter((d) => capturadas.has(d)).map((d) => capturadas.get(d)) }, form.querySelector('#btn-registrar'));
  });

  // Registrar sin huella (FA-08): el motivo es obligatorio
  form.querySelector('#btn-sin-huella').addEventListener('click', () => {
    if (!completos(form)) return;
    const cuerpo = datos();
    if (!cuerpo.observacionesAcceso) {
      mostrarRespuesta(form, false, { mensaje: 'Para registrar sin huella escribe el motivo en Observaciones de acceso.',
        campos: { observacionesAcceso: 'Obligatorio para registrar sin huella' } });
      return;
    }
    enviar(cuerpo, form.querySelector('#btn-sin-huella'));
  });
}

// =============================== PANTALLA: FICHA ===============================
async function pantallaFicha(codigo) {
  encabezado('Ficha del cliente', '', VOLVER);
  app.innerHTML = '<section><p class="vacio">Cargando…</p></section>';
  const { ok, estado, json } = await api('GET', API + '/' + encodeURIComponent(codigo));
  if (!ok) {
    app.innerHTML = `<section><h2>Cliente</h2><div class="mensaje mensaje-error visible">✘ ${esc(json.mensaje || ('No se pudo cargar (' + estado + ')'))}</div><div class="acciones"><a class="boton-enlace" href="#/">Volver</a></div></section>`;
    return;
  }
  const f = json;
  const activo = f.estatus === 'ACTIVO';
  const nombre = `${f.nombres || ''} ${f.apellidoPaterno || ''} ${f.apellidoMaterno || ''}`.trim();
  const fila = (etiqueta, valor) => `<div class="dato"><span>${esc(etiqueta)}</span><strong>${esc(valor || '—')}</strong></div>`;
  const huellasHtml = (f.huellas || []).length
    ? `<table><thead><tr><th>Dedo</th><th>Calidad</th><th>Enrolada</th></tr></thead><tbody>${f.huellas.map((h) => `<tr><td>${esc(NOMBRES_DEDOS[h.dedo] || h.dedo)}</td><td>${esc(h.calidad)}</td><td>${esc(String(h.fechaEnrolamiento || '').slice(0, 10))}</td></tr>`).join('')}</tbody></table>`
    : '<p class="vacio">Sin huellas activas (pendiente de enrolamiento).</p>';
  const nuevo = recienRegistrado === f.codigo;
  recienRegistrado = null;

  app.innerHTML = `
    <section class="ficha">
      ${nuevo ? `<div class="registro-exitoso" role="status">
          <div>✔ Cliente registrado correctamente</div>
          <div class="codigo-asignado">Su código de cliente es <strong>${esc(f.codigo)}</strong></div>
          <small>Dáselo al cliente: con él se le busca en recepción y se le cobra la membresía.</small>
        </div>` : ''}
      <div class="ficha-encabezado">
        <div>
          <h2 class="ficha-nombre">${esc(nombre)}</h2>
          <span class="etiqueta-estatus ${activo ? 'activo' : 'inactivo'}">${esc(f.estatus)}</span>
        </div>
        <div class="codigo-cliente"><span>Código de cliente</span><strong>${esc(f.codigo)}</strong></div>
      </div>
      <div class="ficha-columnas">
        <div>
          <h3>Datos</h3>
          <div class="datos">
            ${fila('Fecha de nacimiento', String(f.fechaNacimiento || '').slice(0, 10))}
            ${fila('Sexo', f.sexo)}
            ${fila('Teléfono', f.telefono)}
            ${fila('Correo', f.correo)}
            ${fila('Dirección', f.direccion)}
            ${fila('Observaciones de acceso', f.observacionesAcceso)}
            ${!activo ? fila('Motivo de baja', f.motivoBaja) : ''}
          </div>
        </div>
        <div>
          <h3>Contacto de emergencia</h3>
          <div class="datos">
            ${f.contactoEmergencia ? fila('Nombre', f.contactoEmergencia.nombre) + fila('Teléfono', f.contactoEmergencia.telefono) + fila('Parentesco', f.contactoEmergencia.parentesco) : '<p class="vacio">Sin contacto.</p>'}
          </div>
          <h3>Huellas activas</h3>
          ${huellasHtml}
        </div>
      </div>
      <div class="acciones">
        ${activo ? `<a class="boton-primario" href="venta.html?cliente=${encodeURIComponent(f.codigo)}">Cobrar membresía</a>` : ''}
        ${activo ? '<button id="btn-editar" class="secundario" type="button">Editar datos</button>' : ''}
        ${activo ? '<button id="btn-huella" class="secundario" type="button">Enrolar / reenrolar huella</button>' : ''}
        ${activo ? '<button id="btn-baja" class="peligro" type="button">Dar de baja</button>' : '<button id="btn-reactivar" type="button">Reactivar</button>'}
      </div>
      <div class="mensaje"></div>
    </section>`;

  if (mensajePendiente) { mostrarRespuesta(app.querySelector('section'), true, { mensaje: mensajePendiente }); mensajePendiente = null; }

  app.querySelector('#btn-editar')?.addEventListener('click', () => modalEditar(f));
  app.querySelector('#btn-huella')?.addEventListener('click', () => modalHuella(f.codigo));
  app.querySelector('#btn-baja')?.addEventListener('click', () => modalBaja(f.codigo));
  app.querySelector('#btn-reactivar')?.addEventListener('click', async () => {
    const r = await api('POST', API + '/' + encodeURIComponent(f.codigo) + '/reactivar', {});
    if (r.ok) { mensajePendiente = r.json.mensaje; pantallaFicha(codigo); }
    else mostrarRespuesta(app.querySelector('section'), false, r.json);
  });
}

// ----- Modal: editar datos (SF-02) -----
function modalEditar(f) {
  const ce = f.contactoEmergencia || {};
  const modal = abrirModal('Editar datos · ' + f.codigo, `
    <form id="form-editar" novalidate>
      <div class="fila-dos-campos">
        <div><label>Nombres ${REQ}</label><input name="nombres" required value="${esc(f.nombres)}"><div class="error-campo" data-error="nombres"></div></div>
        <div><label>Apellido paterno ${REQ}</label><input name="apellidoPaterno" required value="${esc(f.apellidoPaterno)}"><div class="error-campo" data-error="apellidoPaterno"></div></div>
      </div>
      <div class="fila-dos-campos">
        <div><label>Apellido materno ${OPC}</label><input name="apellidoMaterno" value="${esc(f.apellidoMaterno)}"><div class="error-campo" data-error="apellidoMaterno"></div></div>
        <div><label>Fecha de nacimiento ${REQ}</label><input type="date" name="fechaNacimiento" required value="${esc(String(f.fechaNacimiento || '').slice(0, 10))}"><div class="error-campo" data-error="fechaNacimiento"></div></div>
      </div>
      <div class="fila-dos-campos">
        <div><label>Teléfono ${REQ}</label><input name="telefono" required value="${esc(f.telefono)}"><div class="error-campo" data-error="telefono"></div></div>
        <div><label>Correo ${OPC}</label><input name="correo" value="${esc(f.correo)}"><div class="error-campo" data-error="correo"></div></div>
      </div>
      <label>Dirección ${OPC}</label><input name="direccion" value="${esc(f.direccion)}"><div class="error-campo" data-error="direccion"></div>
      <label>Observaciones de acceso ${OPC}</label><textarea name="observacionesAcceso">${esc(f.observacionesAcceso)}</textarea><div class="error-campo" data-error="observacionesAcceso"></div>
      <h3>Contacto de emergencia</h3>
      <div class="fila-dos-campos">
        <div><label>Nombre ${REQ}</label><input name="ceNombre" data-campo="contactoEmergencia.nombre" required value="${esc(ce.nombre)}"><div class="error-campo" data-error="contactoEmergencia.nombre"></div></div>
        <div><label>Teléfono ${REQ}</label><input name="ceTelefono" data-campo="contactoEmergencia.telefono" required value="${esc(ce.telefono)}"><div class="error-campo" data-error="contactoEmergencia.telefono"></div></div>
      </div>
      <label>Parentesco ${OPC}</label><input name="ceParentesco" value="${esc(ce.parentesco)}">
      <div class="acciones"><button type="submit">Guardar cambios</button><button type="button" class="secundario" data-cerrar>Cancelar</button></div>
    </form>`);
  modal.querySelector('[data-cerrar]').addEventListener('click', cerrarModal);
  modal.querySelector('#form-editar').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    if (!completos(form, modal)) return;
    const boton = form.querySelector('button[type="submit"]');
    const v = (n) => form.querySelector(`[name="${n}"]`).value;
    const cuerpo = {
      nombres: v('nombres').trim(), apellidoPaterno: v('apellidoPaterno').trim(), apellidoMaterno: v('apellidoMaterno').trim(),
      fechaNacimiento: v('fechaNacimiento'), telefono: v('telefono').trim(), correo: v('correo').trim(),
      direccion: v('direccion').trim(), observacionesAcceso: v('observacionesAcceso').trim(),
      contactoEmergencia: { nombre: v('ceNombre').trim(), telefono: v('ceTelefono').trim(), parentesco: v('ceParentesco').trim() },
    };
    boton.disabled = true;
    const r = await api('PATCH', API + '/' + encodeURIComponent(f.codigo), cuerpo);
    boton.disabled = false;
    if (r.ok) { cerrarModal(); mensajePendiente = r.json.mensaje; pantallaFicha(f.codigo); }
    else mostrarRespuesta(modal, false, r.json);
  });
}

// ----- Modal: enrolar / reenrolar huella (SF-03, FA-04) -----
function modalHuella(codigo) {
  const modal = abrirModal('Enrolar / reenrolar huella · ' + codigo, `
    <form id="form-huella" novalidate>
      <label>Dedo</label>
      <select name="dedo">${Object.entries(NOMBRES_DEDOS).map(([d, n]) => `<option value="${d}"${Number(d) === DEDOS_OBLIGATORIOS[0] ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>
      <div class="fila-dedo"><canvas aria-hidden="true"></canvas><div class="info-dedo"><div class="estado-dedo" data-estado>Apoya el dedo en el sensor cuando se te indique.</div></div></div>
      <small>Si el dedo ya tiene huella, se reemplaza (reenrolamiento).</small>
      <div class="acciones"><button type="submit">Capturar y guardar</button><button type="button" class="secundario" data-cerrar>Cancelar</button></div>
      <div class="mensaje"></div>
    </form>`);
  modal.querySelector('[data-cerrar]').addEventListener('click', cerrarModal);
  modal.querySelector('#form-huella').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const boton = form.querySelector('button[type="submit"]');
    const dedo = Number(form.querySelector('[name="dedo"]').value);
    const estado = form.querySelector('[data-estado]');
    limpiarMensajes(form);
    boton.disabled = true;
    let huella;
    try { huella = await capturarDedo(dedo, (t) => { estado.textContent = t; }, (t) => dibujarToque(form.querySelector('canvas'), t)); }
    catch (err) { boton.disabled = false; estado.textContent = ''; mostrarRespuesta(form, false, { mensaje: err.message }); return; }
    estado.textContent = 'Guardando…';
    const r = await api('POST', API + '/' + encodeURIComponent(codigo) + '/huella', huella);
    boton.disabled = false; estado.textContent = '';
    if (r.ok) { cerrarModal(); mensajePendiente = r.json.mensaje; pantallaFicha(codigo); }
    else mostrarRespuesta(form, false, r.json);
  });
}

// ----- Modal: dar de baja (SF-04) -----
function modalBaja(codigo) {
  const modal = abrirModal('Dar de baja · ' + codigo, `
    <form id="form-baja" novalidate>
      <label>Motivo de baja ${REQ}</label>
      <textarea name="motivo"></textarea><div class="error-campo" data-error="motivo"></div>
      <div class="acciones"><button type="submit" class="peligro">Confirmar baja</button><button type="button" class="secundario" data-cerrar>Cancelar</button></div>
    </form>`);
  modal.querySelector('[data-cerrar]').addEventListener('click', cerrarModal);
  modal.querySelector('#form-baja').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const boton = form.querySelector('button[type="submit"]');
    boton.disabled = true;
    const r = await api('POST', API + '/' + encodeURIComponent(codigo) + '/baja', { motivo: form.querySelector('[name="motivo"]').value.trim() });
    boton.disabled = false;
    if (r.ok) { cerrarModal(); mensajePendiente = r.json.mensaje; pantallaFicha(codigo); }
    else mostrarRespuesta(modal, false, r.json);
  });
}

// =============================== RUTEADOR ===============================
function router() {
  cerrarModal();
  const hash = location.hash || '#/';
  if (hash.startsWith('#/nuevo')) return pantallaNuevo();
  if (hash.startsWith('#/cliente/')) return pantallaFicha(decodeURIComponent(hash.slice('#/cliente/'.length)));
  return pantallaLista();
}
window.addEventListener('hashchange', router);
window.addEventListener('DOMContentLoaded', router);
