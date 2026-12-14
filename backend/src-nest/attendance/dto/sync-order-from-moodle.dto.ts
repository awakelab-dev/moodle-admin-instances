import { IsInt, IsOptional, IsString, Min } from 'class-validator';

export class SyncOrderFromMoodleDto {
  @IsInt()
  @Min(1)
  parentMoodleCourseId: number;

  @IsOptional()
  @IsString()
  itineraryId?: string;
}
