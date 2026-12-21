import { Module } from '@nestjs/common';
import { InfraDbSizeService } from './infra-db-size.service';
import { InfraDbSizeController } from './infra-db-size.controller';

@Module({
  controllers: [InfraDbSizeController],
  providers: [InfraDbSizeService],
})
export class InfraDbSizeModule {}
