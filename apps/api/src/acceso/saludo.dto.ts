// POST /acceso/saludo: el cliente se identifica con su huella O con su código de 5 dígitos.
import { IsNotEmpty, IsString, Matches, MaxLength, ValidateIf } from 'class-validator';

export class SaludoDto {
  @ValidateIf((o) => o.codigo === undefined)
  @IsString() @IsNotEmpty() @MaxLength(32768, { message: 'La plantilla de huella es demasiado grande' }) plantillaBase64?: string;
  @ValidateIf((o) => o.codigo !== undefined)
  @Matches(/^\d{5}$/, { message: 'El código debe tener 5 dígitos' }) codigo?: string;
}
