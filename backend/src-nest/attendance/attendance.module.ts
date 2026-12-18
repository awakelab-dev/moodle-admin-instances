import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module';
import { AttendanceController } from './attendance.controller';
import { AttendanceAccessService } from './attendance-access.service';
import { AttendanceSyncService } from './attendance-sync.service';
import { AttendanceReportsService } from './attendance-reports.service';
import { AttendanceEnrolmentService } from './attendance-enrolment.service';
import { AttendanceDefaultsService } from './attendance-defaults.service';

// Módulo de Control Asistencia: agrupa el controller y los servicios que
// gestionan accesos, sincronización, informes, inscripción masiva y valores
// por defecto; depende de UsersModule para resolver permisos por rol.
@Module({
  imports: [UsersModule],
  controllers: [AttendanceController],
  providers: [AttendanceAccessService, AttendanceSyncService, AttendanceReportsService, AttendanceEnrolmentService, AttendanceDefaultsService],
})
export class AttendanceModule {}
