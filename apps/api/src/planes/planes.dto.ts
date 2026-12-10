// DTOs del CU-03 Administrar membresías (los valida ValidationPipe de main.ts).
// FA-01 (faltan datos) y FA-02 (valores no válidos): el error se devuelve por campo, para mostrarlo debajo de él.
//
// Ojo con el orden: los decoradores se aplican de ABAJO hacia ARRIBA y main.ts muestra el PRIMER error.
// Por eso, en cada campo, la regla más básica (¿viene?, ¿es número?) va pegada a la propiedad y los límites arriba.
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsDefined, IsIn, IsInt, IsNumber, IsOptional, IsString,
  Max, MaxLength, Min, MinLength, ValidateIf,
} from 'class-validator';

const OBLIGATORIO = 'Complete todos los campos obligatorios antes de continuar.';
const MSG_DURACION = 'La duración debe ser un número entero de días mayor que cero.';
const MSG_PRECIO = 'El precio debe ser mayor que cero.';
const MSG_DIAS = 'Seleccione al menos un día de venta.';
const recortar = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
// '' en detalles = sin detalles
const vacioANull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);
// Días ordenados: [5,1,3] y [1,3,5] son lo mismo (así "sin cambios" se detecta bien)
const ordenar = ({ value }: { value: unknown }) => (Array.isArray(value) ? [...value].sort((a, b) => a - b) : value);

/** Campos del plan con sus reglas (RE-04). Alta: todos obligatorios salvo detalles y días del mes. */
export class CrearPlanDto {
  @Transform(recortar)
  @MaxLength(60, { message: 'El nombre admite máximo 60 caracteres.' })
  @MinLength(1, { message: OBLIGATORIO })
  @IsString({ message: OBLIGATORIO })
  @IsDefined({ message: OBLIGATORIO })
  nombre: string;

  @Max(3650, { message: 'La duración máxima es de 3650 días.' })
  @Min(1, { message: MSG_DURACION })
  @IsInt({ message: MSG_DURACION })
  @IsDefined({ message: OBLIGATORIO })
  duracionDias: number;

  @Max(999_999.99, { message: 'El precio máximo es de $999,999.99.' })
  @Min(0.01, { message: MSG_PRECIO })
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'El precio debe ser un importe con máximo dos decimales.' })
  @IsDefined({ message: OBLIGATORIO })
  precio: number;

  /** Días de la semana en que se vende: 1 = lunes … 7 = domingo. Al menos uno. */
  @Transform(ordenar)
  @Max(7, { each: true, message: 'Día de venta no válido.' })
  @Min(1, { each: true, message: 'Día de venta no válido.' })
  @IsInt({ each: true, message: 'Día de venta no válido.' })
  @ArrayUnique({ message: 'Días de venta repetidos.' })
  @ArrayMinSize(1, { message: MSG_DIAS })
  @IsArray({ message: MSG_DIAS })
  @IsDefined({ message: MSG_DIAS })
  diasSemana: number[];

  /** Opcional: días del MES en que se vende (ej. [1, 15]); null o vacío = todos. Conserva la regla de la migración 0005. */
  @Transform(ordenar)
  @Max(31, { each: true, message: 'Día del mes no válido.' })
  @Min(1, { each: true, message: 'Día del mes no válido.' })
  @IsInt({ each: true, message: 'Día del mes no válido.' })
  @ArrayUnique({ message: 'Días del mes repetidos.' })
  @ArrayMaxSize(31)
  @IsArray({ message: 'Días del mes no válidos.' })
  @IsOptional()
  diasMes?: number[] | null;

  @Transform(vacioANull)
  @MaxLength(250, { message: 'Los detalles admiten máximo 250 caracteres.' })
  @IsString()
  @ValidateIf((_, v) => v !== null)
  @IsOptional()
  detalles?: string | null;
}

/** SF-02: solo se envía lo que cambia. "confirmado" responde al aviso de FA-08 (membresías vigentes). */
export class EditarPlanDto {
  @Transform(recortar)
  @MaxLength(60, { message: 'El nombre admite máximo 60 caracteres.' })
  @MinLength(1, { message: OBLIGATORIO })
  @IsString({ message: OBLIGATORIO })
  @IsOptional()
  nombre?: string;

  @Max(3650, { message: 'La duración máxima es de 3650 días.' })
  @Min(1, { message: MSG_DURACION })
  @IsInt({ message: MSG_DURACION })
  @IsOptional()
  duracionDias?: number;

  @Max(999_999.99, { message: 'El precio máximo es de $999,999.99.' })
  @Min(0.01, { message: MSG_PRECIO })
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'El precio debe ser un importe con máximo dos decimales.' })
  @IsOptional()
  precio?: number;

  @Transform(ordenar)
  @Max(7, { each: true, message: 'Día de venta no válido.' })
  @Min(1, { each: true, message: 'Día de venta no válido.' })
  @IsInt({ each: true, message: 'Día de venta no válido.' })
  @ArrayUnique({ message: 'Días de venta repetidos.' })
  @ArrayMinSize(1, { message: MSG_DIAS })
  @IsArray({ message: MSG_DIAS })
  @IsOptional()
  diasSemana?: number[];

  @Transform(ordenar)
  @Max(31, { each: true, message: 'Día del mes no válido.' })
  @Min(1, { each: true, message: 'Día del mes no válido.' })
  @IsInt({ each: true, message: 'Día del mes no válido.' })
  @ArrayUnique({ message: 'Días del mes repetidos.' })
  @ArrayMaxSize(31)
  @IsArray({ message: 'Días del mes no válidos.' })
  @IsOptional()
  diasMes?: number[] | null;

  @Transform(vacioANull)
  @MaxLength(250, { message: 'Los detalles admiten máximo 250 caracteres.' })
  @IsString()
  @ValidateIf((_, v) => v !== null)
  @IsOptional()
  detalles?: string | null;

  @IsBoolean() @IsOptional() confirmado?: boolean;
}

/** SF-03 / FA-04: "confirmado" responde al aviso de que es el único plan activo. */
export class ConfirmacionDto {
  @IsBoolean() @IsOptional() confirmado?: boolean;
}

/** SF-01: búsqueda y filtro de estado del catálogo. */
export class FiltroPlanesDto {
  @Transform(recortar) @MaxLength(60) @IsString() @IsOptional() q?: string;
  @IsIn(['TODOS', 'ACTIVOS', 'INACTIVOS'], { message: 'Estado no válido' }) @IsOptional() estado?: 'TODOS' | 'ACTIVOS' | 'INACTIVOS';
}

export class IdPlanDto {
  @Type(() => Number) @Min(1, { message: 'Plan no válido' }) @IsInt({ message: 'Plan no válido' }) id: number;
}
