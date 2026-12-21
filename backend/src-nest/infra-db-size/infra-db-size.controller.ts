import { Controller, Post, Param } from '@nestjs/common';
import { InfraDbSizeService } from './infra-db-size.service';
import { Roles } from '../common/decorators/roles.decorator';

// Sincroniza bajo demanda el tamaño real de BD de una plataforma contra el
// reader de Aurora (ver InfraDbSizeService). Solo admin: hace una conexión
// de verdad a una réplica compartida con un límite bajo de conexiones.
@Controller('infra-db-size')
export class InfraDbSizeController {
  constructor(private infraDbSizeService: InfraDbSizeService) {}

  @Post('platforms/:platformId/sync')
  @Roles('admin')
  syncPlatformDbSize(@Param('platformId') platformId: string) {
    return this.infraDbSizeService.syncPlatformDbSize(platformId);
  }
}
