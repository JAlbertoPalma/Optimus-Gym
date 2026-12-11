// Optimus Gym · Panel: tarjeta que espera la huella del cliente al llegar, lo saluda y le dice cuántos días le quedan.
// Si recepción activa el interruptor, el cliente también puede escribir su código en lugar de usar la huella.
// La captura está en huella.js; quién es el cliente lo decide la API (POST /acceso/saludo).
// REGLA DE SEGURIDAD: todo dato de la API se escapa con esc() antes de ir al HTML.
(function () {
  if (!window.OG || !(OG.tiene('clientes.gestionar') || OG.tiene('ventas.registrar'))) return;
  const { esc } = OG;
  const caja = document.querySelector('#bienvenida');
  const HUELLA = caja.querySelector('.bv-circulo').innerHTML;
  const SEGUNDOS_SALUDO = 8, TOQUES_MAX = 3, SEGUNDOS_ESCRIBIENDO = 15; // un código a medias se borra a los 15 s
  const permitir = document.querySelector('#permitir-codigo');
  const formCodigo = document.querySelector('#form-codigo');
  const campoCodigo = document.querySelector('#codigo-cliente');
  let vista = '', regreso, limpieza;
  let verReposo = () => {}; // qué muestra la tarjeta cuando no está saludando a nadie
  caja.hidden = document.querySelector('#entrada-codigo').hidden = false;

  /** circulo: lo que va en el círculo (HTML) · titulo y texto: texto simple · clase: color. */
  function mostrar(nombre, circulo, titulo, texto, clase = '', boton = '') {
    clearTimeout(regreso);
    vista = nombre;
    caja.className = 'tarjeta bienvenida ' + clase;
    caja.innerHTML = `<div class="bv-circulo">${circulo}</div><div><h2>${esc(titulo)}</h2><p>${esc(texto)}</p></div>${boton}`;
  }
  function verEspera() {
    verReposo = verEspera;
    if (vista !== 'espera') mostrar('espera', HUELLA, 'Bienvenido a Optimus Gym', permitir.checked ? 'Coloca tu dedo en el lector o escribe tu código.' : 'Coloca tu dedo en el lector.');
  }
  function verRespuesta(...args) {
    mostrar('respuesta', ...args);
    regreso = setTimeout(() => verReposo(), SEGUNDOS_SALUDO * 1000);
  }
  function verApagado(error) {
    verReposo = () => verApagado(error);
    const [titulo, texto] = error ? ['El lector está apagado', error]
      : permitir.checked ? ['Bienvenido a Optimus Gym', 'Escribe tu código de cliente.']
      : ['El lector está apagado', 'Enciéndelo para recibir a los clientes con su huella.'];
    mostrar('apagado', HUELLA, titulo, texto, 'gris', '<button type="button" class="boton-primario">Encender lector</button>');
    caja.querySelector('button').addEventListener('click', () => trabajar(true));
  }
  function verCliente(c) {
    const hola = `¡Hola, ${c.nombre}!`;
    const fecha = c.fechaFin && new Date(c.fechaFin + 'T12:00').toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' });
    if (c.estado === 'VIGENTE') {
      const d = Number(c.diasRestantes);
      verRespuesta(`<strong>${d}</strong>${d === 1 ? 'día' : 'días'}`, hola,
        d === 0 ? 'Hoy es el último día de tu membresía.' : `Te ${d === 1 ? 'queda 1 día' : `quedan ${d} días`} de membresía. Vence el ${fecha}.`, d <= 3 ? 'ambar' : 'verde');
    } else if (c.estado === 'VENCIDA') verRespuesta(HUELLA, hola, `Tu membresía venció el ${fecha}. Pasa a recepción para renovarla.`, 'rojo');
    else if (c.estado === 'SIN_MEMBRESIA') verRespuesta(HUELLA, hola, 'Aún no tienes una membresía. Pasa a recepción.', 'ambar');
    else verRespuesta(HUELLA, hola, 'Pasa a recepción, por favor.', 'ambar');
  }

  /** Estado del lector, o null si está apagado. */
  async function estadoLector() {
    try { return await (await fetch(LECTOR + '/estado')).json(); } catch { return null; }
  }
  /** encender: solo con el botón, porque Windows pide permiso de administrador. */
  async function trabajar(encender) {
    try {
      const e = await estadoLector();
      if (!e?.teclas) { // apagado, o iniciado con una versión anterior (hay que reiniciarlo)
        if (!encender) { verApagado(); return; }
        if (e) {
          await fetch(LECTOR + '/detener', { method: 'POST' }).catch(() => {});
          for (let i = 0; i < 10 && await lectorListo(); i++) await esperar(500);
        }
        await asegurarLector((t) => { verReposo = () => mostrar('preparando', HUELLA, 'Un momento…', t, 'gris'); verReposo(); });
      }
      verEspera();
      await esperarHuellas();
    } catch (e) { verApagado(e.message); }
  }

  /** Pregunta a la API quién es ({ plantillaBase64 } o { codigo }) y muestra su saludo. Devuelve el código de error, si hubo. */
  async function saludar(datos) {
    let estado = 0, j = {};
    try {
      const r = await fetch('/api/v1/acceso/saludo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos) });
      estado = r.status;
      j = await r.json();
    } catch { /* sin conexión con la API */ }
    if (estado === 200) verCliente(j);
    else if (j.codigo === 'HUELLA_NO_ENCONTRADA') verRespuesta(HUELLA, 'No reconocemos esta huella', 'Intenta de nuevo o pasa a recepción.', 'rojo');
    else if (j.codigo === 'NO_ENCONTRADO') verRespuesta(HUELLA, 'No encontramos ese código', 'Revísalo e intenta de nuevo, o pasa a recepción.', 'rojo');
    else verRespuesta(HUELLA, 'Algo salió mal', 'Pasa a recepción, por favor.', 'rojo');
    return estado === 200 ? null : j.codigo;
  }

  // ---------- Código de cliente. El interruptor se recuerda en esta computadora.
  const CLAVE = 'og.panel.codigo';
  function aplicarInterruptor() {
    formCodigo.hidden = !permitir.checked;
    ponerCodigo('');
    enfocar();
    if (vista === 'espera' || vista === 'apagado') { vista = ''; verReposo(); }
  }
  function ponerCodigo(texto) {
    campoCodigo.value = texto.replace(/\D/g, '').slice(0, 5);
    campoCodigo.classList.remove('con-error');
    clearTimeout(limpieza);
    if (campoCodigo.value) limpieza = setTimeout(() => ponerCodigo(''), SEGUNDOS_ESCRIBIENDO * 1000);
  }
  // El campo siempre está listo para escribir, sin tener que hacer clic en él
  function enfocar() { if (permitir.checked) campoCodigo.focus({ preventScroll: true }); }
  addEventListener('focus', () => { if (document.activeElement === document.body) enfocar(); });
  addEventListener('keydown', (e) => { if (/^\d$/.test(e.key) && !e.ctrlKey && !e.altKey && !e.metaKey) enfocar(); });

  campoCodigo.addEventListener('input', () => ponerCodigo(campoCodigo.value));
  formCodigo.addEventListener('submit', async (e) => {
    e.preventDefault();
    const codigo = campoCodigo.value;
    enfocar();
    if (codigo.length !== 5) { if (codigo) campoCodigo.classList.add('con-error'); return; }
    ponerCodigo('');
    await saludar({ codigo });
  });
  // Mientras se espera la huella, el aviso del lector tiene el teclado: los números que reciba llegan aquí
  // y lo que se siga tecleando ya entra directo al campo (por eso van antes).
  function recibirTeclas(teclas) {
    if (!permitir.checked) return;
    ponerCodigo(teclas + campoCodigo.value);
    enfocar();
    if (teclas.includes('\r')) formCodigo.requestSubmit();
  }
  // Mientras alguien escribe su código no se pide huella (el aviso del lector le quitaría el teclado al navegador)
  const escribiendo = () => permitir.checked && campoCodigo.value !== '';

  permitir.checked = localStorage.getItem(CLAVE) === '1';
  permitir.addEventListener('change', () => { localStorage.setItem(CLAVE, permitir.checked ? '1' : '0'); aplicarInterruptor(); });
  aplicarInterruptor();

  async function esperarHuellas() {
    let toques = [], ultimo = 0;
    while (true) {
      if (document.hidden) { await esperar(1000); continue; }
      if (escribiendo()) {
        if (document.hasFocus()) terminarCaptura();
        if (vista === 'pausa') verEspera();
        while (escribiendo()) await esperar(300);
        continue;
      }
      let toque;
      try { toque = await capturarToque('Lector de huella listo', '', { discreto: 1, espera: 6, ...(permitir.checked && { teclas: 1 }) }); }
      catch (e) {
        if (!e.estado) throw e; // se perdió el lector
        // 408: nadie apoyó el dedo · 409: se está trabajando en otra ventana · otro: toque rechazado por el sensor
        if (vista !== 'respuesta') {
          if (e.estado !== 409) verEspera();
          else if (vista !== 'pausa') mostrar('pausa', HUELLA, 'Lector en pausa', 'Haz clic aquí para volver a recibir huellas.', 'gris');
        }
        if (e.estado !== 408) await esperar(1500);
        continue;
      }
      if (toque.teclas) { recibirTeclas(toque.teclas); continue; }
      // El sensor ve solo una parte del dedo: los toques seguidos se juntan para reconocer mejor (hasta 3)
      if (Date.now() - ultimo > 12_000) toques = [];
      ultimo = Date.now();
      toques.push(toque);
      const noReconocida = await saludar({ plantillaBase64: plantillaDeToques(toques) }) === 'HUELLA_NO_ENCONTRADA';
      if (!noReconocida || toques.length >= TOQUES_MAX) toques = [];
    }
  }

  addEventListener('pagehide', () => { if (vista !== 'apagado') fetch(LECTOR + '/terminar', { method: 'POST', keepalive: true }).catch(() => {}); });
  trabajar(false);
})();
