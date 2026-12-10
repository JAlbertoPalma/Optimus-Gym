// DTOs del CU-10 Generar reporte de ventas (parámetros de la URL, los valida ValidationPipe de main.ts).
// Las fechas se reciben como texto y las revisa resolverPeriodo() (calculos-reporte.ts), que da los mensajes de FA-02 y FA-03.
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { METODOS_PAGO, MetodoPago } from '../ventas/registrar-venta.dto';
import { PERIODOS, Periodo } from './calculos-reporte';

export class FiltroReporteDto {
  @IsOptional() @IsIn(PERIODOS, { message: 'Periodo no válido' }) periodo?: Periodo;
  @IsOptional() @IsString() @MaxLength(10) desde?: string;
  @IsOptional() @IsString() @MaxLength(10) hasta?: string;
  /** SF-02: solo las ventas de este plan. */
  @IsOptional() @Type(() => Number) @IsInt({ message: 'Plan no válido' }) @Min(1, { message: 'Plan no válido' }) idTipo?: number;
  /** SF-02: solo las ventas con este método de pago. */
  @IsOptional() @IsIn(METODOS_PAGO, { message: 'Método de pago no válido' }) metodo?: MetodoPago;
}

/** SF-03: detalle paginado (20 por página). */
export class FiltroDetalleDto extends FiltroReporteDto {
  @IsOptional() @Type(() => Number) @IsInt({ message: 'Página no válida' }) @Min(1, { message: 'Página no válida' }) @Max(100_000) pagina?: number;
}
