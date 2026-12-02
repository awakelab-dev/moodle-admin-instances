import { IsString, MinLength } from 'class-validator';

// Body de POST /auth/change-password — cambio de la propia contraseña por
// el usuario ya autenticado (no requiere rol admin).
export class ChangePasswordDto {
  @IsString()
  @MinLength(1)
  currentPassword: string;

  @IsString()
  @MinLength(8)
  newPassword: string;
}
