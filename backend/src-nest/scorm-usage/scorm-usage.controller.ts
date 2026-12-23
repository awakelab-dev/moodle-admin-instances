import { Controller, Get, Param } from '@nestjs/common';
import { Roles } from '../common/decorators/roles.decorator';
import { ScormUsageService } from './scorm-usage.service';

// Informe de acceso tipo SCORM (Storage → Informe de uso SCORM). Solo
// lectura de datos ya sincronizados — mismos roles que el resto de Storage
// (admin y config_viewer, p. ej. Antonio).
@Controller('scorm-usage')
export class ScormUsageController {
  constructor(private scormUsageService: ScormUsageService) {}

  @Get('platforms/:platformId')
  @Roles('admin', 'config_viewer')
  getPlatformUsage(@Param('platformId') platformId: string) {
    return this.scormUsageService.getPlatformUsage(platformId);
  }
}
