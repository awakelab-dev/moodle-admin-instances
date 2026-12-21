import { IsArray, IsInt, IsOptional, IsString, Min } from 'class-validator';

// Actualización parcial de la configuración de asistencia de un curso (todos los campos opcionales)
export class UpdateCourseSettingsDto {
  // Minutos mínimos de conexión diaria para contar el día como asistido
  @IsOptional()
  @IsInt()
  @Min(1)
  minMinutes?: number;

  // Porcentaje mínimo global de asistencia exigido (0-100 implícito por lógica de negocio)
  @IsOptional()
  @IsInt()
  @Min(0)
  globalThreshold?: number;

  @IsOptional()
  @IsString()
  totalHours?: string;

  // Hora del día (formato libre, interpretada por el servicio) usada como corte para los cálculos diarios
  @IsOptional()
  @IsString()
  scheduleTime?: string;

  // Fechas (ISO) excluidas del cálculo de asistencia por ser festivos
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  holidays?: string[];

  // Mueve el curso a otro itinerario sin borrarlo (conserva reglas de grupo
  // y resultados de asistencia ya sincronizados) — cadena vacía = quitarlo
  // del itinerario actual, ver AttendanceController.updateCourseSettings.
  @IsOptional()
  @IsString()
  itineraryId?: string;
}
