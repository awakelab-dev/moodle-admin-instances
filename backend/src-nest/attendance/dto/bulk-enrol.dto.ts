import { ArrayMinSize, IsArray, IsInt, IsOptional } from 'class-validator';

export class BulkEnrolDto {
  @IsInt()
  destCourseId: number;

  @IsArray()
  @ArrayMinSize(1)
  @IsInt({ each: true })
  userIds: number[];

  @IsOptional()
  @IsInt()
  roleId?: number;

  @IsOptional()
  @IsInt()
  sourceCourseId?: number;

  @IsOptional()
  sendWelcomeMessage?: boolean;
}
