import { Module } from '@nestjs/common';
import { ScormService } from './scorm.service';
import { ScormController } from './scorm.controller';
import { ScormContentController } from './scorm-content.controller';

// Agrupa el CRUD de paquetes SCORM (admin) y el proxy de contenido (público)
@Module({
  controllers: [ScormController, ScormContentController],
  providers: [ScormService],
})
export class ScormModule {}
