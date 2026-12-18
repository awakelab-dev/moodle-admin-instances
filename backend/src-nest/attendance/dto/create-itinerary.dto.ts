import { IsInt, IsOptional, IsString, MinLength } from 'class-validator';

// Crea un itinerario (agrupación de cursos) dentro de una plataforma Moodle
export class CreateItineraryDto {
  @IsString()
  @MinLength(1)
  name: string;

  @IsString()
  platformId: string;

  // Curso Moodle "padre" que sirve de referencia para sincronizar el orden de los cursos del itinerario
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
