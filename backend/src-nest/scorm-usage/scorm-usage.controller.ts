import { Controller, Get, Param, Query } from '@nestjs/common';
import { Roles } from '../common/decorators/roles.decorator';
import { ScormUsageService } from './scorm-usage.service';

// Convierte un parámetro de URL en segundos unix, o undefined si no es válido.
function toSeconds(value?: string): number | undefined {
  const n = Number(value);
  return value !== undefined && value !== '' && Number.isFinite(n) ? Math.floor(n) : undefined;
}

// Informe de primer acceso al SCORM (Storage → Informe de uso SCORM). Solo
// lectura — mismos roles que el resto de Storage (admin y config_viewer,
// p. ej. Antonio). Rango de primer acceso con ?from=&to= en segundos unix.
@Controller('scorm-usage')
export class ScormUsageController {
  constructor(private scormUsageService: ScormUsageService) {}

  @Get('platforms/:platformId')
  @Roles('admin', 'config_viewer')
  getPlatformUsage(
    @Param('platformId') platformId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.scormUsageService.getPlatformUsage(platformId, toSeconds(from), toSeconds(to));
  }
}
