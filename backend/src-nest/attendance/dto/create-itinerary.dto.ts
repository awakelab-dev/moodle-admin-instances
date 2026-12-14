import { IsInt, IsOptional, IsString, MinLength } from 'class-validator';

export class CreateItineraryDto {
  @IsString()
  @MinLength(1)
  name: string;

  @IsString()
  platformId: string;

  @IsOptional()
  @IsInt()
  parentCourseId?: number;

  @IsOptional()
  @IsString()
  entityName?: string;

  @IsOptional()
  @IsString()
  cif?: string;
}
