// POST /api/v1/lector/iniciar: arranca el servicio de PRUEBA del lector de huella de la laptop
// (herramientas/lector-laptop) en la misma computadora donde corre la API.
// SOLO PARA DEMOSTRACIÓN: la versión final usará un lector real con su SDK.
// Siempre ejecuta el mismo script del repositorio; nunca algo que mande el navegador.
import { Controller, HttpCode, Post } from '@nestjs/common';
import { spawn } from 'child_process';
import { existsSync } from 'fs';
import { resolve } from 'path';
import { Permisos } from '../auth/sesion';
import { ErrorNegocio } from '../comun/errores';

/** Ruta del lanzador. Se busca desde la carpeta de la API (npm -w apps/api) y desde la raíz del repositorio. */
function rutaLanzador(): string | undefined {
  const candidatos = [
    process.env.LECTOR_LAPTOP_LANZADOR,
    resolve(process.cwd(), '..', '..', 'herramientas', 'lector-laptop', 'iniciar-lector.cmd'),
    resolve(process.cwd(), 'herramientas', 'lector-laptop', 'iniciar-lector.cmd'),
  ];
  return candidatos.find((r): r is string => !!r && existsSync(r));
}

let ultimoInicio = 0;

@Permisos('clientes.gestionar')
@Controller('lector')
export class LectorController {
  @Post('iniciar')
  @HttpCode(202)
  iniciar() {
    if (process.platform !== 'win32')
      throw new ErrorNegocio('LECTOR_NO_DISPONIBLE', 'El lector de prueba solo funciona en Windows', 501);
    const ruta = rutaLanzador();
    if (!ruta) throw new ErrorNegocio('LECTOR_NO_DISPONIBLE', 'No se encontró herramientas/lector-laptop/iniciar-lector.cmd', 404);
    // Evita abrir varios avisos de permiso si la pantalla lo pide varias veces seguidas
    if (Date.now() - ultimoInicio < 30_000) return { iniciando: true, mensaje: 'El lector ya se está iniciando' };
    ultimoInicio = Date.now();
    spawn('cmd.exe', ['/c', ruta], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    return { iniciando: true, mensaje: 'Iniciando el lector. Acepta el permiso de Windows.' };
  }
}
