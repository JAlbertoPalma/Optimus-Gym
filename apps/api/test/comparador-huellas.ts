// Pruebas UNITARIAS del comparador de huellas (src/huellas/comparador-huellas.service.ts).
// No necesitan la API ni la base de datos:  npm run api:probar:comparador
// Usan huellas SINTÉTICAS (arcos como crestas), nunca huellas reales de personas.
import { ComparadorHuellasService, FORMATO_LAPTOP, FORMATO_SIMULADO } from '../src/huellas/comparador-huellas.service';

let ok = 0, fallos = 0;
function chequear(nombre: string, cond: boolean, extra: unknown = '') {
  console.log(`${cond ? '  ✔' : '  ✘'} ${nombre}${cond ? '' : '  → ' + JSON.stringify(extra)}`);
  cond ? ok++ : fallos++;
}

const W = 80, H = 64;
/** "Dedo" sintético: crestas en arco alrededor de (cx, cy) con separación `periodo`. Devuelve un toque de 80×64
 *  visto desde (ox, oy), para simular que el dedo se apoya en otra posición. */
function toque(cx: number, cy: number, periodo: number, ox: number, oy: number): Uint8Array {
  const im = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const r = Math.hypot(x + ox - cx, y + oy - cy);
    im[y * W + x] = Math.round(128 + 120 * Math.sin((2 * Math.PI * r) / periodo));
  }
  return im;
}
const plantilla = (toques: Uint8Array[]) => Buffer.concat([Buffer.from('OGL1'), Buffer.from([toques.length, W, H, 0]), ...toques]);

const c = new ComparadorHuellasService();
const dedoA = (ox: number, oy: number) => toque(40, -70, 9, ox, oy);
const dedoB = (ox: number, oy: number) => toque(150, 140, 6.5, ox, oy);
const enroladaA = plantilla([dedoA(0, 0), dedoA(12, 4), dedoA(-8, 10)]);
const otraVezA = plantilla([dedoA(6, 3), dedoA(-4, 8), dedoA(14, -2)]);
const dedoDistinto = plantilla([dedoB(0, 0), dedoB(10, 6), dedoB(-6, 4)]);
const simulada = Buffer.from(Array.from({ length: 64 }, (_, i) => (i * 37) % 256));

console.log('Pruebas unitarias · comparador de huellas (simulado y lector de la laptop)');

// ---- Formato y validación ----
chequear('Plantilla de laptop se reconoce como ' + FORMATO_LAPTOP, c.formato(enroladaA) === FORMATO_LAPTOP);
chequear('Bytes sin cabecera son ' + FORMATO_SIMULADO, c.formato(simulada) === FORMATO_SIMULADO);
chequear('Plantilla de laptop recortada → mensaje de error', !!c.validar(enroladaA.subarray(0, 1000)));
chequear('Plantilla de laptop completa → válida', c.validar(enroladaA) === null);
chequear('Plantilla simulada → válida', c.validar(simulada) === null);
chequear('Umbral de laptop = UMBRAL_HUELLA_LAPTOP (63)', c.umbral(enroladaA) === 63, c.umbral(enroladaA));
chequear('Umbral simulado = UMBRAL_DUPLICADO (95)', c.umbral(simulada) === 95, c.umbral(simulada));

// ---- Comparación ----
const mismo = c.similitud(otraVezA, enroladaA);
chequear('Mismo dedo apoyado en otra posición → supera el umbral', mismo >= c.umbral(enroladaA), mismo.toFixed(1));
const distinto = c.similitud(dedoDistinto, enroladaA);
chequear('Dedo distinto → queda bajo el umbral', distinto < c.umbral(enroladaA), distinto.toFixed(1));
chequear('Laptop contra simulada → 0 (formatos distintos nunca coinciden)', c.similitud(enroladaA, simulada) === 0);
chequear('Simulada idéntica → 100 (comportamiento de E1)', c.similitud(simulada, Buffer.from(simulada)) === 100);

console.log(`\nResultado: ${ok} correctas, ${fallos} fallidas`);
process.exitCode = fallos ? 1 : 0;
