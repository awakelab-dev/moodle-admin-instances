import { ArrayMinSize, IsArray, IsString } from 'class-validator';

// Define el nuevo orden de visualización de los cursos (lista completa de IDs en el orden deseado)
export class ReorderCoursesDto {
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  orderedCourseIds: string[];
}
