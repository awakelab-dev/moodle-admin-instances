import { Module } from '@nestjs/common';
import { ZoomAttendanceController } from './zoom-attendance.controller';
import { ZoomAttendanceService } from './zoom-attendance.service';
import { UsersModule } from '../users/users.module';
import { SyncModule } from '../sync/sync.module';

// "Asistencia Zoom" (Moodle Insights). La copia desde Moodle vive en SyncModule
// (ZoomAttendanceSyncService), porque tambien corre dentro de la sincronizacion
// nocturna; aqui solo las lecturas y el disparo manual.
@Module({
  imports: [UsersModule, SyncModule],
  controllers: [ZoomAttendanceController],
  providers: [ZoomAttendanceService],
})
export class ZoomAttendanceModule {}
