import { IsInt, IsOptional, IsString } from 'class-validator';

// Da de alta un curso Moodle existente en el módulo de Control de Asistencia
export class RegisterCourseDto {
  @IsString()
  platformId: string;

  @IsInt()
  moodleCourseId: number;

  // Entidad/empresa cliente asociada, usada en informes y filtros
  @IsOptional()
  @IsString()
  entityName?: string;

  // CIF de la entidad, opcional, usado en exportaciones/informes
  @IsOptional()
  @IsString()
  cif?: string;

  // Itinerario al que se asigna el curso al registrarlo
  @IsOptional()
  @IsString()
  itineraryId?: string;
}
