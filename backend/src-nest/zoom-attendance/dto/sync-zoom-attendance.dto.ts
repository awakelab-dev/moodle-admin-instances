import { IsBoolean, IsOptional } from 'class-validator';

// full = borrar la asistencia guardada de la plataforma y traerla entera de
// nuevo (por si en Moodle se rehizo el informe de alguna sesion pasada).
export class SyncZoomAttendanceDto {
  @IsOptional()
  @IsBoolean()
  full?: boolean;
}
