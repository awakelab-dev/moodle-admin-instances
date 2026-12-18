import { IsInt, IsOptional, IsString, Min } from 'class-validator';

// Reordena los cursos de un itinerario según el orden de las secciones del curso padre en Moodle
export class SyncOrderFromMoodleDto {
  @IsInt()
  @Min(1)
  parentMoodleCourseId: number;

  // Si se omite, se usa el itinerario ya asociado al curso padre
  @IsOptional()
  @IsString()
  itineraryId?: string;
}
