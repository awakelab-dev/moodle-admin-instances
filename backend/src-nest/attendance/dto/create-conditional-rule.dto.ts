import { IsInt, IsOptional } from 'class-validator';

export class CreateConditionalRuleDto {
  @IsInt()
  courseId: number;

  @IsInt()
  sourceCourseId: number;

  @IsOptional()
  @IsInt()
  roleId?: number;
}
