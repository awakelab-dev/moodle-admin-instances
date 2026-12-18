import { ArrayMinSize, IsArray, IsInt, IsOptional } from 'class-validator';

// Matricula en bloque a un conjunto de usuarios en un curso destino
export class BulkEnrolDto {
  @IsInt()
  destCourseId: number;

  @IsArray()
  @ArrayMinSize(1)
  @IsInt({ each: true })
  userIds: number[];

  // Rol Moodle a asignar; si no se indica se usa el rol por defecto del servicio
  @IsOptional()
  @IsInt()
  roleId?: number;

  // Curso de origen, usado para copiar/derivar la matrícula (p.ej. reglas condicionales)
  @IsOptional()
  @IsInt()
  sourceCourseId?: number;

  // Si es true, dispara el envío del mensaje de bienvenida de Moodle al matricular
  @IsOptional()
  sendWelcomeMessage?: boolean;
}
