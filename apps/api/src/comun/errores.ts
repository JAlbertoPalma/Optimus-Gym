// MANEJO DE ERRORES de toda la API. Se activa en main.ts con app.useGlobalFilters(new FiltroErrores()).
import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';

/** ¿El error es porque PostgreSQL no está disponible? Sin conexión, el driver lanza errores de red
 *  (ECONNREFUSED…), códigos de clase 08 / 57P0x, o un error SIN código («Connection terminated unexpectedly»). */
export function esErrorDeConexion(e: any): boolean {
  const codigo = String(e?.code ?? '');
  if (['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', '57P01', '57P03'].includes(codigo) || codigo.startsWith('08')) return true;
  return /Connection terminated|timeout exceeded when trying to connect/i.test(String(e?.message ?? ''));
}

// Error "esperado" de una regla de negocio (dato inválido, duplicado, etc.).
// Los servicios lo lanzan con: throw new ErrorNegocio('CODIGO', 'Mensaje', estadoHttp, campos, extra)
//  - codigo: identificador fijo para que el frontend sepa qué pasó (ej. 'DUPLICADO')
//  - estado: código HTTP (422 = datos inválidos, 409 = conflicto/duplicado, 500 = error del servidor)
//  - campos: qué campo del formulario tiene el problema (index.html los muestra entre paréntesis)
//  - extra: información adicional que se agrega a la respuesta (ej. codigoExistente)
export class ErrorNegocio extends Error {
  constructor(
    public codigo: string,
    mensaje: string,
    public estado = 400,
    public campos?: Record<string, string>,
    public extra?: Record<string, unknown>,
  ) {
    super(mensaje);
  }
}

// @Catch() sin argumentos = atrapa CUALQUIER error que no se haya manejado en la app.
// Su trabajo es convertir el error en una respuesta JSON con el mismo formato siempre:
//   { codigo, mensaje, campos?, ...extra }  ← lo que lee mostrarMensaje() en index.html
@Catch()
export class FiltroErrores implements ExceptionFilter {
  catch(e: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse(); // objeto de respuesta HTTP (Express)
    // 1) Nuestros errores de negocio: se responde con su estado y datos
    if (e instanceof ErrorNegocio) {
      return res.status(e.estado).json({ codigo: e.codigo, mensaje: e.message, campos: e.campos, ...e.extra });
    }
    // 2) Errores propios de NestJS (ej. 404 ruta no encontrada)
    if (e instanceof HttpException) {
      return res.status(e.getStatus()).json({ codigo: 'HTTP_' + e.getStatus(), mensaje: e.message });
    }
    // 3) Errores de Express al LEER la petición (JSON mal escrito, cuerpo de más de 100 KB).
    //    Traen su propio estado 4xx; sin este caso caían al 500 y parecía un fallo del servidor.
    const estadoExpress = (e as { status?: unknown })?.status;
    if (typeof estadoExpress === 'number' && estadoExpress >= 400 && estadoExpress < 500) {
      const mensaje = estadoExpress === 413 ? 'La petición es demasiado grande' : 'La petición no tiene un formato válido';
      return res.status(estadoExpress).json({ codigo: 'PETICION_INVALIDA', mensaje });
    }
    // 4) PostgreSQL no responde (servicio detenido, sin red): 503 con un mensaje que el usuario entienda.
    //    CU-01 FA-05 y CU-03 FA-06 / CU-10 FA-04 lo muestran tal cual. CU-04 tiene su propio mensaje (ventas.service.ts).
    if (esErrorDeConexion(e)) {
      return res.status(503).json({ codigo: 'BD_NO_DISPONIBLE', mensaje: 'No hay conexión con la base de datos. Intenta de nuevo; si persiste, avisa al administrador.' });
    }
    // 5) Cualquier otro error inesperado: se imprime en la consola del servidor,
    //    pero al usuario solo se le da un mensaje genérico (no se exponen detalles internos)
    console.error(e);
    return res.status(500).json({ codigo: 'ERROR_INTERNO', mensaje: 'Error interno del servidor' });
  }
}
