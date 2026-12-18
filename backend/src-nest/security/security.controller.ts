import { Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { SecurityService } from './security.service';
import { Roles } from '../common/decorators/roles.decorator';

// Panel "Seguridad" (Moodle Insights, solo superadmin) — ver
// security-plugin.controller.ts para las rutas que llama el plugin
// report_accessaudit.
@Controller('security')
@Roles('admin')
export class SecurityController {
  constructor(private security: SecurityService) {}

  // Lista los patrones sospechosos, con filtros opcionales por plataforma/riesgo
  @Get('patterns')
  listPatterns(@Query('platformId') platformId?: string, @Query('riskLevel') riskLevel?: string) {
    return this.security.listPatterns({ platformId, riskLevel });
  }

  // Emite una nueva API key para que el plugin de esa plataforma pueda reportar
  @Post('platforms/:platformId/api-key')
  generateApiKey(@Param('platformId') platformId: string) {
    return this.security.generateApiKey(platformId);
  }

  // Invalida la API key actual (el plugin dejará de poder reportar hasta que se regenere)
  @Delete('platforms/:platformId/api-key')
  revokeApiKey(@Param('platformId') platformId: string) {
    return this.security.revokeApiKey(platformId);
  }
}
