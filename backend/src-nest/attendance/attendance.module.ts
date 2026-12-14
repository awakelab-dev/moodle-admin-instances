import { Module } from '@nestjs/common';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { UsersModule } from '../users/users.module';
import { SyncModule } from '../sync/sync.module';

// "Asistencia" (Moodle Insights). La copia desde Moodle vive en SyncModule
// (AttendanceSyncService), porque tambien corre dentro de la sincronizacion
// nocturna; aqui solo las lecturas y el disparo manual.
@Module({
  imports: [UsersModule, SyncModule],
  controllers: [AttendanceController],
  providers: [AttendanceService],
})
export class AttendanceModule {}
