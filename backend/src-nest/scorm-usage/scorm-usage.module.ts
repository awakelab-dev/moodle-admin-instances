import { Module } from '@nestjs/common';
import { ScormUsageService } from './scorm-usage.service';
import { ScormUsageController } from './scorm-usage.controller';

// Informe global de uso SCORM por alumno — aparte del módulo `scorm/`
// (ese es el optimizador/alojador de paquetes SCORM subidos, no tiene
// datos de acceso de alumnos).
@Module({
  controllers: [ScormUsageController],
  providers: [ScormUsageService],
})
export class ScormUsageModule {}
