import { Module } from '@nestjs/common';
import { SecurityService } from './security.service';
import { SecurityController } from './security.controller';
import { SecurityPluginController } from './security-plugin.controller';
import { SecurityApiKeyGuard } from './guards/security-api-key.guard';

// Agrupa el panel de administración y la ruta que llama el plugin report_accessaudit
@Module({
  controllers: [SecurityController, SecurityPluginController],
  providers: [SecurityService, SecurityApiKeyGuard],
})
export class SecurityModule {}
