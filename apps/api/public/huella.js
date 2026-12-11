// Optimus Gym · captura de huella con el lector. Lo usan index.html (alta y enrolamiento),
// venta.html (buscar por huella) y panel.html (saludo al cliente).
// El lector es solo un PUENTE: el servicio local (herramientas/lector-laptop) captura la imagen de cada toque
// y la entrega; la pantalla la manda a la API, que compara, cifra y guarda en la BD.
// SOLO PARA DEMOSTRACIÓN usa el sensor de la laptop; la versión final usará un lector real con su SDK.
const LECTOR = 'http://localhost:3101';
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

async function lectorListo() {
  try { return (await fetch(LECTOR + '/estado')).ok; } catch { return false; }
}
// Si el lector no está corriendo, la API lo inicia (Windows pide permiso de administrador) y se espera hasta 60 s.
async function asegurarLector(avisar) {
  if (await lectorListo()) return;
  avisar('Iniciando el lector de huella… acepta el permiso de Windows si aparece.');
  const r = await fetch('/api/v1/lector/iniciar', { method: 'POST' });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).mensaje || 'No se pudo iniciar el lector de huella');
  for (let i = 0; i < 60; i++) { await esperar(1000); if (await lectorListo()) return; }
  throw new Error('El lector de huella no respondió. Si apareció el permiso de Windows, acéptalo y vuelve a intentar.');
}

function bytesDeBase64(b64) { return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); }
function base64DeBytes(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function dibujarToque(canvas, t) {
  const bytes = bytesDeBase64(t.imagenBase64);
  canvas.width = t.ancho; canvas.height = t.alto;
  const ctx = canvas.getContext('2d'), img = ctx.createImageData(t.ancho, t.alto);
  bytes.forEach((v, i) => { img.data.set([v, v, v, 255], i * 4); });
  ctx.putImageData(img, 0, 0);
}

/** Espera un toque en el sensor y devuelve su imagen. Mientras, el lector muestra un aviso con titulo y detalle.
 *  opciones (panel.html): discreto = aviso pequeño; espera = segundos; teclas = 1 para recibir
 *  los números que se tecleen mientras tanto (devuelve { teclas } en lugar del toque). El error lleva .estado (HTTP). */
async function capturarToque(titulo, detalle, opciones = {}) {
  let r;
  try { r = await fetch(`${LECTOR}/capturar?${new URLSearchParams({ titulo, detalle, ...opciones })}`, { method: 'POST' }); }
  catch { throw new Error('Se perdió la conexión con el lector de huella. Vuelve a intentar.'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.mensaje || 'El lector de huella no respondió (' + r.status + ')'), { estado: r.status });
  return j;
}
/** Oculta el aviso del lector y regresa el foco al navegador. */
function terminarCaptura() { fetch(LECTOR + '/terminar', { method: 'POST' }).catch(() => {}); }

/** Plantilla "LAPTOP-IMG-1" en base64: "OGL1" · toques · ancho · alto · 0 · imágenes de cada toque. */
function plantillaDeToques(toques) {
  const { ancho, alto } = toques[0];
  const plantilla = new Uint8Array(8 + toques.length * ancho * alto);
  plantilla.set([79, 71, 76, 49, toques.length, ancho, alto, 0]); // "OGL1"
  toques.forEach((t, i) => plantilla.set(bytesDeBase64(t.imagenBase64), 8 + i * ancho * alto));
  return base64DeBytes(plantilla);
}
