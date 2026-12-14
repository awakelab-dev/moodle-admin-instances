import { IsInt, IsOptional, IsString } from 'class-validator';

export class RegisterCourseDto {
  @IsString()
  platformId: string;

  @IsInt()
  moodleCourseId: number;

  @IsOptional()
  @IsString()
  entityName?: string;

  @IsOptional()
  @IsString()
  cif?: string;

  @IsOptional()
  @IsString()
  itineraryId?: string;
}
