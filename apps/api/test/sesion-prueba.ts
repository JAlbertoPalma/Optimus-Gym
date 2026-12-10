// Ayudas comunes de las pruebas de humo desde C1: iniciar sesión (CU-01) y preparar datos directo en la BD.
// Desde CU-01 todas las rutas exigen el token; las pruebas entran como "admin" (db/semilla.ts) salvo que digan otra cosa.
import 'dotenv/config';
import { hash } from '@node-rs/argon2';
import { randomBytes } from 'crypto';
import { Client } from 'pg';

export const base = `http://localhost:${process.env.PORT ?? 3000}`;

const tokens = new Map<string, Promise<string>>();

/** Token de una sesión nueva (una por usuario y por corrida). Lanza error si no se puede entrar. */
export function tokenDe(usuario = 'admin', contrasena = 'admin123'): Promise<string> {
  const clave = usuario + '\n' + contrasena;
  if (!tokens.has(clave)) tokens.set(clave, (async () => {
    const r = await fetch(base + '/api/v1/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario, contrasena }),
    });
    const j: any = await r.json().catch(() => ({}));
    if (r.status !== 200 || !j.token) throw new Error(`No se pudo iniciar sesión como ${usuario}: ${JSON.stringify(j)}`);
    return j.token as string;
  })());
  return tokens.get(clave)!;
}

/** Llamada a la API. token: el de admin por omisión, otro token, o null para llamar sin sesión. */
export async function llamarApi(m: string, ruta: string, cuerpo?: unknown, token: string | null | undefined = undefined) {
  const t = token === undefined ? await tokenDe() : token;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (t) headers.Authorization = 'Bearer ' + t;
  const r = await fetch(base + ruta, { method: m, headers, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
  return { estado: r.status, json: (await r.json().catch(() => ({}))) as any };
}

/** Consulta directa a PostgreSQL (para preparar casos que la API no permite, ej. simular 31 min sin actividad). */
export async function sql(q: string, params: unknown[] = []) {
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try { return (await db.query(q, params)).rows; } finally { await db.end(); }
}

const digitos = (n: number) => Array.from(randomBytes(n), (b) => b % 10).join('');

/** Crea un empleado de prueba con usuario aleatorio (CU-08 aún no existe). rol null = sin rol. */
export async function empleadoDePrueba(rol: 'Administrador' | 'Recepcionista' | 'Entrenador' | null, contrasena = 'Prueba123!') {
  const usuario = 'prueba' + digitos(8);
  const [p] = await sql(
    `INSERT INTO persona (nombres, apellido_paterno, fecha_nacimiento, sexo, telefono, correo)
     VALUES ('Empleado','Prueba','1990-05-05','O',$1,$2) RETURNING id_persona`, ['59' + digitos(8), `${usuario}@prueba.local`]);
  await sql('INSERT INTO empleado (id_persona, nombre_usuario, contrasena_hash) VALUES ($1,$2,$3)', [p.id_persona, usuario, await hash(contrasena)]);
  if (rol) await sql('INSERT INTO empleado_rol SELECT $1, id_rol FROM rol WHERE nombre = $2', [p.id_persona, rol]);
  return { usuario, contrasena, id: p.id_persona as number };
}
