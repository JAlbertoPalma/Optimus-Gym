// Optimus Gym · CU-03 Administrar membresías · interfaz (sin framework ni build).
// La API decide y valida todo (planes.service.ts); aquí se valida el formato en línea solo para avisar antes (RE-08).
// REGLA DE SEGURIDAD (igual que app.js): todo dato de la API se escapa con esc() antes de ir al HTML.
// El token de sesión lo agrega sesion.js a cada fetch.
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dinero = (n) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(n) || 0);
const DIAS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
const NOMBRES = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];

async function api(metodo, ruta, cuerpo) {
  try {
    const r = await fetch('/api/v1' + ruta, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    return { ok: r.ok, estado: r.status, json: await r.json().catch(() => ({})) };
  } catch {
    return { ok: false, estado: 0, json: { mensaje: 'No se pudo conectar con el servidor' } };
  }
}

function aviso(el, texto, tipo) {
  el.textContent = texto || '';
  el.className = 'aviso ' + (tipo || 'error');
  el.hidden = !texto;
}

/** "de lunes a viernes", "todos los días", "solo sábado y domingo" (mismo criterio que la API). */
function textoDias(semana, mes) {
  const partes = [];
  if (mes?.length) partes.push('días ' + mes.join(', ').replace(/, (\d+)$/, ' y $1') + ' del mes');
  const s = [...(semana || [])].sort((a, b) => a - b);
  if (s.length && s.length < 7) {
    const seguidos = s.every((d, i) => i === 0 || d === s[i - 1] + 1);
    partes.push(seguidos && s.length > 2 ? `${NOMBRES[s[0] - 1]} a ${NOMBRES[s[s.length - 1] - 1]}` : s.map((d) => NOMBRES[d - 1]).join(', ').replace(/, ([^,]+)$/, ' y $1'));
  }
  return partes.length ? partes.join(' · ') : 'Todos los días';
}

// ------------------------------------------------------------------ SF-01 catálogo
let datos = { indicadores: {}, planes: [] };
async function cargar() {
  const q = $('#q').value.trim();
  const r = await api('GET', `/planes?estado=${$('#estado').value}${q ? '&q=' + encodeURIComponent(q) : ''}`);
  if (!r.ok) { $('#filas').innerHTML = `<p class="vacio">${esc(r.json.mensaje || 'No se pudo cargar el catálogo')}</p>`; return; }
  datos = r.json;
  const i = datos.indicadores;
  $('#i-activos').textContent = i.activos;
  $('#i-inactivos').textContent = i.inactivos;
  $('#i-vigentes').textContent = i.membresiasVigentes;
  $('#i-top').textContent = i.masVendidoMes?.nombre || 'Sin ventas';
  $('#i-top-detalle').textContent = i.masVendidoMes ? `${i.masVendidoMes.ventas} ${i.masVendidoMes.ventas === 1 ? 'venta' : 'ventas'} este mes` : '';
  $('#filas').innerHTML = datos.planes.length ? datos.planes.map((p) => `
    <article class="tarjeta-plan${p.activa ? '' : ' inactiva'}">
      <div class="titulo"><span class="nombre">${esc(p.nombre)}</span><span class="insignia ${p.activa ? 'activo' : 'inactivo'}">${p.activa ? 'Activo' : 'Inactivo'}</span></div>
      <div class="precio">${dinero(p.precio)} <small>/ ${p.duracionDias} ${p.duracionDias === 1 ? 'día' : 'días'}</small></div>
      <div class="detalles nota">${esc(p.detalles || '')}</div>
      <dl><dt>Se vende</dt><dd>${esc(textoDias(p.diasSemana, p.diasMes))}</dd><dt>Vigentes</dt><dd>${p.vigentes} ${p.vigentes === 1 ? 'cliente' : 'clientes'}</dd></dl>
      <div class="pie">
        <button type="button" class="boton-secundario" data-editar="${p.idTipo}">Editar</button>
        ${p.activa ? `<button type="button" class="boton-secundario" data-desactivar="${p.idTipo}">Desactivar</button>`
                   : `<button type="button" class="boton-secundario" data-activar="${p.idTipo}">Activar</button>`}
      </div>
    </article>`).join('') : '<p class="vacio">No hay planes que coincidan.</p>';
}
let espera;
$('#q').addEventListener('input', () => { clearTimeout(espera); espera = setTimeout(cargar, 250); });
$('#estado').addEventListener('change', cargar);

$('#filas').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.editar) abrirFormulario(Number(b.dataset.editar));
  if (b.dataset.desactivar) abrirDesactivar(Number(b.dataset.desactivar));
  if (b.dataset.activar) activar(Number(b.dataset.activar));
});

// ------------------------------------------------------------------ formulario (FB-01 alta, SF-02 edición)
$('#f-dias').innerHTML = DIAS.map((d, i) => `<label title="${NOMBRES[i]}"><input type="checkbox" value="${i + 1}"><span>${d}</span></label>`).join('');
let editando = null;     // plan original cuando se edita (null = alta)
let original = '';       // valores al abrir, para saber si hay cambios sin guardar (FA-05)
let pendienteConfirmar = false;

function leerFormulario() {
  const mesTexto = $('#f-dias-mes').value.trim();
  return {
    nombre: $('#f-nombre').value.trim(),
    duracionDias: $('#f-duracion').value === '' ? null : Number($('#f-duracion').value),
    precio: $('#f-precio').value === '' ? null : Number($('#f-precio').value),
    diasSemana: [...document.querySelectorAll('#f-dias input:checked')].map((c) => Number(c.value)),
    diasMes: mesTexto ? mesTexto.split(/[\s,]+/).filter(Boolean).map(Number).sort((a, b) => a - b) : [],
    detalles: $('#f-detalles').value.trim(),
  };
}
const huella = () => JSON.stringify(leerFormulario());
window.OG_hayCambios = () => !$('#modal-plan').hidden && huella() !== original; // lo usa sesion.js al cerrar sesión

function errorCampo(campo, texto) {
  const el = document.querySelector(`[data-error="${campo}"]`);
  if (el) el.textContent = texto || '';
  const control = { nombre: '#f-nombre', duracionDias: '#f-duracion', precio: '#f-precio', diasSemana: '#f-dias', diasMes: '#f-dias-mes', detalles: '#f-detalles' }[campo];
  if (control) $(control).classList.toggle('con-error', !!texto);
}
const CAMPOS = ['nombre', 'duracionDias', 'precio', 'diasSemana', 'diasMes', 'detalles'];

/** FA-01 / FA-02 en línea (la API valida de nuevo al guardar). Devuelve true si no hay errores. */
function validar(mostrarVacios) {
  const f = leerFormulario();
  const errores = {};
  if (!f.nombre) errores.nombre = mostrarVacios ? 'Obligatorio' : '';
  if (f.duracionDias === null) errores.duracionDias = mostrarVacios ? 'Obligatorio' : '';
  else if (!Number.isInteger(f.duracionDias) || f.duracionDias < 1) errores.duracionDias = 'La duración debe ser un número entero de días mayor que cero.';
  if (f.precio === null) errores.precio = mostrarVacios ? 'Obligatorio' : '';
  else if (!(f.precio > 0)) errores.precio = 'El precio debe ser mayor que cero.';
  else if (!/^\d+(\.\d{1,2})?$/.test($('#f-precio').value.trim())) errores.precio = 'El precio debe ser un importe con máximo dos decimales.';
  if (!f.diasSemana.length) errores.diasSemana = 'Seleccione al menos un día de venta.';
  if (f.diasMes.some((d) => !Number.isInteger(d) || d < 1 || d > 31)) errores.diasMes = 'Escribe días del 1 al 31 separados por coma.';
  for (const c of CAMPOS) errorCampo(c, errores[c]);
  return { ok: !Object.keys(errores).length, f, faltan: ['nombre', 'duracionDias', 'precio'].some((c) => c in errores && !errores[c]) || (mostrarVacios && !f.nombre) };
}

function vistaPrevia() {
  const f = leerFormulario();
  $('#p-nombre').textContent = f.nombre || 'Nombre del plan';
  $('#p-precio').textContent = dinero(f.precio || 0);
  $('#p-duracion').textContent = f.duracionDias ? `${f.duracionDias} ${f.duracionDias === 1 ? 'día' : 'días'} de acceso` : '';
  $('#p-dias').textContent = 'Se vende: ' + (f.diasSemana.length ? textoDias(f.diasSemana, f.diasMes.filter((d) => d >= 1 && d <= 31)).toLowerCase() : '—');
  $('#p-detalles').textContent = f.detalles;
}
$('#form-plan').addEventListener('input', () => {
  validar(false); vistaPrevia();
  // Si cambian los datos después del aviso de FA-08, el aviso ya no aplica
  if (pendienteConfirmar) { pendienteConfirmar = false; $('#confirmacion').hidden = true; $('#btn-guardar').textContent = editando ? 'Actualizar plan' : 'Guardar plan'; }
});

async function abrirFormulario(id) {
  aviso($('#mensaje-form'), '');
  for (const c of CAMPOS) errorCampo(c, '');
  pendienteConfirmar = false;
  $('#confirmacion').hidden = true;
  $('#p-anterior').hidden = true;
  editando = null;
  if (id) {
    const r = await api('GET', '/planes/' + id);
    if (!r.ok) { aviso($('#mensaje'), r.json.mensaje || 'No se pudo abrir el plan'); return; }
    editando = r.json;
  }
  const p = editando || { nombre: '', duracionDias: '', precio: '', diasSemana: [1, 2, 3, 4, 5, 6, 7], diasMes: null, detalles: '' };
  $('#titulo-plan').textContent = editando ? 'Editar plan' : 'Nuevo plan';
  $('#btn-guardar').textContent = editando ? 'Actualizar plan' : 'Guardar plan';
  $('#f-nombre').value = p.nombre;
  $('#f-nombre').disabled = !!editando && !editando.nombreEditable;
  $('#f-nombre').title = $('#f-nombre').disabled ? 'El nombre no se puede cambiar porque el plan ya tiene ventas' : '';
  $('#f-duracion').value = p.duracionDias;
  $('#f-precio').value = p.precio === '' ? '' : Number(p.precio).toFixed(2);
  document.querySelectorAll('#f-dias input').forEach((c) => { c.checked = p.diasSemana.includes(Number(c.value)); });
  $('#f-dias-mes').value = (p.diasMes || []).join(', ');
  $('#f-detalles').value = p.detalles || '';
  if (editando?.vigentes) {
    $('#p-anterior').hidden = false;
    $('#p-anterior').textContent = `${editando.vigentes} ${editando.vigentes === 1 ? 'membresía vigente' : 'membresías vigentes'} con este plan. Precio actual: ${dinero(editando.precio)}.`;
  }
  original = huella();
  vistaPrevia();
  $('#modal-plan').hidden = false;
  (editando && !editando.nombreEditable ? $('#f-precio') : $('#f-nombre')).focus();
}
$('#btn-nuevo').addEventListener('click', () => abrirFormulario(null));

// FA-05 cancelar
function cerrarFormulario() {
  if (huella() !== original && !confirm('Existen cambios sin guardar. ¿Desea cancelar y perder los datos capturados?')) return;
  $('#modal-plan').hidden = true;
}
$('#btn-cancelar-plan').addEventListener('click', cerrarFormulario);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#modal-plan').hidden) cerrarFormulario(); });

$('#form-plan').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#btn-guardar');
  if (btn.disabled) return;
  aviso($('#mensaje-form'), '');
  const v = validar(true);
  if (!v.ok) {
    aviso($('#mensaje-form'), v.faltan ? 'Complete todos los campos obligatorios antes de continuar.' : 'Revisa los campos marcados en rojo.');
    return;
  }
  const f = v.f;
  let cuerpo;
  if (!editando) {
    cuerpo = { ...f, diasMes: f.diasMes.length ? f.diasMes : null, detalles: f.detalles || null };
  } else {
    // SF-02: solo lo que cambió
    cuerpo = {};
    if (f.nombre !== editando.nombre) cuerpo.nombre = f.nombre;
    if (f.duracionDias !== editando.duracionDias) cuerpo.duracionDias = f.duracionDias;
    if (Math.round(f.precio * 100) !== Math.round(editando.precio * 100)) cuerpo.precio = f.precio;
    if (f.diasSemana.join() !== editando.diasSemana.join()) cuerpo.diasSemana = f.diasSemana;
    if (f.diasMes.join() !== (editando.diasMes || []).join()) cuerpo.diasMes = f.diasMes.length ? f.diasMes : null;
    if (f.detalles !== (editando.detalles || '')) cuerpo.detalles = f.detalles || null;
    if (!Object.keys(cuerpo).length) { aviso($('#mensaje-form'), 'No hay cambios que guardar.', 'info'); return; }
    if (pendienteConfirmar) cuerpo.confirmado = true;
  }

  btn.disabled = true;
  const r = editando ? await api('PATCH', '/planes/' + editando.idTipo, cuerpo) : await api('POST', '/planes', cuerpo);
  btn.disabled = false;

  if (r.ok && r.json.requiereConfirmacion) {
    // FA-08: no se guardó; se muestra el aviso y el siguiente clic confirma
    pendienteConfirmar = true;
    aviso($('#confirmacion'), `${r.json.mensaje} Precio anterior: ${dinero(r.json.precioAnterior)} · duración anterior: ${r.json.duracionAnterior} días.`, 'ambar');
    btn.textContent = 'Confirmar cambio';
    return;
  }
  if (r.ok) {
    $('#modal-plan').hidden = true;
    aviso($('#mensaje'), r.json.mensaje, 'exito');
    await cargar();
    return;
  }
  // Errores por campo (FA-01, FA-02, FA-03) y generales (FA-06, FA-07)
  for (const [c, t] of Object.entries(r.json.campos || {})) errorCampo(c, t);
  aviso($('#mensaje-form'), r.json.codigo === 'DATOS_INVALIDOS' ? 'Revisa los campos marcados en rojo.' : (r.json.mensaje || 'No fue posible guardar el plan. No se guardó ningún dato.'));
});

// ------------------------------------------------------------------ SF-03 desactivar / SF-04 activar
let porDesactivar = null;
function abrirDesactivar(id) {
  porDesactivar = datos.planes.find((p) => p.idTipo === id);
  if (!porDesactivar) return;
  aviso($('#mensaje-desactivar'), '');
  $('#texto-desactivar').textContent = `«${porDesactivar.nombre}» dejará de ofrecerse en nuevas ventas. `
    + `Las membresías vigentes (${porDesactivar.vigentes}) no se afectan y conservan sus fechas e importe.`;
  $('#unico-activo').hidden = datos.indicadores.activos !== 1; // FA-04
  $('#modal-desactivar').hidden = false;
  $('#btn-no-desactivar').focus();
}
$('#btn-no-desactivar').addEventListener('click', () => { $('#modal-desactivar').hidden = true; });
$('#btn-si-desactivar').addEventListener('click', async () => {
  const b = $('#btn-si-desactivar');
  if (b.disabled || !porDesactivar) return;
  b.disabled = true;
  // El usuario ya vio el aviso de FA-04 en este diálogo (si aplicaba): se manda confirmado
  const r = await api('POST', `/planes/${porDesactivar.idTipo}/desactivar`, { confirmado: !$('#unico-activo').hidden });
  b.disabled = false;
  if (r.ok && r.json.requiereConfirmacion) { $('#unico-activo').hidden = false; return; } // FA-04 detectado por el servidor
  if (!r.ok) { aviso($('#mensaje-desactivar'), r.json.mensaje || 'No fue posible guardar el plan. No se guardó ningún dato.'); return; }
  $('#modal-desactivar').hidden = true;
  aviso($('#mensaje'), r.json.mensaje, 'exito');
  cargar();
});

async function activar(id) {
  const r = await api('POST', `/planes/${id}/activar`, {});
  aviso($('#mensaje'), r.json.mensaje || 'No fue posible guardar el plan.', r.ok ? 'exito' : 'error');
  if (r.ok) cargar();
}

cargar();
