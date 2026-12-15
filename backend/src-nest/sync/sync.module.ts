import { Module } from '@nestjs/common';
import { SyncController } from './sync.controller';
import { SyncService } from './sync.service';
import { SyncProgressService } from './sync-progress.service';
import { CoursesSyncService } from './courses-sync.service';
import { ZoomAttendanceSyncService } from './zoom-attendance-sync.service';

/**
 * Agrupa todo lo relacionado con la sincronización de plataformas Moodle:
 * el controlador HTTP, el servicio que orquesta la sincronización completa
 * (storage + "Cursos y Alumnos" + asistencia de Zoom, como una sola
 * operación) y el servicio de progreso compartido que las fases actualizan.
 */
@Module({
  controllers: [SyncController],
  providers: [SyncService, SyncProgressService, CoursesSyncService, ZoomAttendanceSyncService],
  exports: [SyncProgressService, SyncService, CoursesSyncService, ZoomAttendanceSyncService],
})
export class SyncModule {}
