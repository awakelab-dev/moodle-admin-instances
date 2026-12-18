import { IsInt, IsOptional, IsString } from 'class-validator';

// Actualización parcial de un itinerario existente (todos los campos opcionales)
export class UpdateItineraryDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  platformId?: string;

  // Curso Moodle "padre" usado para sincronizar el orden de los cursos del itinerario
  @IsOptional()
  @IsInt()
  parentCourseId?: number;

  // Entidad/empresa cliente asociada, usada en informes y filtros
  @IsOptional()
  @IsString()
  entityName?: string;

  // CIF de la entidad, opcional, usado en exportaciones/informes
  @IsOptional()
  @IsString()
  cif?: string;
}
