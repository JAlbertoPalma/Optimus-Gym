import { Injectable } from '@nestjs/common';

// Valores configurables desde el .env. Son funciones (y no constantes) para leer el .env
// en el momento de usarlas. Se usan en clientes.service.ts:
//  - CALIDAD_MINIMA: por debajo de este valor la huella se rechaza (FA-02)
//  - UMBRAL_DUPLICADO: a partir de este % de similitud se considera la misma huella (FA-05), plantillas simuladas
//  - UMBRAL_HUELLA_LAPTOP: lo mismo para las plantillas del lector de la laptop. 63 sale de la prueba con
//    12 toques de 2 dedos: el mismo dedo dio 68 o más y dedos distintos 58 o menos.
export const CALIDAD_MINIMA = () => Number(process.env.CALIDAD_MINIMA ?? 70);
export const UMBRAL_DUPLICADO = () => Number(process.env.UMBRAL_DUPLICADO ?? 95);
export const UMBRAL_HUELLA_LAPTOP = () => Number(process.env.UMBRAL_HUELLA_LAPTOP ?? 63);

export const FORMATO_SIMULADO = 'SIMULADO';
export const FORMATO_LAPTOP = 'LAPTOP-IMG-1';

/*
 * SOLO PARA PRUEBAS: plantilla del sensor de huella de la laptop (herramientas/lector-laptop).
 * No son minucias: son las imágenes de 80×64 de cada toque, en este orden de bytes:
 *   "OGL1" · número de toques (1 byte) · ancho (1) · alto (1) · 0 (1) · toque 1 · toque 2 · …
 * Se guardan cifradas como cualquier plantilla (RE-02). La versión final usará el SDK de un lector real.
 */
const MAGIA = Buffer.from('OGL1');
const CABECERA = 8;
const MAX_TOQUES = 5;

interface Toque { w: number; h: number; mascara: Uint8Array; z: Float32Array }

/** Devuelve las imágenes de una plantilla de laptop, o null si la plantilla no es de ese formato. */
function leerLaptop(b: Buffer): { w: number; h: number; imagenes: Uint8Array[] } | null {
  if (b.length < CABECERA || !b.subarray(0, 4).equals(MAGIA)) return null;
  const n = b[4], w = b[5], h = b[6];
  if (n < 1 || n > MAX_TOQUES || w < 16 || h < 16 || b.length !== CABECERA + n * w * h) return null;
  return { w, h, imagenes: Array.from({ length: n }, (_, i) => b.subarray(CABECERA + i * w * h, CABECERA + (i + 1) * w * h)) };
}

/** Prepara un toque: máscara de la zona con crestas (varianza local alta) e imagen normalizada localmente. */
function preparar(im: Uint8Array, w: number, h: number): Toque {
  const mascara = new Uint8Array(w * h), z = new Float32Array(w * h), R = 3;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0, s2 = 0, n = 0;
    for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
      const yy = y + j, xx = x + i;
      if (yy < 0 || xx < 0 || yy >= h || xx >= w) continue;
      const v = im[yy * w + xx]; s += v; s2 += v * v; n++;
    }
    const mu = s / n, sd = Math.sqrt(Math.max(0, s2 / n - mu * mu));
    mascara[y * w + x] = sd > 30 ? 1 : 0;
    z[y * w + x] = sd > 1 ? (im[y * w + x] - mu) / sd : 0;
  }
  return { w, h, mascara, z };
}

/** Correlación normalizada de A contra B rotada θ y desplazada (dx, dy), y píxeles en común.
 *  paso = muestreo de píxeles (2 = uno de cada cuatro). */
function correlacion(A: Toque, B: Toque, th: number, dx: number, dy: number, paso: number, minSolape: number): { r: number; n: number } {
  const { w, h } = A, c = Math.cos(th), s = Math.sin(th), cx = w / 2, cy = h / 2;
  let sab = 0, saa = 0, sbb = 0, sa = 0, sb = 0, n = 0;
  for (let y = 0; y < h; y += paso) for (let x = 0; x < w; x += paso) {
    const k = y * w + x;
    if (!A.mascara[k]) continue;
    const xi = Math.round(c * (x - cx) - s * (y - cy) + cx + dx), yi = Math.round(s * (x - cx) + c * (y - cy) + cy + dy);
    if (xi < 0 || yi < 0 || xi >= B.w || yi >= B.h) continue;
    const kb = yi * B.w + xi;
    if (!B.mascara[kb]) continue;
    const a = A.z[k], b = B.z[kb];
    sa += a; sb += b; sab += a * b; saa += a * a; sbb += b * b; n++;
  }
  if (n * paso * paso < minSolape) return { r: -1, n: 0 };
  const va = saa / n - (sa / n) ** 2, vb = sbb / n - (sb / n) ** 2;
  return { r: va > 0 && vb > 0 ? (sab / n - (sa / n) * (sb / n)) / Math.sqrt(va * vb) : -1, n: n * paso * paso };
}

/**
 * Puntaje 0–1 entre dos toques: mejor alineación (búsqueda gruesa con 1 de cada 4 píxeles y luego fina
 * alrededor del mejor punto), castigada si comparten poca superficie: con crestas casi paralelas, dos dedos
 * distintos pueden "encajar" en un pedazo chico del sensor.
 */
function compararToques(A: Toque, B: Toque): number {
  const area = A.w * A.h, minSolape = area * 0.27, solapeCompleto = area * 0.51;
  let mejor = { r: -1, n: 0 }, g0 = 0, x0 = 0, y0 = 0;
  const mx = Math.round(A.w * 0.55), my = Math.round(A.h * 0.56);
  for (let g = -24; g <= 24; g += 6) for (let dy = -my; dy <= my; dy += 3) for (let dx = -mx; dx <= mx; dx += 3) {
    const q = correlacion(A, B, (g * Math.PI) / 180, dx, dy, 2, minSolape);
    if (q.r > mejor.r) { mejor = q; g0 = g; x0 = dx; y0 = dy; }
  }
  if (mejor.r < 0) return 0;
  for (let g = g0 - 4; g <= g0 + 4; g++) for (let dy = y0 - 2; dy <= y0 + 2; dy++) for (let dx = x0 - 2; dx <= x0 + 2; dx++) {
    const q = correlacion(A, B, (g * Math.PI) / 180, dx, dy, 1, minSolape);
    if (q.r > mejor.r) mejor = q;
  }
  return Math.max(0, mejor.r * Math.sqrt(Math.min(1, mejor.n / solapeCompleto)));
}

@Injectable()
export class ComparadorHuellasService {
  /** Formato que se guarda en plantilla_biometrica.formato_plantilla. */
  formato(p: Buffer): string {
    return leerLaptop(p) ? FORMATO_LAPTOP : FORMATO_SIMULADO;
  }

  /** Mensaje de error si la plantilla dice ser de laptop pero está mal armada; null si es aceptable. */
  validar(p: Buffer): string | null {
    if (p.subarray(0, 4).equals(MAGIA) && !leerLaptop(p)) return 'La plantilla del lector de la laptop está incompleta o dañada';
    return null;
  }

  /** Umbral de similitud (0–100) a partir del cual dos plantillas del formato de `p` son la misma huella. */
  umbral(p: Buffer): number {
    return leerLaptop(p) ? UMBRAL_HUELLA_LAPTOP() : UMBRAL_DUPLICADO();
  }

  /** Similitud 0–100. Formatos distintos nunca coinciden. */
  similitud(a: Buffer, b: Buffer): number {
    const la = leerLaptop(a), lb = leerLaptop(b);
    if (la || lb) {
      if (!la || !lb || la.w !== lb.w || la.h !== lb.h) return 0;
      // Plantilla contra plantilla: el mejor par de toques (cada toque cubre solo una parte del dedo)
      const pa = la.imagenes.map((i) => preparar(i, la.w, la.h)), pb = lb.imagenes.map((i) => preparar(i, lb.w, lb.h));
      let mejor = 0;
      for (const x of pa) for (const y of pb) mejor = Math.max(mejor, compararToques(x, y));
      return mejor * 100;
    }
    return this.similitudSimulada(a, b);
  }

  /**
   * SIMULADO. Compara dos plantillas byte a byte y devuelve similitud 0–100.
   * Ejemplo: si de 64 bytes coinciden 32 en la misma posición → similitud 50.
   * Con la opción "repetida" de index.html se manda exactamente la misma plantilla → similitud 100.
   */
  private similitudSimulada(a: Buffer, b: Buffer): number {
    const n = Math.max(a.length, b.length);
    if (n === 0) return 0;
    let iguales = 0;
    for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] === b[i]) iguales++;
    return (iguales / n) * 100;
  }
}
