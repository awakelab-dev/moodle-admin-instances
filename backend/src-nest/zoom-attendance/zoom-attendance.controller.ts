import { Body, Controller, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { ZoomAttendanceService } from './zoom-attendance.service';
import { SyncZoomAttendanceDto } from './dto/sync-zoom-attendance.dto';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { PublicUser } from '../auth/auth.service';

// "Asistencia" (Moodle Insights): sesiones de Zoom y quien estuvo conectado,
// copiadas de cada Moodle por ZoomAttendanceSyncService. Lectura para admin y
// "limited" (filtrado por plataformas permitidas en el servicio); lanzar una
// sincronizacion es solo de superadmin, igual que en el resto de la app.
@Controller('zoom-attendance')
@Roles('admin', 'limited')
export class ZoomAttendanceController {
  constructor(private attendance: ZoomAttendanceService) {}

  @Get('platforms')
  platforms(@CurrentUser() currentUser: PublicUser) {
    return this.attendance.listPlatforms(currentUser);
  }

  @Get('platforms/:platformId/courses')
  courses(
    @CurrentUser() currentUser: PublicUser,
    @Param('platformId') platformId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.attendance.listCourses(currentUser, platformId, from, to);
  }

  @Get('platforms/:platformId/courses/:courseId')
  course(
    @CurrentUser() currentUser: PublicUser,
    @Param('platformId') platformId: string,
    @Param('courseId', ParseIntPipe) courseId: number,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.attendance.getCourseAttendance(currentUser, platformId, courseId, from, to);
  }

  @Get('sessions/:sessionId')
  session(@CurrentUser() currentUser: PublicUser, @Param('sessionId') sessionId: string) {
    return this.attendance.getSession(currentUser, sessionId);
  }

  @Post('platforms/:platformId/sync')
  @Roles('admin')
  sync(@Param('platformId') platformId: string, @Body() body: SyncZoomAttendanceDto) {
    return this.attendance.syncPlatform(platformId, Boolean(body?.full));
  }
}
