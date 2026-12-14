import { Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, ParseIntPipe, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import axios from 'axios';
import { PrismaService } from '../prisma/prisma.service';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { PublicUser } from '../auth/auth.service';
import { AttendanceAccessService } from './attendance-access.service';
import { AttendanceSyncService } from './attendance-sync.service';
import { AttendanceReportsService } from './attendance-reports.service';
import { AttendanceEnrolmentService } from './attendance-enrolment.service';
import { AttendanceDefaultsService } from './attendance-defaults.service';
import { CreateItineraryDto } from './dto/create-itinerary.dto';
import { UpdateItineraryDto } from './dto/update-itinerary.dto';
import { RegisterCourseDto } from './dto/register-course.dto';
import { UpdateCourseSettingsDto } from './dto/update-course-settings.dto';
import { UpsertGroupRuleDto } from './dto/upsert-group-rule.dto';
import { ReorderCoursesDto } from './dto/reorder-courses.dto';
import { BulkEnrolDto } from './dto/bulk-enrol.dto';
import { CreateConditionalRuleDto } from './dto/create-conditional-rule.dto';

// Mapeo de roles de la app original a los de Moodle Insights: "admin" ->
// admin (alta/baja/reordenar de cursos e itinerarios), "viewer" -> admin +
// limited (consultar, sincronizar, informes, inscripciones). config_viewer
// no entra a este módulo (solo ve Storage, por diseño existente).
@Controller('attendance')
export class AttendanceController {
  constructor(
    private prisma: PrismaService,
    private access: AttendanceAccessService,
    private sync: AttendanceSyncService,
    private reports: AttendanceReportsService,
    private enrolment: AttendanceEnrolmentService,
    private defaults: AttendanceDefaultsService,
  ) {}

  // ───────────────────── Itinerarios ─────────────────────

  @Get('itineraries')
  async listItineraries(@CurrentUser() user: PublicUser) {
    const permitted = await this.access.permittedPlatformIds(user);
    return this.prisma.attendanceItinerary.findMany({
      where: permitted ? { platformId: { in: permitted } } : undefined,
      orderBy: { createdAt: 'asc' },
      include: { _count: { select: { courses: true } } },
    });
  }

  @Post('itineraries')
  @Roles('admin')
  async createItinerary(@Body() dto: CreateItineraryDto) {
    return this.prisma.attendanceItinerary.create({
      data: { ...dto, parentCourseId: dto.parentCourseId ?? 0 },
    });
  }

  @Put('itineraries/:id')
  @Roles('admin')
  async updateItinerary(@Param('id') id: string, @Body() dto: UpdateItineraryDto) {
    return this.prisma.attendanceItinerary.update({ where: { id }, data: dto });
  }

  @Delete('itineraries/:id')
  @Roles('admin')
  async deleteItinerary(@Param('id') id: string) {
    await this.prisma.attendanceCourse.updateMany({ where: { itineraryId: id }, data: { itineraryId: null } });
    await this.prisma.attendanceItinerary.delete({ where: { id } });
    return { ok: true };
  }

  // ───────────────────── Cursos ─────────────────────

  @Get('courses')
  async listCourses(@CurrentUser() user: PublicUser, @Query('itineraryId') itineraryId?: string) {
    const permitted = await this.access.permittedPlatformIds(user);
    return this.prisma.attendanceCourse.findMany({
      where: {
        ...(itineraryId ? { itineraryId } : {}),
        ...(permitted ? { platformId: { in: permitted } } : {}),
      },
      orderBy: { sortOrder: 'asc' },
    });
  }

  @Post('courses/register')
  @Roles('admin')
  async registerCourse(@Body() dto: RegisterCourseDto, @CurrentUser() user: PublicUser) {
    await this.access.assertPlatformAllowed(user, dto.platformId);
    const platform = await this.prisma.platform.findUniqueOrThrow({ where: { id: dto.platformId } });
    const client = this.access.clientFor(platform);

    // Se usa core_course_get_courses (sin filtro) y se busca el id en memoria
    // en vez de core_course_get_courses_by_field: esta última casi nunca está
    // habilitada en los tokens existentes, mientras que la primera ya es la
    // que usan con éxito testConnection/listMoodleCourses en el resto de la app.
    const allCourses: any[] = (await client.call('core_course_get_courses')) || [];
    const moodleCourse = allCourses.find((c) => Number(c.id) === Number(dto.moodleCourseId));
    if (!moodleCourse) throw new NotFoundException('Curso no encontrado en Moodle, o el token no tiene permiso para verlo.');

    let imageSourceUrl: string | null = null;
    const buildFileUrl = (raw: string) => {
      let url = raw;
      if (url.includes('/pluginfile.php') && !url.includes('/webservice/pluginfile.php')) {
        url = url.replace('/pluginfile.php', '/webservice/pluginfile.php');
      }
      return url;
    };
    if (moodleCourse.overviewfiles?.length > 0) {
      imageSourceUrl = buildFileUrl(moodleCourse.overviewfiles[0].fileurl);
    } else if (moodleCourse.summary?.includes('<img')) {
      const match = moodleCourse.summary.match(/src="([^"]+)"/);
      if (match) imageSourceUrl = buildFileUrl(match[1]);
    } else if (moodleCourse.courseimage) {
      imageSourceUrl = buildFileUrl(moodleCourse.courseimage);
    }

    const defaults = await this.defaults.get();
    return this.prisma.attendanceCourse.upsert({
      where: { platformId_moodleCourseId: { platformId: dto.platformId, moodleCourseId: dto.moodleCourseId } },
      create: {
        platformId: dto.platformId,
        moodleCourseId: dto.moodleCourseId,
        shortname: moodleCourse.shortname,
        fullname: moodleCourse.fullname,
        entityName: dto.entityName,
        cif: dto.cif,
        imageSourceUrl,
        startDate: moodleCourse.startdate ? new Date(moodleCourse.startdate * 1000) : null,
        endDate: moodleCourse.enddate ? new Date(moodleCourse.enddate * 1000) : null,
        minMinutes: defaults.defaultMinMinutes,
        globalThreshold: defaults.defaultThresholdPercent,
        itineraryId: dto.itineraryId,
      },
      update: {
        shortname: moodleCourse.shortname,
        fullname: moodleCourse.fullname,
        entityName: dto.entityName,
        cif: dto.cif,
        imageSourceUrl,
        itineraryId: dto.itineraryId,
      },
    });
  }

  @Put('courses/:id/settings')
  @Roles('admin')
  async updateCourseSettings(@Param('id') id: string, @Body() dto: UpdateCourseSettingsDto) {
    return this.prisma.attendanceCourse.update({ where: { id }, data: dto });
  }

  @Put('courses/order')
  @Roles('admin')
  async reorderCourses(@Body() dto: ReorderCoursesDto) {
    await Promise.all(dto.orderedCourseIds.map((id, index) => this.prisma.attendanceCourse.update({ where: { id }, data: { sortOrder: index } })));
    return { ok: true };
  }

  @Delete('courses/:id')
  @Roles('admin')
  async deleteCourse(@Param('id') id: string) {
    await this.prisma.attendanceCourse.delete({ where: { id } });
    return { ok: true };
  }

  // ───────────────────── Reglas de grupo + calendario ─────────────────────

  @Roles('admin', 'limited')
  @Get('courses/:courseId/groups')
  async listMoodleGroups(@Param('courseId') courseId: string, @CurrentUser() user: PublicUser) {
    const course = await this.access.getPlatformForCourse(courseId);
    await this.access.assertPlatformAllowed(user, course.platformId);
    const client = this.access.clientFor(course.platform);
    const groups: any[] = await client.call('core_group_get_course_groups', { courseid: course.moodleCourseId });
    return groups || [];
  }

  @Roles('admin', 'limited')
  @Get('courses/:courseId/group-rules')
  async listGroupRules(@Param('courseId') courseId: string, @CurrentUser() user: PublicUser) {
    const course = await this.access.getPlatformForCourse(courseId);
    await this.access.assertPlatformAllowed(user, course.platformId);
    return this.prisma.attendanceGroupRule.findMany({ where: { courseId } });
  }

  @Roles('admin', 'limited')
  @Put('courses/:courseId/group-rules')
  async upsertGroupRule(@Param('courseId') courseId: string, @Body() dto: UpsertGroupRuleDto, @CurrentUser() user: PublicUser) {
    const course = await this.access.getPlatformForCourse(courseId);
    await this.access.assertPlatformAllowed(user, course.platformId);
    return this.prisma.attendanceGroupRule.upsert({
      where: { courseId_moodleGroupId: { courseId, moodleGroupId: dto.moodleGroupId } },
      create: { courseId, ...dto },
      update: dto,
    });
  }

  @Roles('admin', 'limited')
  @Delete('courses/:courseId/group-rules/:moodleGroupId')
  async deleteGroupRule(@Param('courseId') courseId: string, @Param('moodleGroupId', ParseIntPipe) moodleGroupId: number, @CurrentUser() user: PublicUser) {
    const course = await this.access.getPlatformForCourse(courseId);
    await this.access.assertPlatformAllowed(user, course.platformId);
    await this.prisma.attendanceGroupRule.delete({ where: { courseId_moodleGroupId: { courseId, moodleGroupId } } });
    return { ok: true };
  }

  // ───────────────────── Sincronización ─────────────────────

  @Roles('admin', 'limited')
  @Post('courses/:courseId/sync')
  async syncCourse(@Param('courseId') courseId: string, @CurrentUser() user: PublicUser) {
    return this.sync.syncCourse(courseId, user);
  }

  @Roles('admin', 'limited')
  @Get('courses/:courseId/diagnostics')
  async diagnostics(@Param('courseId') courseId: string, @CurrentUser() user: PublicUser) {
    const course = await this.access.getPlatformForCourse(courseId);
    await this.access.assertPlatformAllowed(user, course.platformId);
    const client = this.access.clientFor(course.platform);

    const probes: [string, string, Record<string, any>][] = [
      ['core_enrol_get_enrolled_users', 'core_enrol_get_enrolled_users', { courseid: course.moodleCourseId }],
      ['core_group_get_course_groups', 'core_group_get_course_groups', { courseid: course.moodleCourseId }],
      ['enrol_manual_enrol_users', 'enrol_manual_enrol_users', { 'enrolments[0][roleid]': 0, 'enrolments[0][userid]': 0, 'enrolments[0][courseid]': 0 }],
      ['enrol_courseapproval_get_instances', 'enrol_courseapproval_get_instances', { courseid: course.moodleCourseId }],
      ['local_wsgetlog_get_logs', 'local_wsgetlog_get_logs', { courseid: course.moodleCourseId, since: 0, until: 0, userid: 0, limit: 1 }],
    ];
    const results: Record<string, { ok: boolean; detail: string }> = {};
    for (const [label, wsfunction, params] of probes) {
      try {
        await client.call(wsfunction, params);
        results[label] = { ok: true, detail: 'Función accesible' };
      } catch (e: any) {
        results[label] = { ok: false, detail: e?.message || 'Error desconocido' };
      }
    }
    return { ok: true, results };
  }

  // ───────────────────── Informes ─────────────────────

  @Roles('admin', 'limited')
  @Get('courses/:courseId/reports/weekly')
  async weeklyReport(
    @Param('courseId') courseId: string,
    @Query('startDate') startDate: string,
    @Query('endDate') endDate: string,
    @Query('groupId') groupId: string | undefined,
    @Query('format') format: string | undefined,
    @CurrentUser() user: PublicUser,
    @Res() res: Response,
  ) {
    const gid = groupId ? Number(groupId) : undefined;
    if (format === 'xlsx') {
      const { buffer, filename } = await this.reports.weeklyExcel(courseId, user, startDate, endDate, gid);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename=${filename}`);
      return res.send(buffer);
    }
    const data = await this.reports.weeklyPreview(courseId, user, startDate, endDate, gid);
    return res.json({ ok: true, data });
  }

  @Roles('admin', 'limited')
  @Get('courses/:courseId/reports/daily')
  async dailyReport(
    @Param('courseId') courseId: string,
    @Query('date') date: string,
    @Query('groupId') groupId: string | undefined,
    @Query('format') format: string | undefined,
    @CurrentUser() user: PublicUser,
    @Res() res: Response,
  ) {
    const gid = groupId ? Number(groupId) : undefined;
    if (format === 'xlsx') {
      const { buffer, filename } = await this.reports.dailyExcel(courseId, user, date, gid);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename=${filename}`);
      return res.send(buffer);
    }
    const data = await this.reports.dailyPreview(courseId, user, date, gid);
    return res.json({ ok: true, data });
  }

  // ───────────────────── Inscripción masiva/condicional ─────────────────────

  @Roles('admin', 'limited')
  @Get('platforms/:platformId/moodle-courses')
  async moodleCourses(@Param('platformId') platformId: string, @CurrentUser() user: PublicUser) {
    return this.enrolment.listMoodleCourses(platformId, user);
  }

  @Roles('admin', 'limited')
  @Get('platforms/:platformId/moodle-courses/:moodleCourseId/users')
  async moodleEnrolledUsers(@Param('platformId') platformId: string, @Param('moodleCourseId', ParseIntPipe) moodleCourseId: number, @CurrentUser() user: PublicUser) {
    return this.enrolment.listEnrolledUsers(platformId, moodleCourseId, user);
  }

  @Roles('admin', 'limited')
  @Post('platforms/:platformId/bulk-enrol')
  async bulkEnrol(@Param('platformId') platformId: string, @Body() dto: BulkEnrolDto, @CurrentUser() user: PublicUser) {
    return this.enrolment.bulkEnrol(platformId, dto, user);
  }

  @Roles('admin', 'limited')
  @Get('platforms/:platformId/conditional-rules/:moodleCourseId')
  async conditionalRules(@Param('platformId') platformId: string, @Param('moodleCourseId', ParseIntPipe) moodleCourseId: number, @CurrentUser() user: PublicUser) {
    return this.enrolment.listConditionalRules(platformId, moodleCourseId, user);
  }

  @Roles('admin', 'limited')
  @Post('platforms/:platformId/conditional-rules')
  async createConditionalRule(@Param('platformId') platformId: string, @Body() dto: CreateConditionalRuleDto, @CurrentUser() user: PublicUser) {
    return this.enrolment.createConditionalRule(platformId, dto, user);
  }

  @Roles('admin', 'limited')
  @Delete('platforms/:platformId/conditional-rules/:instanceId')
  async deleteConditionalRule(@Param('platformId') platformId: string, @Param('instanceId', ParseIntPipe) instanceId: number, @CurrentUser() user: PublicUser) {
    return this.enrolment.deleteConditionalRule(platformId, instanceId, user);
  }

  // ───────────────────── Config global (admin-only) ─────────────────────

  @Roles('admin')
  @Get('defaults')
  async getDefaults() {
    return this.defaults.get();
  }

  @Roles('admin')
  @Put('defaults')
  async updateDefaults(@Body() dto: Record<string, any>) {
    return this.defaults.update(dto);
  }

  // ───────────────────── Proxy de imágenes de curso ─────────────────────
  // A diferencia del original (SSRF: cualquier URL), solo permite proxyar
  // imágenes cuyo host coincida con el `url` de una Platform configurada.
  @Roles('admin', 'limited')
  @Get('image-proxy')
  async proxyImage(@Query('courseId') courseId: string, @CurrentUser() user: PublicUser, @Res() res: Response) {
    const course = await this.access.getPlatformForCourse(courseId);
    await this.access.assertPlatformAllowed(user, course.platformId);
    if (!course.imageSourceUrl) throw new NotFoundException('Este curso no tiene imagen.');

    const platformHost = new URL(course.platform.url).host;
    const imageHost = new URL(course.imageSourceUrl).host;
    if (imageHost !== platformHost) {
      throw new ForbiddenException('La imagen no pertenece a la plataforma configurada.');
    }

    const token = course.platform.attendanceToken || course.platform.token;
    const sep = course.imageSourceUrl.includes('?') ? '&' : '?';
    const finalUrl = course.imageSourceUrl.includes('token=') ? course.imageSourceUrl : `${course.imageSourceUrl}${sep}token=${token}`;

    const response = await axios.get(finalUrl, { responseType: 'arraybuffer', timeout: 8000 });
    res.setHeader('Content-Type', response.headers['content-type'] || 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(response.data);
  }
}
