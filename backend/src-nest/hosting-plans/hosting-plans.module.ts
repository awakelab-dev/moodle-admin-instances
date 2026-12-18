import { Module } from '@nestjs/common';
import { HostingPlansService } from './hosting-plans.service';
import { HostingPlansController } from './hosting-plans.controller';

// Exporta HostingPlansService porque PlatformsService lo necesita para
// validar/calcular precios asociados al plan de cada plataforma.
@Module({
  controllers: [HostingPlansController],
  providers: [HostingPlansService],
  exports: [HostingPlansService],
})
export class HostingPlansModule {}
