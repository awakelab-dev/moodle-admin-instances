import { IsInt, IsOptional } from 'class-validator';

// Regla que matricula automáticamente en `courseId` a quien curse `sourceCourseId`
export class CreateConditionalRuleDto {
  @IsInt()
  courseId: number;

  @IsInt()
  sourceCourseId: number;

  // Rol Moodle a asignar al aplicar la regla; opcional, usa el rol por defecto si falta
  @IsOptional()
  @IsInt()
  roleId?: number;
}
