// Optimus Gym · CU-10 Generar reporte de ventas · interfaz (sin framework ni build).
// Todos los importes y totales los calcula la API (reportes.service.ts); aquí solo se muestran.
//  - Con permiso reportes.ver (Administrador): filtros, resumen, detalle paginado y exportación.
//  - Solo con reportes.ver_propio (Recepción): "Mi corte de hoy" (FA-05), sin filtros.
// SF-04 Exportar PDF: se usa la impresión del navegador ("Guardar como PDF"). En la app Electron será printToPDF.
// REGLA DE SEGURIDAD: todo dato de la API se escapa con esc() antes de ir al HTML. El token lo agrega sesion.js.
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dinero = (n) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(n) || 0); // RE-04
function fecha(f, conAnio = true) {
  const [a, m, d] = f.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d)).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', ...(conAnio ? { year: 'numeric' } : {}), timeZone: 'UTC' });
}
const NOMBRE_METODO = { EFECTIVO: 'Efectivo', TARJETA: 'Tarjeta', TRANSFERENCIA: 'Transferencia' };
const NOMBRE_PERIODO = { HOY: 'Hoy', SEMANA: 'Esta semana', MES: 'Este mes', RANGO: 'Rango de fechas' };

async function api(ruta) {
  try {
    const r = await fetch('/api/v1' + ruta);
    return { ok: r.ok, estado: r.status, json: await r.json().catch(() => ({})) };
  } catch {
    return { ok: false, estado: 0, json: { mensaje: 'No fue posible generar el reporte. Intente nuevamente.' } };
  }
}
function aviso(texto, tipo = 'error') {
  const m = $('#mensaje');
  m.textContent = texto || '';
  m.className = 'aviso ' + tipo;
  m.hidden = !texto;
}

const completo = window.OG?.tiene('reportes.ver');
let ultimo = null;     // último reporte mostrado (para el PDF y para volver del detalle)
let paginaActual = 1;

// ------------------------------------------------------------------ filtros (SF-01, SF-02)
function filtrosActuales() {
  const p = { periodo: $('#periodo').value };
  if (p.periodo === 'RANGO') { p.desde = $('#desde').value; p.hasta = $('#hasta').value; }
  if ($('#plan').value) p.idTipo = $('#plan').value;
  if ($('#metodo').value) p.metodo = $('#metodo').value;
  return p;
}
const consulta = (o) => '?' + new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== '')).toString();

$('#periodo').addEventListener('change', () => {
  const rango = $('#periodo').value === 'RANGO';
  $('#desde').disabled = $('#hasta').disabled = !rango;
});

function marcarFecha(campo, texto) {
  $(`[data-error="${campo}"]`).textContent = texto || '';
  $('#' + campo).classList.toggle('con-error', !!texto);
}

async function generar() {
  const btn = $('#btn-generar');
  if (btn.disabled) return;
  aviso(''); marcarFecha('desde'); marcarFecha('hasta');
  const f = filtrosActuales();
  // FA-03 en la pantalla (la API lo valida igual)
  if (f.periodo === 'RANGO' && (!f.desde || !f.hasta)) {
    if (!f.desde) marcarFecha('desde', 'Obligatoria');
    if (!f.hasta) marcarFecha('hasta', 'Obligatoria');
    aviso('Seleccione la fecha inicial y la fecha final.');
    return;
  }
  btn.disabled = true;
  const r = await api('/reportes/ventas' + consulta(f));
  btn.disabled = false;
  if (!r.ok) {
    // FA-02 / FA-04: no se muestra nada parcial; los filtros se conservan
    for (const [c, t] of Object.entries(r.json.campos || {})) marcarFecha(c, t);
    aviso(r.json.mensaje || 'No fue posible generar el reporte. Intente nuevamente.');
    $('#resumen').hidden = true; $('#acciones-reporte').hidden = true;
    return;
  }
  ultimo = r.json;
  mostrarResumen(r.json);
}
$('#filtros').addEventListener('submit', (e) => { e.preventDefault(); generar(); });

// ------------------------------------------------------------------ resumen (FB-01 paso 7)
function mostrarResumen(d, miCorte = false) {
  $('#detalle').hidden = true;
  $('#resumen').hidden = false;
  const periodo = d.periodo.desde === d.periodo.hasta ? fecha(d.periodo.desde) : `${fecha(d.periodo.desde)} al ${fecha(d.periodo.hasta)}`;
  const filtros = [d.filtros?.plan && `Plan: ${d.filtros.plan}`, d.filtros?.metodoEtiqueta && `Método: ${d.filtros.metodoEtiqueta}`].filter(Boolean);
  $('#subtitulo').textContent = (miCorte ? 'Tus ventas de hoy · ' : `${NOMBRE_PERIODO[d.periodo.tipo] || ''} · `) + periodo + (filtros.length ? ' · ' + filtros.join(' · ') : '');
  $('#imp-titulo').textContent = $('#titulo').textContent + ' · ' + $('#subtitulo').textContent;

  $('#k-total').textContent = dinero(d.total);
  $('#k-ventas').textContent = d.ventas;
  if (miCorte) { $('#k-tercero-etq').textContent = 'Efectivo a entregar'; $('#k-tercero').textContent = dinero(d.efectivoAEntregar); }
  else { $('#k-tercero-etq').textContent = 'Venta promedio'; $('#k-tercero').textContent = dinero(d.promedio); }
  $('#k-canceladas').textContent = d.canceladas;

  // Ventas por plan (no aplica en "Mi corte")
  $('#tarjeta-plan').hidden = miCorte;
  if (!miCorte) {
    $('#t-plan').innerHTML = d.porPlan.length ? d.porPlan.map((p) => `
      <tr><td>${esc(p.plan)}<div class="barra-pct" aria-hidden="true"><span style="width:${Number(p.porcentaje) || 0}%"></span></div></td>
          <td class="num">${p.ventas}</td><td class="num">${dinero(p.total)}<div class="nota">${p.porcentaje}%</div></td></tr>`).join('')
      : '<tr><td colspan="3" class="vacio">Sin ventas</td></tr>';
    $('#t-plan-ventas').textContent = d.ventas;
    $('#t-plan-total').textContent = dinero(d.total);
  }
  // Corte por método: es el corte de caja (RE-08)
  $('#t-metodo').innerHTML = d.porMetodo.map((m) => `<tr><td>${esc(m.etiqueta)}</td><td class="num">${m.ventas}</td><td class="num">${dinero(m.total)}</td></tr>`).join('');
  $('#t-metodo-ventas').textContent = d.ventas;
  $('#t-metodo-total').textContent = dinero(d.total);
  $('#cuadra').textContent = d.sinVentas ? '' : '✓ ' + (d.mensaje || 'El corte cuadra con el total.');

  // Ventas por día (no aplica en "Mi corte": es un solo día)
  $('#tarjeta-dias').hidden = miCorte;
  if (!miCorte) {
    const max = Math.max(0, ...d.porDia.map((x) => x.total));
    const umbralAlto = max * 0.8; // las barras oscuras son los días de mayor venta
    $('#grafica').innerHTML = d.porDia.map((x) => `
      <div class="col" title="${esc(fecha(x.fecha))}: ${esc(dinero(x.total))} (${x.ventas} ${x.ventas === 1 ? 'venta' : 'ventas'})">
        <div class="bar${max && x.total >= umbralAlto ? ' alto' : ''}" style="height:${max ? Math.max(1, (x.total / max) * 100) : 0}%"></div>
      </div>`).join('');
    $('#grafica').setAttribute('aria-label', 'Ventas por día: ' + d.porDia.map((x) => `${fecha(x.fecha, false)} ${dinero(x.total)}`).join(', '));
    const cada = Math.ceil(d.porDia.length / 12); // no más de ~12 etiquetas
    $('#ejes').innerHTML = d.porDia.map((x, i) => `<span>${i % cada === 0 ? esc(fecha(x.fecha, false)) : ''}</span>`).join('');
  }

  // Mi corte: lista de las ventas propias
  $('#tarjeta-mis-ventas').hidden = !miCorte;
  if (miCorte) {
    $('#t-mis').innerHTML = d.detalle.length ? d.detalle.map((v) => `
      <tr><td>${esc(v.folio)}</td><td>${esc(v.fechaHora.slice(11))}</td><td>${esc(v.cliente)}</td><td>${esc(v.plan)}</td>
          <td>${esc(NOMBRE_METODO[v.metodo] || v.metodo)}</td><td class="num">${dinero(v.importe)}</td>
          <td>${v.estatus === 'CANCELADO' ? '<span class="insignia cancelada">Cancelada</span>' : 'Pagada'}</td></tr>`).join('')
      : '<tr><td colspan="7" class="vacio">Aún no registras ventas hoy.</td></tr>';
  }

  // FA-01: sin ventas → aviso y sin detalle ni exportación
  if (d.sinVentas) aviso(d.mensaje, 'info');
  $('#acciones-reporte').hidden = false;
  $('#btn-detalle').hidden = miCorte;
  $('#btn-detalle').disabled = !!d.sinVentas;
  $('#btn-pdf').disabled = !!d.sinVentas && !miCorte;
  $('#btn-pdf').textContent = miCorte ? 'Imprimir corte' : 'Exportar PDF';
  // RE-07
  $('#pie').textContent = `Generado el ${d.generadoEn} por ${d.generadoPor?.nombre || ''} (${d.generadoPor?.usuario || ''}).`;
}

// ------------------------------------------------------------------ SF-03 detalle
async function verDetalle(pagina) {
  const r = await api('/reportes/ventas/detalle' + consulta({ ...filtrosActuales(), pagina }));
  if (!r.ok) { aviso(r.json.mensaje || 'No fue posible generar el reporte. Intente nuevamente.'); return; }
  paginaActual = r.json.pagina;
  $('#resumen').hidden = true;
  $('#detalle').hidden = false;
  $('#t-detalle').innerHTML = r.json.ventas.length ? r.json.ventas.map((v) => `
    <tr><td>${esc(v.folio)}</td><td>${esc(v.fechaHora)}</td><td>${esc(v.cliente)}<div class="nota">${esc(v.clienteCodigo)}</div></td>
        <td>${esc(v.plan)}</td><td>${esc(NOMBRE_METODO[v.metodo] || v.metodo)}</td><td class="num">${dinero(v.importe)}</td>
        <td>${esc(v.empleado)}</td>
        <td>${v.estatus === 'CANCELADO' ? `<span class="insignia cancelada">Cancelada</span><div class="nota">${esc(v.motivoCancelacion)}</div>` : '<span class="insignia activo">Pagada</span>'}</td></tr>`).join('')
    : '<tr><td colspan="8" class="vacio">Sin ventas en esta página.</td></tr>';
  $('#pagina').textContent = `Página ${r.json.pagina} de ${r.json.paginas} · ${r.json.total} ventas`;
  $('#btn-ant').disabled = r.json.pagina <= 1;
  $('#btn-sig').disabled = r.json.pagina >= r.json.paginas;
}
$('#btn-detalle').addEventListener('click', () => verDetalle(1));
$('#btn-ant').addEventListener('click', () => verDetalle(paginaActual - 1));
$('#btn-sig').addEventListener('click', () => verDetalle(paginaActual + 1));
$('#btn-volver').addEventListener('click', () => { $('#detalle').hidden = true; $('#resumen').hidden = false; }); // conserva los filtros

// ------------------------------------------------------------------ SF-04 exportar
$('#btn-pdf').addEventListener('click', () => {
  // El nombre propuesto del archivo sale del título de la página: Corte_AAAA-MM-DD
  const tituloAntes = document.title;
  document.title = 'Corte_' + (ultimo?.periodo?.hasta || new Date().toISOString().slice(0, 10));
  try { window.print(); } catch { aviso('No fue posible exportar el corte. Intente nuevamente.'); }
  finally { document.title = tituloAntes; }
});

// ------------------------------------------------------------------ inicio
(async () => {
  if (!window.OG) return; // sin sesión: sesion.js ya redirigió
  if (completo) {
    $('#filtros').hidden = false;
    const hoy = new Date();
    $('#hasta').max = $('#desde').max = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
    // Planes para el filtro: todo el catálogo (también inactivos, porque pudieron venderse en el periodo)
    const rp = window.OG.tiene('planes.gestionar') ? await api('/planes?estado=TODOS') : { ok: false };
    if (rp.ok) $('#plan').innerHTML += rp.json.planes.map((p) => `<option value="${p.idTipo}">${esc(p.nombre)}${p.activa ? '' : ' (inactivo)'}</option>`).join('');
    generar(); // FB-01 paso 1: "Hoy" preseleccionado
  } else {
    // FA-05: Recepción ve solo su corte del día
    $('#titulo').textContent = 'Mi corte de hoy';
    const r = await api('/reportes/mi-corte');
    if (!r.ok) { aviso(r.json.mensaje || 'No fue posible generar el reporte. Intente nuevamente.'); return; }
    ultimo = { ...r.json, periodo: { ...r.json.periodo, tipo: 'HOY' } };
    mostrarResumen(ultimo, true);
  }
})();
