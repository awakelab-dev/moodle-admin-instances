import { ArrayMinSize, IsArray, IsString } from 'class-validator';

export class ReorderCoursesDto {
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  orderedCourseIds: string[];
}
