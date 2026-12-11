// Optimus Gym · CU-04 Registrar venta de membresía · interfaz (sin framework ni build).
// El navegador NO calcula lo que se cobra: precio, total y vigencia los calcula
// la API (POST /ventas/cotizar) y se vuelven a validar al registrar (POST /ventas).
// Aquí solo se calcula el CAMBIO para mostrarlo al instante mientras se teclea el importe;
// el cambio que se guarda y se imprime es el que calcula el servidor.
//
// REGLA DE SEGURIDAD (igual que app.js): todo dato de la API se escapa con esc() antes de ir al HTML.
// Ruta opcional: venta.html?cliente=00001 abre la venta con ese cliente ya seleccionado.

const API = '/api/v1';
const $ = (sel) => document.querySelector(sel);

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Llama a la API y devuelve { ok, estado, json } sin lanzar excepción (estado 0 = sin conexión).
async function api(metodo, ruta, cuerpo) {
  try {
    const r = await fetch(API + ruta, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    let json = {};
    try { json = await r.json(); } catch { /* sin cuerpo */ }
    return { ok: r.ok, estado: r.status, json };
  } catch {
    return { ok: false, estado: 0, json: { codigo: 'SIN_CONEXION', mensaje: 'No se pudo conectar con el servidor' } };
  }
}

const formatoMoneda = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', minimumFractionDigits: 2 });
const dinero = (n) => formatoMoneda.format(Number(n) || 0);
const centavos = (n) => Math.round(Number(n) * 100);
function fecha(f) { // 'AAAA-MM-DD' → '30 de noviembre de 2026' (en UTC para no recorrer el día)
  if (!f) return '—';
  const [a, m, d] = f.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d)).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}
function fechaCorta(f, hoy) { // igual que fecha() pero sin el año si es el año en curso: '23 de octubre'
  if (!f) return '—';
  return hoy && f.slice(0, 4) === hoy.slice(0, 4) ? fecha(f).replace(/ de \d{4}$/, '') : fecha(f);
}
const NOMBRE_METODO = { EFECTIVO: 'Efectivo', TARJETA: 'Tarjeta', TRANSFERENCIA: 'Transferencia' };

// ------------------------------------------------------------------ estado de la operación
const estado = {
  planes: [], metodos: [],
  cliente: null,        // respuesta de GET /ventas/clientes/:codigo
  idTipo: null,
  cotizacion: null,     // respuesta de POST /ventas/cotizar
  metodo: 'EFECTIVO',
  clave: crypto.randomUUID(), // una por operación: si se reintenta, el servidor no duplica la venta
  procesando: false,
  turnoHuella: 0,       // descarta la búsqueda por huella si entretanto se eligió a otro cliente
  turnoCotizacion: 0,   // descarta respuestas viejas si el usuario cambia rápido de plan
};

// ------------------------------------------------------------------ mensajes
function aviso(el, tipo, texto) {
  if (!texto) { el.hidden = true; el.textContent = ''; return; }
  el.className = 'aviso aviso-' + tipo;
  el.textContent = texto;
  el.hidden = false;
}
function limpiarErroresCampo() { document.querySelectorAll('.error-campo').forEach((e) => (e.textContent = '')); }
function erroresCampo(campos) {
  const sinLugar = [];
  for (const [campo, msg] of Object.entries(campos || {})) {
    const el = document.querySelector(`[data-error="${CSS.escape(campo)}"]`);
    if (el) el.textContent = msg; else sinLugar.push(msg);
  }
  return sinLugar;
}
function mostrarError(json) {
  limpiarErroresCampo();
  const extra = erroresCampo(json.campos);
  aviso($('#mensaje-cobro'), 'error', '✘ ' + (json.mensaje || 'Ocurrió un error') + (extra.length ? ' (' + extra.join('; ') + ')' : ''));
}

// ------------------------------------------------------------------ cliente
// Los campos Nombre, Celular y Código sirven para buscar (reutiliza GET /clientes?q= del CU-02).
// Al elegir un cliente se llenan con sus datos; si recepción vuelve a escribir en alguno, se deselecciona.
const CAMPOS_CLIENTE = ['#c-nombre', '#c-telefono', '#c-codigo'];
let temporizadorBusqueda;
let resultados = [];
let ultimaBusqueda = '';

async function buscarClientes(campo) {
  const q = campo.value.trim();
  const lista = $('#resultados-cliente');
  aviso($('#aviso-cliente'), 'info', '');
  ultimaBusqueda = q;
  if (q.length < 2) { lista.hidden = true; return; }
  const r = await api('GET', '/clientes?q=' + encodeURIComponent(q));
  if (q !== ultimaBusqueda) return; // llegó tarde: el usuario ya escribió otra cosa
  if (!r.ok) { lista.hidden = true; aviso($('#aviso-cliente'), 'error', r.json.mensaje || 'No se pudo buscar'); return; }
  resultados = (Array.isArray(r.json) ? r.json : []).slice(0, 15);
  if (!resultados.length) { lista.hidden = true; aviso($('#aviso-cliente'), 'error', 'No existe ningún cliente que coincida con "' + q + '".'); return; }
  // Cada fila muestra código y celular: así no se confunden dos clientes con el mismo nombre
  lista.innerHTML = resultados.map((c, i) => {
    const nombre = `${c.nombres || ''} ${c.apellidoPaterno || ''} ${c.apellidoMaterno || ''}`.trim();
    return `<li><button type="button" data-i="${i}"><span>${esc(nombre)} · ${esc(c.telefono)}${c.estatus === 'INACTIVO' ? ' (INACTIVO)' : ''}</span><span class="codigo">${esc(c.codigo)}</span></button></li>`;
  }).join('');
  lista.hidden = false;
  lista.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => seleccionarCliente(resultados[Number(b.dataset.i)].codigo)));
  // Código exacto → se selecciona solo
  const exacto = resultados.find((c) => c.codigo.toUpperCase() === q.toUpperCase());
  if (exacto) seleccionarCliente(exacto.codigo);
}

async function seleccionarCliente(codigo) {
  estado.turnoHuella++;
  $('#resultados-cliente').hidden = true;
  const r = await api('GET', '/ventas/clientes/' + encodeURIComponent(codigo));
  if (!r.ok) { aviso($('#aviso-cliente'), 'error', r.json.mensaje || 'No se pudo cargar el cliente'); return; }
  estado.cliente = r.json;
  aviso($('#mensaje-cobro'), 'error', '');
  pintarCliente();
  cotizar();
}

function deseleccionarCliente() {
  estado.turnoHuella++;
  if (!estado.cliente) return;
  estado.cliente = null;
  pintarCliente(false);
  cotizar();
}

// Buscar por huella: toma un toque y pregunta a la API de quién es. El sensor solo ve una parte del dedo, así que si no
// lo reconoce pide otro toque (hasta 3) y busca con todos. El servidor compara; aquí nunca llegan las huellas guardadas.
const ICONO_HUELLA = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 11v3a9 9 0 0 1-1.2 4.5M8 20a12 12 0 0 0 1-5v-4a3 3 0 0 1 6 0v3a15 15 0 0 1-1 6M5 16a9 9 0 0 0 .5-3v-2a6.5 6.5 0 0 1 11.5-4.1M18.500 10.500v3a20 20 0 0 1-.6 4.500M4 8a9 9 0 0 1 14-3.500"/></svg>';
function pintarBotonHuella(buscando) {
  const b = $('#btn-huella');
  b.disabled = buscando;
  b.innerHTML = ICONO_HUELLA + (buscando ? 'Esperando la huella…' : 'Buscar por huella');
}
async function buscarPorHuella() {
  const TOQUES_MAX = 3;
  $('#resultados-cliente').hidden = true;
  deseleccionarCliente();
  pintarCliente();
  const turno = ++estado.turnoHuella;
  const vigente = () => turno === estado.turnoHuella; // false si se eligió otro cliente o se canceló
  const avisar = (texto, tipo = 'info') => { if (vigente()) aviso($('#aviso-cliente'), tipo, texto); };
  pintarBotonHuella(true);
  try {
    await asegurarLector(avisar);
    const toques = [];
    while (vigente() && toques.length < TOQUES_MAX) {
      const n = toques.length + 1;
      avisar(n === 1 ? 'Pide al cliente que apoye el dedo en el lector…' : `No se reconoció. Levanta el dedo y vuelve a apoyarlo, un poco movido (intento ${n} de ${TOQUES_MAX})…`);
      toques.push(await capturarToque('Buscar cliente', n === 1 ? 'Apoya el dedo en el sensor' : `Levántalo y vuelve a apoyarlo · intento ${n} de ${TOQUES_MAX}`));
      avisar('Buscando…');
      const r = await api('POST', '/clientes/identificar', { plantillaBase64: plantillaDeToques(toques) });
      if (!vigente()) return;
      if (r.ok) {
        await seleccionarCliente(r.json.codigo);
        if (estado.cliente?.codigo === r.json.codigo) aviso($('#aviso-cliente'), 'exito', `✔ Huella reconocida: ${estado.cliente.nombre}. Confirma que sea la persona.`);
        return;
      }
      if (r.json.codigo !== 'HUELLA_NO_ENCONTRADA') throw new Error(r.json.mensaje || 'No se pudo buscar por huella');
    }
    avisar('No se encontró ningún cliente con esa huella. Búscalo por nombre, celular o código.', 'error');
  } catch (e) {
    avisar(e.message, 'error');
  } finally {
    terminarCaptura();
    pintarBotonHuella(false);
  }
}

/** @param llenarCampos false cuando recepción está escribiendo (no se le borra lo que teclea). */
function pintarCliente(llenarCampos = true) {
  const c = estado.cliente;
  const insignia = $('#estado-acceso');
  const foto = $('#foto-cliente');
  const extra = $('#cliente-extra');
  if (!c) {
    if (llenarCampos) CAMPOS_CLIENTE.forEach((s) => ($(s).value = ''));
    foto.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>';
    extra.innerHTML = '';
    insignia.className = 'insignia insignia-neutra'; insignia.textContent = 'Selecciona un cliente';
    return;
  }
  $('#c-nombre').value = c.nombre;
  $('#c-telefono').value = c.telefono;
  $('#c-codigo').value = c.codigo;
  const iniciales = c.nombre.split(/\s+/).slice(0, 2).map((p) => p[0] || '').join('').toUpperCase();
  const fotoSegura = c.foto && /^(\/|https?:\/\/)/.test(c.foto);
  foto.innerHTML = fotoSegura ? `<img src="${esc(c.foto)}" alt="Fotografía de ${esc(c.nombre)}">` : esc(iniciales);
  const membresia = c.membresiaVigente
    ? `Membresía actual: <strong>${esc(c.membresiaVigente.plan)}</strong> hasta ${esc(fecha(c.membresiaVigente.fechaFin))}`
    : c.ultimoFin ? `Membresía vencida el ${esc(fecha(c.ultimoFin))}` : 'Sin membresías anteriores';
  extra.innerHTML = `
    <p class="nota">${membresia}</p>
    ${c.conducta === 'EN_OBSERVACION' ? '<p class="aviso aviso-info">Cliente en observación. Revisa sus observaciones de acceso antes de cobrar.</p>' : ''}
    ${c.motivoBloqueo ? `<p class="aviso aviso-error">${esc(c.motivoBloqueo)}</p>` : ''}`;
  insignia.className = 'insignia ' + (c.acceso.permitido ? 'insignia-ok' : 'insignia-alerta');
  insignia.textContent = c.acceso.motivo;
}

// ------------------------------------------------------------------ planes
function pintarPlanes() {
  const cont = $('#planes');
  if (!estado.planes.length) {
    cont.innerHTML = '<p class="aviso aviso-error">No hay planes de membresía configurados. Pide al administrador que los registre para poder vender.</p>';
    return;
  }
  cont.innerHTML = estado.planes.map((p) => {
    const sel = p.idTipo === estado.idTipo;
    return `
    <div class="plan ${sel ? 'seleccionado' : ''}">
      <span class="plan-nombre">${esc(p.nombre)}</span>
      <div class="plan-cuerpo">
        <span class="plan-duracion">${esc(p.duracionDias)} ${p.duracionDias === 1 ? 'día' : 'días'}</span>
        <span class="plan-precio">${esc(dinero(p.precio))}</span>
        <span class="plan-detalle">${esc(p.detalles || '')}</span>
        <button type="button" data-tipo="${esc(p.idTipo)}" aria-pressed="${sel}">${sel ? 'Seleccionado' : 'Seleccionar'}</button>
      </div>
    </div>`;
  }).join('');
  cont.querySelectorAll('button[data-tipo]').forEach((b) => b.addEventListener('click', () => {
    estado.idTipo = Number(b.dataset.tipo);
    pintarPlanes();
    cotizar();
  }));
}

// ------------------------------------------------------------------ cotización (servidor)
async function cotizar() {
  const turno = ++estado.turnoCotizacion;
  if (!estado.idTipo) { estado.cotizacion = null; pintarCotizacion(); return; }
  const r = await api('POST', '/ventas/cotizar', { codigoCliente: estado.cliente?.codigo, idTipo: estado.idTipo });
  if (turno !== estado.turnoCotizacion) return; // respuesta vieja
  if (!r.ok) {
    estado.cotizacion = null;
    if (r.json.codigo === 'PLAN_NO_DISPONIBLE') { estado.idTipo = null; await cargarCatalogo(); }
    pintarCotizacion();
    mostrarError(r.json);
    return;
  }
  estado.cotizacion = r.json;
  pintarCotizacion();
}

function pintarCotizacion() {
  const q = estado.cotizacion;

  // Resumen
  const res = $('#resumen');
  if (!q) res.innerHTML = '<p class="nota">Selecciona un plan.</p>';
  else res.innerHTML = `
    <div class="tabla">
      <div class="fila-importe"><span>${esc(q.plan.nombre)}</span><span>${esc(dinero(q.precioOriginal))}</span></div>
      <div class="fila-importe total"><span>Total</span><span>${esc(dinero(q.total))}</span></div>
    </div>`;

  // Vigencia
  const v = q?.vigencia;
  const hoy = estado.cliente?.hoy;
  $('#nueva-vigencia').textContent = v ? fechaCorta(v.fin, hoy) : '—';
  const anterior = estado.cliente?.membresiaVigente;
  const detalle = !q ? 'El acceso se libera en el torniquete al confirmar el cobro.'
    : !v ? 'Selecciona un cliente para calcular la vigencia.'
    : q.bloqueo ? 'Este plan no se puede vender al cliente mientras tenga su membresía actual.'
    : (v.tipo === 'REEMPLAZO' && anterior
        ? `Reemplaza su membresía ${anterior.plan} (vencía el ${fecha(anterior.fechaFin)}); los días restantes no se suman. `
        : v.tipo === 'REACTIVACION' ? 'Su membresía anterior venció. '
        : '') + `Del ${fecha(v.inicio)} al ${fecha(v.fin)}. El acceso se libera en el torniquete al confirmar el cobro.`;
  $('#vigencia-detalle').textContent = detalle;

  // Reemplazo de una membresía vigente: el servidor decide (bloqueo / advertencia); aquí solo se muestra con fechas legibles
  const caja = $('#caja-vigencia');
  caja.classList.toggle('bloqueada', !!q?.bloqueo);
  caja.classList.toggle('advertencia', !q?.bloqueo && !!q?.advertencia);
  const finActual = anterior ? fecha(anterior.fechaFin) : '';
  const faltan = anterior && hoy ? Math.round((Date.parse(anterior.fechaFin) - Date.parse(hoy)) / 86400000) : null;
  const textoBloqueo = !q?.bloqueo || !anterior ? '✘ ' + (q?.bloqueo?.mensaje || '')
    : q.bloqueo.codigo === 'MEMBRESIA_VIGENTE'
      ? `✘ No se puede vender: su membresía ${anterior.plan} vence el ${finActual} (faltan ${faltan} días). Solo se puede reemplazar cuando falten menos de 7 días.`
      : `✘ No se puede vender: el plan ${q.plan.nombre} vencería el ${fecha(v.fin)}, el mismo día o antes que su membresía ${anterior.plan} (vence el ${finActual}). Elige un plan que dure más.`;
  if (q?.bloqueo) aviso($('#aviso-reemplazo'), 'error', textoBloqueo);
  else if (q?.advertencia) aviso($('#aviso-reemplazo'), 'info', anterior
    ? `⚠ El cliente tiene ${anterior.plan} vigente hasta el ${finActual}. Al cobrar se sobrescribirá su fecha de vencimiento por el ${fecha(v.fin)}.`
    : '⚠ ' + q.advertencia);
  else aviso($('#aviso-reemplazo'), 'info', '');

  actualizarCambio();
}

// ------------------------------------------------------------------ forma de pago
function pintarMetodos() {
  const sel = $('#metodo');
  sel.innerHTML = estado.metodos.map((m) => `<option value="${esc(m)}" ${m === estado.metodo ? 'selected' : ''}>${esc(NOMBRE_METODO[m] || m)}</option>`).join('');
  const efectivo = estado.metodo === 'EFECTIVO';
  $('#campo-recibe').hidden = !efectivo;
  $('#nota-pago-externo').hidden = efectivo;
}

// Muestra "· cambio $50.00" dentro del campo Recibe mientras se teclea
function actualizarCambio() {
  const el = $('#cambio');
  const err = document.querySelector('[data-error="importeRecibido"]');
  const texto = $('#recibe').value.trim();
  err.textContent = '';
  el.className = 'sufijo';
  el.textContent = '';
  if (!estado.cotizacion || texto === '') return;
  const recibido = Number(texto);
  if (!Number.isFinite(recibido) || recibido < 0) { err.textContent = 'Captura un importe válido (no negativo)'; return; }
  const cambio = centavos(recibido) - centavos(estado.cotizacion.total);
  if (cambio < 0) { err.textContent = `Importe insuficiente: faltan ${dinero(-cambio / 100)}`; return; }
  el.textContent = '· cambio ' + dinero(cambio / 100);
  el.classList.add('ok');
}

// ------------------------------------------------------------------ cobrar
// Validación de captura en pantalla (mensajes inmediatos). El servidor repite TODAS estas reglas.
function validarAntesDeCobrar() {
  const q = estado.cotizacion;
  if (!estado.cliente) return 'Selecciona un cliente';
  if (!estado.cliente.puedeComprar) return estado.cliente.motivoBloqueo;
  if (!estado.idTipo) return 'Selecciona un plan';
  if (!q) return 'No se pudo calcular el total; vuelve a seleccionar el plan';
  if (q.bloqueo) return q.bloqueo.codigo === 'MEMBRESIA_VIGENTE'
    ? 'Al cliente aún le quedan 7 días o más de su membresía actual; no se puede reemplazar todavía'
    : 'El plan elegido no vence después que la membresía actual del cliente; elige otro plan';
  if (!estado.metodos.includes(estado.metodo)) return 'Selecciona una forma de pago válida';
  if (estado.metodo === 'EFECTIVO') {
    const t = $('#recibe').value.trim();
    const n = Number(t);
    if (t === '' || !Number.isFinite(n) || n < 0) return 'Captura el importe que entrega el cliente';
    if (centavos(n) < centavos(q.total)) return 'El importe recibido es menor al total';
  }
  return null;
}

function bloquearCobro(si) {
  estado.procesando = si;
  const b = $('#btn-cobrar');
  b.disabled = si || !estado.planes.length;
  b.textContent = si ? 'Procesando…' : 'Cobrar e imprimir recibo';
  $('#btn-cancelar').disabled = si;
}

async function cobrar() {
  if (estado.procesando) return; // doble clic
  limpiarErroresCampo();
  const error = validarAntesDeCobrar();
  if (error) { aviso($('#mensaje-cobro'), 'error', '✘ ' + error); return; }
  aviso($('#mensaje-cobro'), 'error', '');
  const q = estado.cotizacion;
  const efectivo = estado.metodo === 'EFECTIVO';
  bloquearCobro(true);
  const r = await api('POST', '/ventas', {
    claveIdempotencia: estado.clave,
    codigoCliente: estado.cliente.codigo,
    idTipo: estado.idTipo,
    metodoPago: estado.metodo,
    importeRecibido: efectivo ? Number($('#recibe').value) : undefined,
    totalEsperado: q.total,
  });
  bloquearCobro(false);
  if (r.ok) {
    aviso($('#mensaje-cobro'), r.json.duplicada ? 'info' : 'exito',
      '✔ ' + r.json.mensaje + '. Acceso actualizado en el sistema (torniquete pendiente de integración).');
    if (r.json.recibo) mostrarRecibo(r.json.recibo, true);
    else mostrarReimprimir(r.json.folio);
    return;
  }
  // Errores: la clave NO cambia, así reintentar nunca duplica la venta
  if (r.estado === 0) { aviso($('#mensaje-cobro'), 'error', '✘ No se pudo contactar al servidor. Puedes reintentar: la venta no se duplicará.'); return; }
  mostrarError(r.json);
  if (r.json.codigo === 'PRECIO_CAMBIO') { await cargarCatalogo(); cotizar(); }
  if (r.json.codigo === 'PLAN_VENCE_ANTES' || r.json.codigo === 'MEMBRESIA_VIGENTE') { await seleccionarClienteDeNuevo(); cotizar(); } // otra venta cambió su membresía
  if (r.json.codigo === 'NO_ENCONTRADO' || /^CLIENTE_/.test(r.json.codigo || '')) seleccionarClienteDeNuevo();
}

async function seleccionarClienteDeNuevo() {
  if (!estado.cliente) return;
  const r = await api('GET', '/ventas/clientes/' + encodeURIComponent(estado.cliente.codigo));
  estado.cliente = r.ok ? r.json : null;
  pintarCliente();
}

function mostrarReimprimir(folio) {
  const m = $('#mensaje-cobro');
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'boton-enlace'; b.textContent = 'Reimprimir recibo ' + folio;
  b.addEventListener('click', async () => {
    const r = await api('GET', '/ventas/' + encodeURIComponent(folio));
    if (r.ok) mostrarRecibo(r.json, true); else aviso(m, 'error', '✘ ' + (r.json.mensaje || 'No se pudo generar el recibo'));
  });
  m.append(' ', b);
}

// ------------------------------------------------------------------ recibo
function mostrarRecibo(rc, imprimir) {
  const fila = (a, b, clase = '') => `<div class="r-fila ${clase}"><span>${esc(a)}</span><span>${esc(b)}</span></div>`;
  const [f, h] = String(rc.fechaHora || '').split(' ');
  const zona = $('#zona-recibo');
  zona.innerHTML = `
    <div class="recibo-ventana" role="dialog" aria-modal="true" aria-label="Recibo de pago">
      <div class="recibo">
        <h3>${esc(rc.gimnasio || 'Optimus Gym').toUpperCase()}</h3>
        <div class="centro">Recibo de pago</div>
        <hr>
        ${fila('Folio', rc.folio)}
        ${fila('Fecha', `${fecha(f)} ${h ? h.slice(0, 5) : ''}`)}
        <hr>
        ${fila('Cliente', rc.clienteNombre)}
        ${fila('Código', rc.clienteCodigo)}
        <hr>
        ${fila('Plan', rc.plan)}
        ${fila('Duración', `${rc.duracionDias} ${rc.duracionDias === 1 ? 'día' : 'días'}`)}
        ${fila('Inicio de vigencia', fecha(rc.fechaInicio))}
        ${fila('Vencimiento', fecha(rc.fechaFin))}
        <hr>
        ${fila('TOTAL PAGADO', dinero(rc.total), 'r-total')}
        ${fila('Método de pago', NOMBRE_METODO[rc.metodoPago] || rc.metodoPago)}
        ${rc.importeRecibido !== null ? fila('Recibido', dinero(rc.importeRecibido)) : ''}
        ${rc.cambio !== null ? fila('Cambio', dinero(rc.cambio)) : ''}
        ${rc.estatus === 'CANCELADO' ? '<div class="centro"><strong>*** VENTA CANCELADA ***</strong></div>' : ''}
        <hr>
        ${fila('Atendió', `${rc.empleadoNombre} (${rc.empleadoUsuario})`)}
        <div class="centro">¡Gracias por entrenar con nosotros!</div>
      </div>
      <div class="recibo-acciones">
        <button type="button" class="boton-secundario" id="btn-imprimir">Imprimir</button>
        <button type="button" class="boton-cobrar" id="btn-finalizar">Finalizar</button>
      </div>
    </div>`;
  zona.hidden = false;
  document.body.classList.add('con-recibo'); // al imprimir solo sale el recibo (venta.css)
  const imprimirRecibo = () => {
    try { window.print(); } catch { aviso($('#mensaje-cobro'), 'error', '✘ No se pudo abrir la impresión; usa el botón Imprimir del recibo.'); }
  };
  $('#btn-imprimir').addEventListener('click', imprimirRecibo);
  $('#btn-finalizar').addEventListener('click', () => { zona.hidden = true; zona.innerHTML = ''; document.body.classList.remove('con-recibo'); reiniciar(); aviso($('#mensaje-cobro'), 'exito', ''); });
  $('#btn-finalizar').focus();
  if (imprimir) setTimeout(imprimirRecibo, 50); // deja que el navegador pinte el recibo antes de imprimir
}

// ------------------------------------------------------------------ cancelar / reiniciar
// Limpia TODO lo temporal de la operación (no se guardó nada) y genera una clave nueva.
function reiniciar() {
  estado.turnoHuella++;
  estado.cliente = null; estado.idTipo = null; estado.cotizacion = null;
  estado.metodo = 'EFECTIVO';
  estado.clave = crypto.randomUUID();
  $('#resultados-cliente').hidden = true;
  aviso($('#aviso-cliente'), 'info', '');
  limpiarErroresCampo();
  pintarCliente(); pintarPlanes(); pintarMetodos(); pintarCotizacion();
  $('#c-nombre').focus();
}

function cancelar() {
  if (estado.procesando) return;
  const habiaDatos = estado.cliente || estado.idTipo;
  if (!habiaDatos) { location.href = '/#/'; return; } // nada que cancelar → regresa a Clientes
  reiniciar();
  aviso($('#mensaje-cobro'), 'info', 'Operación cancelada. No se registró ninguna venta.');
}

// ------------------------------------------------------------------ inicio
async function cargarCatalogo() {
  const r = await api('GET', '/ventas/catalogo');
  if (!r.ok) {
    aviso($('#aviso-general'), 'error', '✘ ' + (r.json.mensaje || 'No se pudo cargar el catálogo de planes'));
    $('#planes').innerHTML = '<p class="nota">No disponible.</p>';
    return false;
  }
  aviso($('#aviso-general'), 'error', '');
  estado.planes = r.json.planes;
  estado.metodos = r.json.metodosPago;
  if (!estado.metodos.includes(estado.metodo)) estado.metodo = estado.metodos[0];
  $('#usuario-nombre').textContent = r.json.atiende?.nombre || '—';
  $('#usuario-rol').textContent = r.json.atiende?.rol || '';
  pintarPlanes();
  pintarMetodos();
  bloquearCobro(false);
  return true;
}

window.addEventListener('DOMContentLoaded', async () => {
  CAMPOS_CLIENTE.forEach((s) => $(s).addEventListener('input', (e) => {
    deseleccionarCliente();
    clearTimeout(temporizadorBusqueda);
    temporizadorBusqueda = setTimeout(() => buscarClientes(e.target), 250);
  }));
  CAMPOS_CLIENTE.forEach((s) => $(s).addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && resultados.length === 1 && !$('#resultados-cliente').hidden) seleccionarCliente(resultados[0].codigo);
    if (e.key === 'Escape') $('#resultados-cliente').hidden = true;
  }));
  pintarBotonHuella(false);
  $('#btn-huella').addEventListener('click', buscarPorHuella);
  $('#metodo').addEventListener('change', (e) => { estado.metodo = e.target.value; pintarMetodos(); });
  $('#recibe').addEventListener('input', actualizarCambio);
  $('#btn-cobrar').addEventListener('click', cobrar);
  $('#btn-cancelar').addEventListener('click', cancelar);

  pintarCliente();
  pintarCotizacion();
  await cargarCatalogo();
  const codigo = new URLSearchParams(location.search).get('cliente');
  if (codigo) seleccionarCliente(codigo);
});
