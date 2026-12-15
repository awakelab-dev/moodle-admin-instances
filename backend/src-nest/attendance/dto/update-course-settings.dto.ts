import { IsArray, IsInt, IsOptional, IsString, Min } from 'class-validator';

export class UpdateCourseSettingsDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  minMinutes?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  globalThreshold?: number;

  @IsOptional()
  @IsString()
  totalHours?: string;

  @IsOptional()
  @IsString()
  scheduleTime?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  holidays?: string[];
}
