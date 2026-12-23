import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { APP_GUARD } from '@nestjs/core';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { PlatformsModule } from './platforms/platforms.module';
import { SyncModule } from './sync/sync.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { UsersModule } from './users/users.module';
import { NotificationsModule } from './notifications/notifications.module';
import { ScormModule } from './scorm/scorm.module';
import { ScormUsageModule } from './scorm-usage/scorm-usage.module';
import { SecurityModule } from './security/security.module';
import { HostingPlansModule } from './hosting-plans/hosting-plans.module';
import { AttendanceModule } from './attendance/attendance.module';
import { ZoomAttendanceModule } from './zoom-attendance/zoom-attendance.module';
import { ExternalApiModule } from './external-api/external-api.module';
import { InfraDbSizeModule } from './infra-db-size/infra-db-size.module';
import { AuroraModule } from './aurora/aurora.module';
import { AuthGuard } from './common/guards/auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { AppController } from './app.controller';

// Módulo raíz: importa todos los módulos de dominio (auth, plataformas,
// sincronización, dashboard) y registra AuthGuard/RolesGuard como guards
// globales (APP_GUARD), por lo que se aplican a toda ruta salvo que se
// marque explícitamente @Public() (ver common/decorators/public.decorator).
// El orden importa: AuthGuard corre antes que RolesGuard porque este último
// necesita que request.user ya esté poblado.
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    PrismaModule,
    AuthModule,
    PlatformsModule,
    SyncModule,
    DashboardModule,
    UsersModule,
    NotificationsModule,
    ScormModule,
    ScormUsageModule,
    SecurityModule,
    HostingPlansModule,
    AttendanceModule,
    ZoomAttendanceModule,
    ExternalApiModule,
    AuroraModule,
    InfraDbSizeModule,
  ],
  controllers: [AppController],
  providers: [
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
