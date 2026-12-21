import { Controller, Get, Param } from '@nestjs/common';
import { ScormUsageService } from './scorm-usage.service';

// Informe de acceso tipo SCORM (Storage → Informe de uso SCORM). Solo
// lectura de datos ya sincronizados — no tiene endpoint de sincronización
// propio, abierto a cualquier rol autenticado (incluye config_viewer, p. ej.
// Antonio).
@Controller('scorm-usage')
export class ScormUsageController {
  constructor(private scormUsageService: ScormUsageService) {}

  @Get('platforms/:platformId')
  getPlatformUsage(@Param('platformId') platformId: string) {
    return this.scormUsageService.getPlatformUsage(platformId);
  }
}
