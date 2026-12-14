import { IsArray, IsInt, IsISO8601, IsOptional, IsString, Max, Min } from 'class-validator';

// Las reglas de asistencia se asocian por `moodleGroupId` (cambio
// intencionado respecto a la app original, que asociaba por nombre de
// grupo: eso rompía si alguien renombraba el grupo en Moodle).
export class UpsertGroupRuleDto {
  @IsInt()
  moodleGroupId: number;

  @IsString()
  groupName: string;

  @IsISO8601()
  startDate: string;

  @IsISO8601()
  endDate: string;

  @IsString()
  scheduleTime: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  holidays?: string[];

  @IsInt()
  @Min(1)
  minMinutesPerDay: number;

  @IsInt()
  @Min(0)
  @Max(100)
  globalAttendancePercent: number;
}
