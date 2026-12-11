// DTO (Data Transfer Object): describe la forma que DEBE tener el JSON que envía index.html.
// Los decoradores de class-validator (@IsString, @Matches…) son las reglas de validación.
// ValidationPipe (main.ts) las revisa ANTES de llegar al controlador. Si alguna falla, se responde
// 422 con el mensaje de cada campo y el servicio nunca se ejecuta.
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsEmail, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateNested, IsDateString } from 'class-validator';

// Quita espacios, paréntesis, puntos y guiones: "(644) 123-4567" → "6441234567".
// Se usa con @Transform para limpiar el teléfono antes de validarlo.
const soloDigitos = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.replace(/[\s().-]/g, '') : value);

// Correo opcional: sin espacios alrededor, y vacío = sin correo (null).
export const correoOpcional = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);

// Corresponde a datosCliente.contactoEmergencia en index.html
export class ContactoEmergenciaDto {
  @IsString() @IsNotEmpty() @MaxLength(120) nombre: string;
  @Transform(soloDigitos)
  @Matches(/^\d{10}$/, { message: 'El teléfono debe tener 10 dígitos' }) telefono: string;
  @IsOptional() @IsString() @MaxLength(40) parentesco?: string;
}

// Dedos con la numeración estándar ANSI/NIST: 1–5 mano derecha (pulgar → meñique), 6–10 mano izquierda.
// En el alta son obligatorios los dos índices; los demás dedos son opcionales.
export const DEDO_INDICE_DERECHO = 2;
export const DEDO_INDICE_IZQUIERDO = 7;
export const NOMBRES_DEDOS: Record<number, string> = {
  1: 'Pulgar derecho', 2: 'Índice derecho', 3: 'Medio derecho', 4: 'Anular derecho', 5: 'Meñique derecho',
  6: 'Pulgar izquierdo', 7: 'Índice izquierdo', 8: 'Medio izquierdo', 9: 'Anular izquierdo', 10: 'Meñique izquierdo',
};

// Una huella capturada (la arma la pantalla de clientes a partir del lector)
export class HuellaDto {
  @IsInt() @Min(1) @Max(10) dedo: number; // 1 a 10
  /** Plantilla en base64. Con el lector real serán minucias (unos cientos de bytes). */
  // El lector de prueba de la laptop manda las imágenes de 3 toques de 80×64 (~20 000 caracteres);
  // 32768 deja margen y evita que alguien mande megabytes que luego se descifran y comparan contra todas las huellas.
  @IsString() @IsNotEmpty() @MaxLength(32768, { message: 'La plantilla de huella es demasiado grande' }) plantillaBase64: string;
  // Aquí solo se valida el rango; la calidad mínima aceptada se revisa en clientes.service.ts (FA-02)
  @IsInt() @Min(0) @Max(100) calidad: number;
}

// POST /clientes/identificar: huella recién capturada para buscar a qué cliente pertenece (CU-04, "Buscar por huella")
export class IdentificarHuellaDto {
  @IsString() @IsNotEmpty() @MaxLength(32768, { message: 'La plantilla de huella es demasiado grande' }) plantillaBase64: string;
}

// Objeto principal que recibe POST /api/v1/clientes.
// El "?" marca un campo opcional (siempre va junto con @IsOptional).
export class RegistrarClienteDto {
  @IsString() @IsNotEmpty() @MaxLength(80) nombres: string;
  @IsString() @IsNotEmpty() @MaxLength(60) apellidoPaterno: string;
  @IsOptional() @IsString() @MaxLength(60) apellidoMaterno?: string;
  @IsDateString({}, { message: 'La fecha de nacimiento debe tener formato AAAA-MM-DD' }) fechaNacimiento: string;
  @IsIn(['F', 'M', 'O'], { message: 'El sexo debe ser F, M u O' }) sexo: 'F' | 'M' | 'O';
  @Transform(soloDigitos)
  @Matches(/^\d{10}$/, { message: 'El teléfono debe tener 10 dígitos' }) telefono: string;
  @IsOptional() @Transform(correoOpcional) @IsEmail({}, { message: 'Correo con formato inválido' }) correo?: string | null;
  // @ValidateNested + @Type: valida también el objeto interno usando su propio DTO
  @ValidateNested() @Type(() => ContactoEmergenciaDto) contactoEmergencia: ContactoEmergenciaDto;
  @IsOptional() @IsString() @MaxLength(250) observacionesAcceso?: string;
  // Huellas del alta: los dos índices obligatorios + dedos opcionales. Sin huellas = "Registrar sin huella" (FA-08).
  @IsOptional() @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => HuellaDto) huellas?: HuellaDto[];
}
