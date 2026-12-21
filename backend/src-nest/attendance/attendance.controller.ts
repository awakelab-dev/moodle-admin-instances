import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, ParseIntPipe, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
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
import { SyncOrderFromMoodleDto } from './dto/sync-order-from-moodle.dto';
import { BulkEnrolDto } from './dto/bulk-enrol.dto';
import { CreateConditionalRuleDto } from './dto/create-conditional-rule.dto';
import { SetUserItineraryAccessDto } from './dto/set-user-itinerary-access.dto';
import { AttendanceWriteGuard } from './attendance-write.guard';

// Roles de este módulo (2026-12-18, encargo de Leonardo): además de "admin"
// (superadmin, acceso total a todo Insights) hay dos roles EXCLUSIVOS de
// Control Asistencia, que no ven ninguna otra sección de Insights:
// - attendance_admin: igual que "admin" dentro de este módulo (alta/baja de
//   cursos e itinerarios, reordenar desde Moodle, inscripción, reglas
//   condicionales) + asigna itinerarios a attendance_user.
// - attendance_user: solo ve los itinerarios/cursos que se le asignaron
//   (AttendanceUserItineraryAccess, filtrado en access.permittedItineraryIds/
//   assertCourseAllowed) y puede sincronizar y generar informes, pero no
//   crear/editar/borrar nada ni hacer inscripción masiva/condicional.
// "limited" (rol general de Insights) y config_viewer no entran a este
// módulo — Control Asistencia ya no se activa por el rol general.
// Además del propio host de la plataforma Moodle del curso, el proxy de
// imágenes también admite estos hosts de confianza: servidores de archivos
// propios de Awakelab usados para banners/portadas genéricos de curso (no
// son el Moodle del cliente, así que no llevan token de WS). Cualquier otro
// host sigue bloqueado — el proxy no es un proxy HTTP abierto.
const TRUSTED_IMAGE_HOSTS = ['media.awakelab.world'];

// Controller con todos los endpoints de Control Asistencia; el guard de escritura
// aplica a nivel de clase y los roles por endpoint se afinan con @Roles()
@Controller('attendance')
@UseGuards(AttendanceWriteGuard)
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

  // Lista itinerarios visibles para el usuario; attendance_user solo ve los que tiene asignados
  @Roles('admin', 'attendance_admin', 'attendance_user')
  @Get('itineraries')
  async listItineraries(@CurrentUser() user: PublicUser) {
    const permittedPlatforms = await this.access.permittedPlatformIds(user);
    const permittedItineraries = await this.access.permittedItineraryIds(user);
    return this.prisma.attendanceItinerary.findMany({
      where: {
        ...(permittedPlatforms ? { platformId: { in: permittedPlatforms } } : {}),
        ...(permittedItineraries ? { id: { in: permittedItineraries } } : {}),
      },
      orderBy: { createdAt: 'asc' },
      include: { _count: { select: { courses: true } } },
    });
  }

  // Solo roles admin pueden crear/editar/borrar itinerarios
  @Post('itineraries')
  @Roles('admin', 'attendance_admin')
  async createItinerary(@Body() dto: CreateItineraryDto) {
    return this.prisma.attendanceItinerary.create({
      data: { ...dto, parentCourseId: dto.parentCourseId ?? 0 },
    });
  }

  @Put('itineraries/:id')
  @Roles('admin', 'attendance_admin')
  async updateItinerary(@Param('id') id: string, @Body() dto: UpdateItineraryDto) {
    return this.prisma.attendanceItinerary.update({ where: { id }, data: dto });
  }

  @Delete('itineraries/:id')
  @Roles('admin', 'attendance_admin')
  async deleteItinerary(@Param('id') id: string) {
    // Desvincula los cursos antes de borrar el itinerario para no dejar FKs huérfanas
    await this.prisma.attendanceCourse.updateMany({ where: { itineraryId: id }, data: { itineraryId: null } });
    await this.prisma.attendanceItinerary.delete({ where: { id } });
    return { ok: true };
  }

  // ───────────────────── Cursos ─────────────────────

  // Lista cursos filtrados por itinerario/plataforma según permisos del usuario
  @Roles('admin', 'attendance_admin', 'attendance_user')
  @Get('courses')
  async listCourses(@CurrentUser() user: PublicUser, @Query('itineraryId') itineraryId?: string) {
    if (itineraryId) await this.access.assertItineraryAllowed(user, itineraryId);
    const permittedPlatforms = await this.access.permittedPlatformIds(user);
    const permittedItineraries = await this.access.permittedItineraryIds(user);
    return this.prisma.attendanceCourse.findMany({
      where: {
        ...(itineraryId ? { itineraryId } : permittedItineraries ? { itineraryId: { in: permittedItineraries } } : {}),
        ...(permittedPlatforms ? { platformId: { in: permittedPlatforms } } : {}),
      },
      orderBy: { sortOrder: 'asc' },
    });
  }

  // Registra un curso de Moodle en Control Asistencia, resolviendo su imagen de portada
  @Post('courses/register')
  @Roles('admin', 'attendance_admin')
  async registerCourse(@Body() dto: RegisterCourseDto, @CurrentUser() user: PublicUser) {
    await this.access.assertPlatformAllowed(user, dto.platformId);
    const platform = await this.prisma.platform.findUniqueOrThrow({ where: { id: dto.platformId } });
    const client = this.access.clientFor(platform);

    // Plan preferido: core_course_get_courses_by_field, porque solo esta
    // función devuelve `overviewfiles` (imagen oficial del curso, Plan A de
    // imagen más abajo). Si el token no tiene permiso para ella (como pasa en
    // la mayoría de tokens de sincronización normales), se cae a
    // core_course_get_courses filtrando por id — se pierde la posibilidad del
    // Plan A, pero el registro no falla del todo.
    let moodleCourse: any = null;
    try {
      const resp: any = await client.call('core_course_get_courses_by_field', { field: 'id', value: dto.moodleCourseId });
      moodleCourse = (resp?.courses && resp.courses[0]) || (Array.isArray(resp) ? resp[0] : null);
    } catch {
      // Sin permiso para courses_by_field — se intenta con courses_get_courses más abajo.
    }
    if (!moodleCourse) {
      const allCourses: any[] = (await client.call('core_course_get_courses')) || [];
      moodleCourse = allCourses.find((c) => Number(c.id) === Number(dto.moodleCourseId)) || null;
    }
    if (!moodleCourse) throw new NotFoundException('Curso no encontrado en Moodle, o el token no tiene permiso para verlo.');

    const buildFileUrl = (raw: string) => {
      let url = raw;
      if (url.includes('/pluginfile.php') && !url.includes('/webservice/pluginfile.php')) {
        url = url.replace('/pluginfile.php', '/webservice/pluginfile.php');
      }
      return url;
    };

    // Plan A: imagen oficial subida al curso (overviewfiles — solo disponible
    // si arriba se pudo usar core_course_get_courses_by_field).
    let imageSourceUrl: string | null = null;
    if (moodleCourse.overviewfiles?.length > 0) {
      imageSourceUrl = buildFileUrl(moodleCourse.overviewfiles[0].fileurl);
    } else if (moodleCourse.summary?.includes('<img')) {
      // Plan B: imagen incrustada en el HTML del resumen del curso.
      const match = moodleCourse.summary.match(/src="([^"]+)"/);
      if (match) imageSourceUrl = buildFileUrl(match[1]);
    }

    // Plan C: foto incrustada en el contenido del curso (banner de alguna
    // sección o módulo). Requiere que el token tenga acceso al curso; si
    // falla (p. ej. por permisos), se ignora sin romper el registro.
    if (!imageSourceUrl) {
      try {
        const sections: any[] = (await client.call('core_course_get_contents', { courseid: dto.moodleCourseId })) || [];
        outer: for (const section of sections) {
          const htmlBlocks = [section.summary, ...(section.modules || []).map((m: any) => m.description)];
          for (const html of htmlBlocks) {
            if (html && html.includes('<img')) {
              const match = html.match(/src="([^"]+)"/);
              if (match && /\.(png|jpe?g|gif|webp|svg)/i.test(match[1])) {
                imageSourceUrl = buildFileUrl(match[1]);
                break outer;
              }
            }
          }
        }
      } catch {
        // Sin permiso para core_course_get_contents — se sigue al Plan D.
      }
    }

    // Plan D: imagen que genera Moodle (patrón de colores) como último recurso.
    if (!imageSourceUrl && moodleCourse.courseimage) {
      imageSourceUrl = buildFileUrl(moodleCourse.courseimage);
    }

    const defaults = await this.defaults.get();
    // Upsert por el par único (platformId, moodleCourseId): re-registrar un curso existente actualiza sus datos en vez de duplicarlo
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
  @Roles('admin', 'attendance_admin')
  async updateCourseSettings(@Param('id') id: string, @Body() dto: UpdateCourseSettingsDto) {
    const { itineraryId, ...rest } = dto;
    const data: any = { ...rest };
    // itineraryId es el único campo de este DTO que admite cadena vacía como
    // "quitarlo del itinerario actual" en vez de "no tocar este campo".
    if (itineraryId !== undefined) data.itineraryId = itineraryId || null;
    return this.prisma.attendanceCourse.update({ where: { id }, data });
  }

  // Reordena cursos manualmente asignando sortOrder según la posición en el array recibido
  @Put('courses/order')
  @Roles('admin', 'attendance_admin')
  async reorderCourses(@Body() dto: ReorderCoursesDto) {
    await Promise.all(dto.orderedCourseIds.map((id, index) => this.prisma.attendanceCourse.update({ where: { id }, data: { sortOrder: index } })));
    return { ok: true };
  }

  @Delete('courses/:id')
  @Roles('admin', 'attendance_admin')
  async deleteCourse(@Param('id') id: string) {
    await this.prisma.attendanceCourse.delete({ where: { id } });
    return { ok: true };
  }

  // Lee core_course_get_contents del curso padre (el que agrupa el
  // itinerario en Moodle, vía el plugin "subcourse") y reordena los cursos
  // registrados según el orden de sus módulos/secciones, emparejando por
  // shortname al inicio del nombre del módulo o por fullname normalizado.
  // Puerto directo de server.ts:2352 (handleSyncOrderFromMoodle en el
  // original); los cursos registrados sin coincidencia van al final.
  @Post('courses/sync-order-from-moodle')
  @Roles('admin', 'attendance_admin')
  async syncOrderFromMoodle(@Body() dto: SyncOrderFromMoodleDto, @CurrentUser() user: PublicUser) {
    const registered = await this.prisma.attendanceCourse.findMany({
      where: dto.itineraryId ? { itineraryId: dto.itineraryId } : {},
      include: { platform: true },
    });
    if (registered.length === 0) {
      throw new NotFoundException('No hay cursos registrados para este itinerario.');
    }

    const platform = registered[0].platform;
    await this.access.assertPlatformAllowed(user, platform.id);
    const client = this.access.clientFor(platform);

    const sections: any[] = (await client.call('core_course_get_contents', { courseid: dto.parentMoodleCourseId })) || [];

    const normalize = (s: string) => (s || '').toLowerCase().replace(/\s+/g, ' ').trim();
    const orderedIds: string[] = [];
    const log: string[] = [];

    for (const section of sections) {
      for (const mod of section.modules || []) {
        const modNameNorm = normalize(mod.name);
        if (!modNameNorm) continue;

        const matched = registered.find((r) => {
          const sn = normalize(r.shortname);
          if (sn && modNameNorm.startsWith(sn)) return true;
          const fn = normalize(r.fullname);
          if (fn && (modNameNorm.includes(fn) || fn.includes(modNameNorm))) return true;
          return false;
        });

        if (matched && !orderedIds.includes(matched.id)) {
          orderedIds.push(matched.id);
          log.push(`Sección ${section.section} [${mod.modname}] "${mod.name}" → ${matched.shortname}`);
        } else if (!matched) {
          log.push(`Sección ${section.section} [${mod.modname}] "${mod.name}" → SIN COINCIDENCIA`);
        }
      }
    }

    if (orderedIds.length === 0) {
      throw new NotFoundException('No se encontraron coincidencias entre los módulos del curso padre y los cursos registrados.');
    }

    let applied = 0;
    for (let i = 0; i < orderedIds.length; i++) {
      await this.prisma.attendanceCourse.update({ where: { id: orderedIds[i] }, data: { sortOrder: i } });
      applied++;
    }
    const remaining = registered.filter((r) => !orderedIds.includes(r.id));
    for (let i = 0; i < remaining.length; i++) {
      await this.prisma.attendanceCourse.update({ where: { id: remaining[i].id }, data: { sortOrder: orderedIds.length + i } });
    }

    return { ok: true, applied, log, message: `${applied} cursos reordenados desde Moodle` };
  }

  // ───────────────────── Reglas de grupo + calendario ─────────────────────

  // Lista grupos de Moodle del curso, con respaldo a reglas guardadas localmente si Moodle no responde
  @Roles('admin', 'attendance_admin', 'attendance_user')
  @Get('courses/:courseId/groups')
  async listMoodleGroups(@Param('courseId') courseId: string, @CurrentUser() user: PublicUser) {
    const course = await this.access.getPlatformForCourse(courseId);
    await this.access.assertCourseAllowed(user, course);
    const client = this.access.clientFor(course.platform);
    // Puerto de server.ts:1925-1980: el original usa axios directo y trata
    // cualquier respuesta que no sea un array (p. ej. una excepción de
    // permisos de Moodle) como "sin grupos", sin romper la pantalla.
    // MoodleClient.call() sí lanza en ese caso, así que aquí se atrapa para
    // igualar ese comportamiento en vez de devolver un 500 al frontend.
    let allGroups: any[];
    try {
      allGroups = (await client.call('core_group_get_course_groups', { courseid: course.moodleCourseId })) || [];
    } catch {
      allGroups = [];
    }
    // Respaldo: si Moodle no devuelve grupos (sin permiso en el token, o el
    // curso no tiene grupos ahora mismo), no perder de vista los grupos que
    // ya tuvieran una regla guardada localmente — evita que la pantalla se
    // quede en blanco si el token pierde ese permiso después de configurarlos.
    if (allGroups.length === 0) {
      const storedRules = await this.prisma.attendanceGroupRule.findMany({ where: { courseId } });
      return storedRules.map((r) => ({ id: r.moodleGroupId, name: r.groupName }));
    }

    // Puerto de server.ts:1980-2003: solo se devuelven grupos con al menos un
    // alumno matriculado (un grupo vacío no sirve para asignarle una regla de
    // asistencia). Si la llamada de miembros falla, se devuelven todos sin
    // filtrar en vez de romper la pantalla.
    try {
      const memberParams: Record<string, any> = {};
      allGroups.forEach((g: any, i: number) => { memberParams[`groupids[${i}]`] = g.id; });
      const membersByGroup: any[] = (await client.call('core_group_get_group_members', memberParams)) || [];
      const groupsWithMembers = new Set<number>();
      for (const m of membersByGroup) {
        if (Array.isArray(m.userids) && m.userids.length > 0) groupsWithMembers.add(Number(m.groupid));
      }
      return allGroups.filter((g: any) => groupsWithMembers.has(Number(g.id)));
    } catch {
      return allGroups;
    }
  }

  @Roles('admin', 'attendance_admin', 'attendance_user')
  @Get('courses/:courseId/group-rules')
  async listGroupRules(@Param('courseId') courseId: string, @CurrentUser() user: PublicUser) {
    const course = await this.access.getPlatformForCourse(courseId);
    await this.access.assertCourseAllowed(user, course);
    return this.prisma.attendanceGroupRule.findMany({ where: { courseId } });
  }

  @Roles('admin', 'attendance_admin')
  @Put('courses/:courseId/group-rules')
  async upsertGroupRule(@Param('courseId') courseId: string, @Body() dto: UpsertGroupRuleDto, @CurrentUser() user: PublicUser) {
    const course = await this.access.getPlatformForCourse(courseId);
    await this.access.assertCourseAllowed(user, course);
    // El formulario envía fechas en formato "YYYY-MM-DD" (de un <input
    // type="date">), pero Prisma exige un DateTime ISO completo.
    const data = { ...dto, startDate: new Date(dto.startDate), endDate: new Date(dto.endDate) };
    // Upsert por (courseId, moodleGroupId): un grupo solo puede tener una regla de asistencia
    return this.prisma.attendanceGroupRule.upsert({
      where: { courseId_moodleGroupId: { courseId, moodleGroupId: dto.moodleGroupId } },
      create: { courseId, ...data },
      update: data,
    });
  }

  @Roles('admin', 'attendance_admin')
  @Delete('courses/:courseId/group-rules/:moodleGroupId')
  async deleteGroupRule(@Param('courseId') courseId: string, @Param('moodleGroupId', ParseIntPipe) moodleGroupId: number, @CurrentUser() user: PublicUser) {
    const course = await this.access.getPlatformForCourse(courseId);
    await this.access.assertCourseAllowed(user, course);
    const existing = await this.prisma.attendanceGroupRule.findUnique({ where: { courseId_moodleGroupId: { courseId, moodleGroupId } } });
    if (!existing) throw new NotFoundException('No existe una regla de asistencia para ese grupo.');
    await this.prisma.attendanceGroupRule.delete({ where: { courseId_moodleGroupId: { courseId, moodleGroupId } } });
    return { ok: true };
  }

  // ───────────────────── Sincronización ─────────────────────

  // Dispara la sincronización de asistencia del curso contra Moodle
  @Roles('admin', 'attendance_admin', 'attendance_user')
  @Post('courses/:courseId/sync')
  async syncCourse(@Param('courseId') courseId: string, @CurrentUser() user: PublicUser) {
    return this.sync.syncCourse(courseId, user);
  }

  // Prueba una por una las funciones del Web Service de Moodle que necesita el módulo, para detectar permisos faltantes del token
  @Roles('admin', 'attendance_admin', 'attendance_user')
  @Get('courses/:courseId/diagnostics')
  async diagnostics(@Param('courseId') courseId: string, @CurrentUser() user: PublicUser) {
    const course = await this.access.getPlatformForCourse(courseId);
    await this.access.assertCourseAllowed(user, course);
    const client = this.access.clientFor(course.platform);

    // Puerto literal de server.ts:3081-3146 (probe + clasificación por
    // errorcode): "invalidparameter"/"missingparam" y
    // "invalidrecord"/"dml_missing_record_exception" significan que la
    // función SÍ está disponible (solo falló el dato de prueba, vacío o
    // inexistente a propósito); solo "accessexception"/"nopermissions" (o
    // cualquier otro código) cuentan como función no disponible.
    const probe = async (label: string, wsfunction: string, params: Record<string, any> = {}) => {
      try {
        const data: any = await client.callRaw(wsfunction, params);
        if (data && data.exception) {
          if (data.errorcode === 'invalidparameter' || data.errorcode === 'missingparam') {
            return { ok: true, detail: 'Función accesible (error de parámetros esperado en prueba)' };
          }
          if (data.errorcode === 'invalidrecord' || data.errorcode === 'dml_missing_record_exception') {
            return { ok: true, detail: 'Función accesible (registro de prueba no existe, normal)' };
          }
          if (data.errorcode === 'accessexception' || data.errorcode === 'nopermissions') {
            return { ok: false, detail: `Sin permiso: ${data.message}` };
          }
          return { ok: false, detail: `Error Moodle [${data.errorcode}]: ${data.message}` };
        }
        return { ok: true, detail: 'Función accesible y responde correctamente' };
      } catch (e: any) {
        return { ok: false, detail: `Error de red: ${e?.message || 'desconocido'}` };
      }
    };

    const results: Record<string, { ok: boolean; detail: string }> = {};
    results['core_enrol_get_enrolled_users'] = await probe('core_enrol_get_enrolled_users', 'core_enrol_get_enrolled_users', { courseid: course.moodleCourseId });
    results['enrol_manual_enrol_users'] = await probe('enrol_manual_enrol_users', 'enrol_manual_enrol_users', {});
    results['core_group_get_course_groups'] = await probe('core_group_get_course_groups', 'core_group_get_course_groups', { courseid: course.moodleCourseId });
    results['core_group_get_group_members'] = await probe('core_group_get_group_members', 'core_group_get_group_members', { 'groupids[0]': 0 });
    results['core_message_send_instant_messages'] = await probe('core_message_send_instant_messages', 'core_message_send_instant_messages', {});
    results['enrol_courseapproval_get_instances'] = await probe('enrol_courseapproval_get_instances', 'enrol_courseapproval_get_instances', { courseid: course.moodleCourseId });
    results['enrol_courseapproval_add_instance'] = await probe('enrol_courseapproval_add_instance', 'enrol_courseapproval_add_instance', {});
    results['enrol_courseapproval_delete_instance'] = await probe('enrol_courseapproval_delete_instance', 'enrol_courseapproval_delete_instance', {});
    results['core_group_create_groups'] = await probe('core_group_create_groups', 'core_group_create_groups', {});
    results['core_group_add_group_members'] = await probe('core_group_add_group_members', 'core_group_add_group_members', {});
    // Funciones propias de este puerto (no estaban en el diagnóstico del
    // original, pero sí las usa el módulo): el original solo las llamaba
    // directamente en registerCourse/sync y fallaba ahí si faltaban. Probarlas
    // aquí permite detectar el problema antes de intentar registrar un curso.
    results['core_course_get_courses_by_field'] = await probe('core_course_get_courses_by_field', 'core_course_get_courses_by_field', { field: 'id', value: course.moodleCourseId });
    results['core_course_get_contents'] = await probe('core_course_get_contents', 'core_course_get_contents', { courseid: course.moodleCourseId });
    results['core_reportbuilder_retrieve_report'] = await probe('core_reportbuilder_retrieve_report', 'core_reportbuilder_retrieve_report', { reportid: course.platform.attendanceReportBuilderId ?? 0, perpage: 1 });
    results['local_wsgetlog_get_logs'] = await probe('local_wsgetlog_get_logs', 'local_wsgetlog_get_logs', { courseid: course.moodleCourseId, since: 0, until: 0, userid: 0, limit: 1 });

    const entries = Object.entries(results);
    const passing = entries.filter(([, r]) => r.ok).length;
    const failing = entries.filter(([, r]) => !r.ok);
    const summary = `${passing}/${entries.length} funciones OK${failing.length ? ' — ' + failing.map(([k]) => k).join(', ') + ' fallaron' : ''}`;

    return { ok: failing.length === 0, summary, results };
  }

  // Devuelve el primer y último día con minutos sincronizados, para prellenar el selector de fechas del informe
  @Roles('admin', 'attendance_admin', 'attendance_user')
  @Get('courses/:courseId/activity-range')
  async activityRange(@Param('courseId') courseId: string, @CurrentUser() user: PublicUser) {
    const course = await this.access.getPlatformForCourse(courseId);
    await this.access.assertCourseAllowed(user, course);

    // Rango de fechas con minutos de asistencia reales ya sincronizados, para
    // que el informe no haya que "adivinar" qué semana consultar.
    const range = await this.prisma.attendanceDay.aggregate({
      where: { minutes: { gt: 0 }, result: { courseId } },
      _min: { date: true },
      _max: { date: true },
    });

    return {
      firstDate: range._min.date ? range._min.date.toISOString().slice(0, 10) : null,
      lastDate: range._max.date ? range._max.date.toISOString().slice(0, 10) : null,
    };
  }

  // ───────────────────── Informes ─────────────────────

  // Informe semanal: devuelve JSON (preview) o genera el Excel según el query param "format"
  @Roles('admin', 'attendance_admin', 'attendance_user')
  @Get('courses/:courseId/reports/weekly')
  async weeklyReport(
    @Param('courseId') courseId: string,
    @Query('startDate') startDate: string,
    @Query('endDate') endDate: string,
    @Query('groupId') groupId: string | undefined,
    @Query('userQuery') userQuery: string | undefined,
    @Query('format') format: string | undefined,
    @CurrentUser() user: PublicUser,
    @Res() res: Response,
  ) {
    // El informe muestra una columna por nombre de día (Lunes..Viernes), no
    // por fecha: un rango de más de una semana haría que cada columna solo
    // enseñe el último día con ese nombre, mientras el Total sigue sumando
    // todo el rango — tabla y total dejarían de corresponderse.
    const spanDays = (new Date(`${endDate}T00:00:00Z`).getTime() - new Date(`${startDate}T00:00:00Z`).getTime()) / 86400000;
    if (!Number.isFinite(spanDays) || spanDays < 0 || spanDays > 6) {
      throw new BadRequestException('El informe semanal solo admite un rango de hasta 7 días (una semana).');
    }
    const gid = groupId ? Number(groupId) : undefined;
    if (format === 'xlsx') {
      const { buffer, filename } = await this.reports.weeklyExcel(courseId, user, startDate, endDate, gid, userQuery);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename=${filename}`);
      return res.send(buffer);
    }
    const data = await this.reports.weeklyPreview(courseId, user, startDate, endDate, gid, userQuery);
    return res.json({ ok: true, data });
  }

  // Informe diario: devuelve JSON (preview) o genera el Excel según el query param "format"
  @Roles('admin', 'attendance_admin', 'attendance_user')
  @Get('courses/:courseId/reports/daily')
  async dailyReport(
    @Param('courseId') courseId: string,
    @Query('date') date: string,
    @Query('groupId') groupId: string | undefined,
    @Query('userQuery') userQuery: string | undefined,
    @Query('format') format: string | undefined,
    @CurrentUser() user: PublicUser,
    @Res() res: Response,
  ) {
    const gid = groupId ? Number(groupId) : undefined;
    if (format === 'xlsx') {
      const { buffer, filename } = await this.reports.dailyExcel(courseId, user, date, gid, userQuery);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename=${filename}`);
      return res.send(buffer);
    }
    const data = await this.reports.dailyPreview(courseId, user, date, gid, userQuery);
    return res.json({ ok: true, data });
  }

  // ───────────────────── Inscripción masiva/condicional ─────────────────────

  // Endpoints de inscripción masiva y condicional: delegan toda la lógica en AttendanceEnrolmentService
  @Roles('admin', 'attendance_admin')
  @Get('platforms/:platformId/moodle-courses')
  async moodleCourses(@Param('platformId') platformId: string, @CurrentUser() user: PublicUser) {
    return this.enrolment.listMoodleCourses(platformId, user);
  }

  @Roles('admin', 'attendance_admin')
  @Get('platforms/:platformId/moodle-courses/:moodleCourseId/users')
  async moodleEnrolledUsers(@Param('platformId') platformId: string, @Param('moodleCourseId', ParseIntPipe) moodleCourseId: number, @CurrentUser() user: PublicUser) {
    return this.enrolment.listEnrolledUsers(platformId, moodleCourseId, user);
  }

  @Roles('admin', 'attendance_admin')
  @Post('platforms/:platformId/bulk-enrol')
  async bulkEnrol(@Param('platformId') platformId: string, @Body() dto: BulkEnrolDto, @CurrentUser() user: PublicUser) {
    // El nombre del curso destino se resuelve del propio registro local (si
    // está registrado en Control Asistencia) en vez de confiar en un valor
    // enviado por el cliente, para que el mensaje de bienvenida (server.ts:2914)
    // siempre lleve el nombre real del curso en vez del texto de respaldo.
    const destCourse = await this.prisma.attendanceCourse.findFirst({
      where: { platformId, moodleCourseId: dto.destCourseId },
    });
    return this.enrolment.bulkEnrol(platformId, dto, user, destCourse?.fullname);
  }

  @Roles('admin', 'attendance_admin')
  @Get('platforms/:platformId/conditional-rules/:moodleCourseId')
  async conditionalRules(@Param('platformId') platformId: string, @Param('moodleCourseId', ParseIntPipe) moodleCourseId: number, @CurrentUser() user: PublicUser) {
    return this.enrolment.listConditionalRules(platformId, moodleCourseId, user);
  }

  @Roles('admin', 'attendance_admin')
  @Post('platforms/:platformId/conditional-rules')
  async createConditionalRule(@Param('platformId') platformId: string, @Body() dto: CreateConditionalRuleDto, @CurrentUser() user: PublicUser) {
    return this.enrolment.createConditionalRule(platformId, dto, user);
  }

  @Roles('admin', 'attendance_admin')
  @Delete('platforms/:platformId/conditional-rules/:instanceId')
  async deleteConditionalRule(@Param('platformId') platformId: string, @Param('instanceId', ParseIntPipe) instanceId: number, @CurrentUser() user: PublicUser) {
    return this.enrolment.deleteConditionalRule(platformId, instanceId, user);
  }

  // ───────────────────── Accesos de usuarios "attendance_user" ─────────────────────
  // attendance_admin/admin asignan qué itinerarios puede ver cada cuenta de
  // rol "attendance_user" — la cuenta en sí se crea desde Configuración →
  // Usuarios (global, solo "admin"), esto solo reparte itinerarios.

  @Roles('admin', 'attendance_admin')
  @Get('attendance-users')
  async listAttendanceUsers() {
    return this.access.listAttendanceUsers();
  }

  @Roles('admin', 'attendance_admin')
  @Get('attendance-users/:userId/itineraries')
  async getUserItineraryAccess(@Param('userId') userId: string) {
    return this.access.listUserItineraryAccess(userId);
  }

  // Reemplaza el conjunto completo de itinerarios visibles para un attendance_user
  @Roles('admin', 'attendance_admin')
  @Put('attendance-users/:userId/itineraries')
  async setUserItineraryAccess(@Param('userId') userId: string, @Body() dto: SetUserItineraryAccessDto) {
    return this.access.setUserItineraryAccess(userId, dto.itineraryIds);
  }

  // ───────────────────── Config global (admin-only) ─────────────────────

  @Roles('admin', 'attendance_admin')
  @Get('defaults')
  async getDefaults() {
    return this.defaults.get();
  }

  // Valores por defecto (minutos mínimos, umbral, horario, entidad, etc.) usados cuando un curso/regla no los define
  @Roles('admin', 'attendance_admin')
  @Put('defaults')
  async updateDefaults(@Body() dto: Record<string, any>) {
    return this.defaults.update(dto);
  }

  // ───────────────────── Proxy de imágenes de curso ─────────────────────
  // A diferencia del original (SSRF: cualquier URL), solo permite proxyar
  // imágenes cuyo host coincida con el `url` de una Platform configurada.
  @Roles('admin', 'attendance_admin', 'attendance_user')
  @Get('image-proxy')
  async proxyImage(@Query('courseId') courseId: string, @CurrentUser() user: PublicUser, @Res() res: Response) {
    const course = await this.access.getPlatformForCourse(courseId);
    await this.access.assertCourseAllowed(user, course);
    if (!course.imageSourceUrl) throw new NotFoundException('Este curso no tiene imagen.');

    const platformHost = new URL(course.platform.url).host;
    const imageHost = new URL(course.imageSourceUrl).host;
    const isPlatformHost = imageHost === platformHost;
    if (!isPlatformHost && !TRUSTED_IMAGE_HOSTS.includes(imageHost)) {
      throw new ForbiddenException('La imagen no pertenece a la plataforma configurada.');
    }

    // El token de WS solo tiene sentido (y solo se envía) contra el propio
    // Moodle de la plataforma — nunca se manda a un host de confianza externo
    // como media.awakelab.world, que ni lo necesita ni debería recibirlo.
    let finalUrl = course.imageSourceUrl;
    if (isPlatformHost) {
      const token = course.platform.attendanceToken || course.platform.token;
      const sep = course.imageSourceUrl.includes('?') ? '&' : '?';
      finalUrl = course.imageSourceUrl.includes('token=') ? course.imageSourceUrl : `${course.imageSourceUrl}${sep}token=${token}`;
    }

    const response = await axios.get(finalUrl, { responseType: 'arraybuffer', timeout: 8000 });
    const contentType = response.headers['content-type'] || '';
    // Moodle puede responder 200 con un JSON de error (p. ej. accessexception
    // si el token no tiene acceso a ese archivo concreto) en vez de fallar con
    // un código HTTP distinto — sin esta comprobación, ese JSON se serviría
    // como si fuera la imagen y el navegador mostraría un icono roto.
    if (!contentType.startsWith('image/')) {
      throw new NotFoundException('Moodle no pudo servir esta imagen (puede que el token no tenga acceso a ese archivo).');
    }
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(response.data);
  }
}
