// DTO de POST /auth/login (CU-01). FA-01: si falta un dato no se consulta la base de datos.
// Ojo con el orden: los decoradores se aplican de ABAJO hacia ARRIBA y main.ts muestra el primer error que falla.
// Por eso la regla principal (IsString/IsNotEmpty) va pegada a la propiedad y MaxLength arriba.
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class LoginDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @MaxLength(40, { message: 'Usuario o contraseña incorrectos.' })
  @IsNotEmpty({ message: 'Ingrese su usuario y su contraseña.' })
  @IsString({ message: 'Ingrese su usuario y su contraseña.' })
  usuario: string;

  // La contraseña NO se recorta: un espacio al inicio o al final es parte de ella.
  @MaxLength(200, { message: 'Usuario o contraseña incorrectos.' })
  @IsNotEmpty({ message: 'Ingrese su usuario y su contraseña.' })
  @IsString({ message: 'Ingrese su usuario y su contraseña.' })
  contrasena: string;
}
