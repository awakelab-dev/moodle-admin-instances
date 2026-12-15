import { IsInt, IsOptional, IsString } from 'class-validator';

export class UpdateItineraryDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  platformId?: string;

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
