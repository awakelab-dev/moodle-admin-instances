import { Module } from '@nestjs/common';
import { ApiClientGuard } from './api-client.guard';
import { ApiClientsService } from './api-clients.service';
import { ExternalApiController } from './external-api.controller';
import { ExternalApiService } from './external-api.service';

/** API para sistemas (/api/v1). Ver docs/external-api.md. */
@Module({
  controllers: [ExternalApiController],
  providers: [ApiClientsService, ApiClientGuard, ExternalApiService],
  exports: [ApiClientsService],
})
export class ExternalApiModule {}
