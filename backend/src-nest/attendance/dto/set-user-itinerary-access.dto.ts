import { ArrayMinSize, IsArray, IsString } from 'class-validator';

// Lista completa de itinerarios asignados a un usuario "attendance_user"
// (reemplaza el conjunto anterior por completo — ver
// AttendanceAccessService.setUserItineraryAccess). Vacía es válida: un
// usuario puede quedarse temporalmente sin ningún itinerario asignado.
export class SetUserItineraryAccessDto {
  @IsArray()
  @ArrayMinSize(0)
  @IsString({ each: true })
  itineraryIds: string[];
}
