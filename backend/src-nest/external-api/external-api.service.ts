import { Injectable } from '@nestjs/common';
import type { ApiClient, Platform } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { Anonymizer, anonymizerFromEnv } from './anonymizer';
import { ProblemException } from './problem';
import { MoodleClient } from '../sync/moodle-client.service';
import { mapWithConcurrency } from '../sync/sync-helpers';

/** Timeout corto para las llamadas EN VIVO de esta API (users-lookup, site-status): el que espera es un cliente HTTP externo, no un cron nocturno. */
const LIVE_CALL_TIMEOUT_MS = 8000;
/** Cuántas plataformas se consultan en vivo a la vez en /v1/site-status. */
const SITE_STATUS_CONCURRENCY = 8;

/**
 * API para sistemas (/api/v1): lo que Insights sabe de cada Moodle, para otros
 * sistemas (ÁTICA). Contrato: el que ÁTICA ya tiene escrito y simulado
 * (apps/api/src/integration/moodle-insights/contract.ts en awakelab-dev/atica)
 * más TODOS los demás campos que guarda Insights (decisión de 2026-12-15:
 * ÁTICA recibe todo; un cliente con `anonymize` los recibe seudonimizados).
 *
 * - Páginas `{ data, nextCursor }`; cursor opaco; `limit` 1–500 (100 por
 *   defecto). Orden estable por el id interno de la fila.
 * - `changedSince` (ISO 8601): solo filas cuyo `changedAt` es posterior.
 * - Ids de Moodle tal cual (solo valen dentro de su plataforma: cada fila
 *   lleva `platform` = código de la plataforma).
 * - Fechas: instantes en ISO 8601 UTC; días (`startDate`...) como AAAA-MM-DD
 *   en hora de Madrid, más el instante en bruto (`startAt`).
 */

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;
const MADRID_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Madrid',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export interface PageQuery {
  changedSince?: string;
  courseId?: string;
  cursor?: string;
  limit?: string;
  /** Solo daily-activity: días AAAA-MM-DD, ambos incluidos. */
  from?: string;
  to?: string;
}

interface ParsedQuery {
  changedSince: Date | null;
  courseId: number | null;
  afterId: string | null;
  limit: number;
}

/** Segundos Unix de Moodle → ISO (null si 0/vacío). */
const isoFromUnix = (s: number | null | undefined) => (s ? new Date(s * 1000).toISOString() : null);
/** Segundos Unix de Moodle → AAAA-MM-DD en Madrid. */
const dayFromUnix = (s: number | null | undefined) => (s ? MADRID_DAY.format(new Date(s * 1000)) : null);
const num = (v: bigint | number | null | undefined) => (v === null || v === undefined ? null : Number(v));

function parseQuery(q: PageQuery): ParsedQuery {
  let changedSince: Date | null = null;
  if (q.changedSince) {
    changedSince = new Date(q.changedSince);
    if (Number.isNaN(changedSince.getTime())) {
      throw new ProblemException(400, 'Bad Request', 'changedSince must be an ISO 8601 instant.');
    }
  }
  let courseId: number | null = null;
  if (q.courseId) {
    courseId = Number(q.courseId);
    if (!Number.isInteger(courseId) || courseId < 0) throw new ProblemException(400, 'Bad Request', 'Invalid courseId.');
  }
  const limit = q.limit ? Number(q.limit) : DEFAULT_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw new ProblemException(400, 'Bad Request', `limit must be an integer between 1 and ${MAX_LIMIT}.`);
  }
  let afterId: string | null = null;
  if (q.cursor) {
    try {
      const decoded = JSON.parse(Buffer.from(q.cursor, 'base64url').toString('utf8'));
      if (typeof decoded?.after !== 'string' || !decoded.after) throw new Error();
      afterId = decoded.after;
    } catch {
      throw new ProblemException(400, 'Bad Request', 'Invalid cursor.');
    }
  }
  return { changedSince, courseId, afterId, limit };
}

/** `from`/`to` (AAAA-MM-DD, ambos incluidos) de la actividad diaria. */
function parseDayRange(q: { from?: string; to?: string }) {
  const parse = (v: string | undefined, name: string) => {
    if (!v) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`))) {
      throw new ProblemException(400, 'Bad Request', `${name} must be a date (YYYY-MM-DD).`);
    }
    return new Date(`${v}T00:00:00Z`);
  };
  return { from: parse(q.from, 'from'), to: parse(q.to, 'to') };
}

/** Recorta a `limit` filas y calcula el cursor de la siguiente página (se pidió limit + 1). */
function toPage<T extends { id: string }, R>(rows: T[], limit: number, map: (row: T) => R) {
  const more = rows.length > limit;
  const slice = more ? rows.slice(0, limit) : rows;
  const nextCursor = more
    ? Buffer.from(JSON.stringify({ after: slice[slice.length - 1].id })).toString('base64url')
    : null;
  return { data: slice.map(map), nextCursor };
}

@Injectable()
export class ExternalApiService {
  constructor(private prisma: PrismaService) {}

  private anonymizer(client: ApiClient): Anonymizer | null {
    if (!client.anonymize) return null;
    try {
      return anonymizerFromEnv();
    } catch (err: any) {
      console.error(`[external-api] ${err.message}`);
      throw new ProblemException(503, 'Service Unavailable', 'Anonymized access is not configured on this server.');
    }
  }

  private allowedPlatform(client: ApiClient, platform: Pick<Platform, 'id'>) {
    return client.platformIds.length === 0 || client.platformIds.includes(platform.id);
  }

  /** Plataforma por código: 404 si no existe o el cliente no la ve; 503 si está desactivada. */
  private async platform(client: ApiClient, code: string): Promise<Platform> {
    const platform = await this.prisma.platform.findUnique({ where: { code } });
    if (!platform || !this.allowedPlatform(client, platform)) {
      throw new ProblemException(404, 'Not Found', `Unknown platform: ${code}`);
    }
    if (!platform.isActive) {
      throw new ProblemException(503, 'Service Unavailable', `Platform ${code} is deactivated in Insights.`);
    }
    return platform;
  }

  /** Plataformas que la clave puede ver, con su estado de sincronización. */
  async platforms(client: ApiClient) {
    const rows = await this.prisma.platform.findMany({ orderBy: { code: 'asc' } });
    return {
      data: rows
        .filter((p) => this.allowedPlatform(client, p))
        .map((p) => ({
          code: p.code,
          status: p.isActive ? 'available' : 'unavailable',
          lastSyncedAt: p.lastSyncedAt?.toISOString() ?? null,
          name: p.name,
          url: p.url,
          slug: p.slug,
          provider: p.provider,
          clientName: p.clientName,
          cif: p.cif,
          hostingPlanKey: p.hostingPlanKey,
          coursesLastSyncedAt: p.coursesLastSyncedAt?.toISOString() ?? null,
          attendance: {
            status: p.attendanceStatus,
            lastSyncedAt: p.attendanceSyncedAt?.toISOString() ?? null,
          },
        })),
    };
  }

  /**
   * Busca cuentas de Moodle por idnumber, en vivo (core_user_get_users_by_field),
   * para que ÁTICA cruce su matrícula de Salesforce con la cuenta de Moodle.
   * No se guarda nada de esto: ni idnumber ni el resultado quedan en Insights.
   */
  async usersLookup(client: ApiClient, code: string, idnumbers: string[]) {
    const platform = await this.platform(client, code);
    if (!Array.isArray(idnumbers) || idnumbers.length === 0) {
      throw new ProblemException(400, 'Bad Request', 'idnumbers must be a non-empty array of strings.');
    }
    if (idnumbers.length > 200) {
      throw new ProblemException(400, 'Bad Request', 'idnumbers accepts at most 200 values per request.');
    }
    if (idnumbers.some((v) => typeof v !== 'string' || !v)) {
      throw new ProblemException(400, 'Bad Request', 'idnumbers must contain only non-empty strings.');
    }

    const anonymizer = this.anonymizer(client);
    const moodleClient = new MoodleClient(platform.url, platform.token);
    let found: any[];
    try {
      found = await moodleClient.getUsersByField('idnumber', idnumbers, LIVE_CALL_TIMEOUT_MS);
    } catch (err: any) {
      throw new ProblemException(502, 'Bad Gateway', `Moodle lookup failed for platform ${code}: ${err.message}`);
    }

    return {
      data: (Array.isArray(found) ? found : []).map((u: any) => ({
        platform: platform.code,
        id: u.id,
        idnumber: anonymizer ? anonymizer.userIdnumber(u.idnumber) : u.idnumber,
        username: anonymizer ? anonymizer.username(u.username) : u.username,
        firstname: anonymizer ? anonymizer.firstName(u.firstname) : u.firstname,
        lastname: anonymizer ? anonymizer.lastName(u.lastname) : u.lastname,
        email: anonymizer ? anonymizer.email(u.email) : u.email,
        suspended: Boolean(u.suspended),
        lastaccess: isoFromUnix(u.lastaccess),
      })),
    };
  }

  /**
   * Estado en vivo de cada plataforma visible para esta clave
   * (core_webservice_get_site_info): si responde, versión, y qué funciones
   * tiene habilitadas el token de Insights en esa plataforma. Una fila por
   * plataforma, consultadas en paralelo con límite de concurrencia.
   */
  async siteStatus(client: ApiClient) {
    const platforms = await this.prisma.platform.findMany({ orderBy: { code: 'asc' } });
    const visible = platforms.filter((p) => this.allowedPlatform(client, p) && p.isActive);

    const rows = await mapWithConcurrency(visible, SITE_STATUS_CONCURRENCY, async (platform) => {
      const moodleClient = new MoodleClient(platform.url, platform.token);
      try {
        const info: any = await moodleClient.getSiteInfo(LIVE_CALL_TIMEOUT_MS);
        return {
          platform: platform.code,
          sitename: info.sitename ?? null,
          url: platform.url,
          release: info.release ?? null,
          available: true,
          functions: Array.isArray(info.functions) ? info.functions.map((f: any) => f.name) : [],
        };
      } catch (err: any) {
        return {
          platform: platform.code,
          sitename: null,
          url: platform.url,
          release: null,
          available: false,
          error: err.message,
          functions: [],
        };
      }
    });

    return { data: rows };
  }

  /** Página de cursos de la plataforma, con su almacenamiento desglosado. */
  async courses(client: ApiClient, code: string, query: PageQuery) {
    const platform = await this.platform(client, code);
    const q = parseQuery(query);
    const rows = await this.prisma.course.findMany({
      where: {
        platformId: platform.id,
        ...(q.courseId !== null ? { courseId: q.courseId } : {}),
        ...(q.changedSince ? { changedAt: { gt: q.changedSince } } : {}),
        ...(q.afterId ? { id: { gt: q.afterId } } : {}),
      },
      orderBy: { id: 'asc' },
      take: q.limit + 1,
    });
    return toPage(rows, q.limit, (c) => ({
      platform: platform.code,
      courseId: c.courseId,
      idnumber: c.idnumber || null,
      startDate: dayFromUnix(c.startDate),
      endDate: dayFromUnix(c.endDate),
      changedAt: c.changedAt.toISOString(),
      startAt: isoFromUnix(c.startDate),
      endAt: isoFromUnix(c.endDate),
      name: c.courseName,
      shortname: c.shortname,
      categoryId: c.categoryId,
      categoryName: c.categoryName,
      visible: c.visible,
      averageGradePercent: c.averageGradePercent,
      storage: {
        contentBytes: num(c.sizeBytes),
        backupBytes: num(c.backupSizeBytes),
        assignmentBytes: num(c.assignmentSizeBytes),
        forumBytes: num(c.forumSizeBytes),
        breakdown: c.storageBreakdown,
        detailed: c.detailedCalculatedAt
          ? {
              calculatedAt: c.detailedCalculatedAt.toISOString(),
              contentBytes: num(c.detailedSizeBytes),
              backupBytes: num(c.detailedBackupSizeBytes),
              assignmentBytes: num(c.detailedAssignmentSizeBytes),
              forumBytes: num(c.detailedForumSizeBytes),
              totalBytes: num(c.detailedTotalBytes),
              breakdown: c.detailedStorageBreakdown,
            }
          : null,
      },
      syncedAt: c.syncedAt.toISOString(),
    }));
  }

  /** Página de matrículas; aplica anonimización si la clave la tiene activada. */
  async enrollments(client: ApiClient, code: string, query: PageQuery) {
    const platform = await this.platform(client, code);
    const anon = this.anonymizer(client);
    const q = parseQuery(query);
    const rows = await this.prisma.courseEnrollment.findMany({
      where: {
        platformId: platform.id,
        ...(q.courseId !== null ? { courseId: q.courseId } : {}),
        ...(q.changedSince ? { changedAt: { gt: q.changedSince } } : {}),
        ...(q.afterId ? { id: { gt: q.afterId } } : {}),
      },
      orderBy: { id: 'asc' },
      take: q.limit + 1,
    });
    return toPage(rows, q.limit, (e) => {
      const gradeItems = Array.isArray(e.gradeItems) ? (e.gradeItems as any[]) : [];
      return {
        platform: platform.code,
        courseId: e.courseId,
        userId: e.userId,
        userIdnumber: (anon ? anon.userIdnumber(e.userIdnumber) : e.userIdnumber) || null,
        // null en Insights = esa plataforma no deja distinguir activas de
        // suspendidas: se da como activa y `isActiveKnown` lo avisa.
        isActive: e.activeEnrollment ?? true,
        isActiveKnown: e.activeEnrollment !== null,
        courseCompletedAt: isoFromUnix(e.courseCompletedAt),
        changedAt: e.changedAt.toISOString(),
        firstname: anon ? anon.firstName(e.firstname) : e.firstname,
        lastname: anon ? anon.lastName(e.lastname) : e.lastname,
        username: anon ? anon.username(e.username) : e.username,
        email: anon ? anon.email(e.email) : e.email,
        roles: e.roles,
        firstAccessAt: isoFromUnix(e.firstAccess),
        lastAccessAt: isoFromUnix(e.lastAccess),
        lastCourseAccessAt: isoFromUnix(e.lastCourseAccess),
        activitiesCompleted: e.activitiesCompleted,
        activitiesTotal: e.activitiesTotal,
        evaluationsCompleted: e.evaluationsCompleted,
        evaluationsTotal: e.evaluationsTotal,
        finalGrade: e.finalGrade,
        coursePercentage: e.coursePercentage,
        courseScoreOutOf10: e.courseScoreOutOf10,
        forumMessageCount: e.forumMessageCount,
        gradeItems: gradeItems.map((g) => ({
          ...g,
          feedback: anon ? anon.freeText(g?.feedback) : g?.feedback,
        })),
        syncedAt: e.syncedAt.toISOString(),
      };
    });
  }

  /** Página vacía para que el cliente no falle (ya no se usa para activity-completions, queda por si hace falta otro stub). */
  async notYetAvailable(client: ApiClient, code: string, query: PageQuery) {
    await this.platform(client, code);
    parseQuery(query);
    return { data: [], nextCursor: null };
  }

  /** Página de finalización de cada actividad, por alumno y curso (core_completion_get_activities_completion_status). */
  async activityCompletions(client: ApiClient, code: string, query: PageQuery) {
    const platform = await this.platform(client, code);
    const q = parseQuery(query);
    const rows = await this.prisma.activityCompletion.findMany({
      where: {
        platformId: platform.id,
        ...(q.courseId !== null ? { courseId: q.courseId } : {}),
        ...(q.changedSince ? { changedAt: { gt: q.changedSince } } : {}),
        ...(q.afterId ? { id: { gt: q.afterId } } : {}),
      },
      orderBy: { id: 'asc' },
      take: q.limit + 1,
    });
    return toPage(rows, q.limit, (a) => ({
      platform: platform.code,
      courseId: a.courseId,
      userId: a.userId,
      activityId: a.activityId,
      activityType: a.activityType,
      isCompleted: a.isCompleted,
      completedAt: isoFromUnix(a.completedAt),
      changedAt: a.changedAt.toISOString(),
    }));
  }

  /** Página de sesiones de Zoom (ocurrencias de reuniones) de la plataforma. */
  async zoomSessions(client: ApiClient, code: string, query: PageQuery) {
    const platform = await this.platform(client, code);
    const q = parseQuery(query);
    const rows = await this.prisma.zoomSession.findMany({
      where: {
        platformId: platform.id,
        ...(q.courseId !== null ? { courseId: q.courseId } : {}),
        ...(q.changedSince ? { syncedAt: { gt: q.changedSince } } : {}),
        ...(q.afterId ? { id: { gt: q.afterId } } : {}),
      },
      orderBy: { id: 'asc' },
      take: q.limit + 1,
    });
    return toPage(rows, q.limit, (s) => ({
      platform: platform.code,
      sessionId: s.moodleSessionId,
      courseId: s.courseId || null, // 0 en Moodle = la actividad se borró
      cmId: s.cmId || null,
      zoomId: s.zoomId || null,
      activityName: s.activityName,
      meetingId: s.meetingId,
      uuid: s.uuid,
      topic: s.topic,
      webinar: s.webinar,
      startAt: s.startTime.toISOString(),
      endAt: s.endTime.toISOString(),
      durationMinutes: s.durationMinutes,
      totalMinutes: s.totalMinutes,
      participantsCount: s.participantsCount,
      changedAt: s.syncedAt.toISOString(),
    }));
  }

  /** Página de conexiones a sesiones de Zoom (un tramo por entrada/salida). */
  async zoomParticipants(client: ApiClient, code: string, query: PageQuery) {
    const platform = await this.platform(client, code);
    const anon = this.anonymizer(client);
    const q = parseQuery(query);
    const rows = await this.prisma.zoomParticipant.findMany({
      where: {
        platformId: platform.id,
        ...(q.courseId !== null || q.changedSince
          ? {
              session: {
                ...(q.courseId !== null ? { courseId: q.courseId } : {}),
                ...(q.changedSince ? { syncedAt: { gt: q.changedSince } } : {}),
              },
            }
          : {}),
        ...(q.afterId ? { id: { gt: q.afterId } } : {}),
      },
      include: { session: { select: { moodleSessionId: true, courseId: true, syncedAt: true } } },
      orderBy: { id: 'asc' },
      take: q.limit + 1,
    });
    return toPage(rows, q.limit, (p) => ({
      platform: platform.code,
      participantId: p.moodleRowId,
      sessionId: p.session.moodleSessionId,
      courseId: p.session.courseId || null,
      userId: p.userId, // null = Zoom no lo pudo casar con un usuario de Moodle
      zoomUserId: anon ? anon.opaqueId(p.zoomUserId) : p.zoomUserId,
      name: anon ? anon.fullName(p.name) : p.name,
      email: anon ? anon.email(p.email) : p.email,
      joinAt: p.joinTime.toISOString(),
      leaveAt: p.leaveTime.toISOString(),
      durationSeconds: p.durationSeconds,
      changedAt: p.session.syncedAt.toISOString(),
    }));
  }

  // ─────────────── Control Asistencia (módulo attendance/, de Pablo) ───────────────
  // Datos de los cursos dados de alta en Control Asistencia: itinerarios,
  // cursos con sus reglas por grupo, resultado por alumno y actividad diaria
  // calculada desde el registro de Moodle (local_wsgetlog). Solo existen para
  // los cursos registrados ahí, no para todos los de la plataforma.

  /** Página de itinerarios de Control Asistencia; courseId filtra por el curso padre. */
  async attendanceItineraries(client: ApiClient, code: string, query: PageQuery) {
    const platform = await this.platform(client, code);
    const q = parseQuery(query);
    const rows = await this.prisma.attendanceItinerary.findMany({
      where: {
        platformId: platform.id,
        ...(q.courseId !== null ? { parentCourseId: q.courseId } : {}),
        ...(q.changedSince ? { updatedAt: { gt: q.changedSince } } : {}),
        ...(q.afterId ? { id: { gt: q.afterId } } : {}),
      },
      orderBy: { id: 'asc' },
      take: q.limit + 1,
    });
    return toPage(rows, q.limit, (i) => ({
      platform: platform.code,
      itineraryId: i.id,
      name: i.name,
      parentCourseId: i.parentCourseId,
      entityName: i.entityName,
      cif: i.cif,
      createdAt: i.createdAt.toISOString(),
      changedAt: i.updatedAt.toISOString(),
    }));
  }

  /** Página de cursos de Control Asistencia con sus reglas por grupo; changedSince mira también las reglas. */
  async attendanceCourses(client: ApiClient, code: string, query: PageQuery) {
    const platform = await this.platform(client, code);
    const q = parseQuery(query);
    const rows = await this.prisma.attendanceCourse.findMany({
      where: {
        platformId: platform.id,
        ...(q.courseId !== null ? { moodleCourseId: q.courseId } : {}),
        ...(q.changedSince
          ? {
              OR: [
                { updatedAt: { gt: q.changedSince } },
                { groupRules: { some: { updatedAt: { gt: q.changedSince } } } },
              ],
            }
          : {}),
        ...(q.afterId ? { id: { gt: q.afterId } } : {}),
      },
      include: { groupRules: { orderBy: { moodleGroupId: 'asc' } } },
      orderBy: { id: 'asc' },
      take: q.limit + 1,
    });
    return toPage(rows, q.limit, (c) => {
      const changed = [c.updatedAt, ...c.groupRules.map((r) => r.updatedAt)].reduce((a, b) => (b > a ? b : a));
      return {
        platform: platform.code,
        courseId: c.moodleCourseId,
        attendanceCourseId: c.id,
        itineraryId: c.itineraryId,
        shortname: c.shortname,
        fullname: c.fullname,
        entityName: c.entityName,
        cif: c.cif,
        startAt: c.startDate?.toISOString() ?? null,
        endAt: c.endDate?.toISOString() ?? null,
        minMinutes: c.minMinutes,
        globalThreshold: c.globalThreshold,
        totalHours: c.totalHours,
        scheduleTime: c.scheduleTime,
        holidays: c.holidays,
        sortOrder: c.sortOrder,
        groupRules: c.groupRules.map((r) => ({
          groupId: r.moodleGroupId,
          groupName: r.groupName,
          startAt: r.startDate.toISOString(),
          endAt: r.endDate.toISOString(),
          scheduleTime: r.scheduleTime,
          holidays: r.holidays,
          minMinutesPerDay: r.minMinutesPerDay,
          globalAttendancePercent: r.globalAttendancePercent,
          changedAt: r.updatedAt.toISOString(),
        })),
        registeredAt: c.registeredAt.toISOString(),
        changedAt: changed.toISOString(),
      };
    });
  }

  /** Página de resultados de asistencia (última sincronización) por alumno y curso. */
  async attendanceResults(client: ApiClient, code: string, query: PageQuery) {
    const platform = await this.platform(client, code);
    const anon = this.anonymizer(client);
    const q = parseQuery(query);
    const rows = await this.prisma.attendanceResult.findMany({
      where: {
        course: {
          platformId: platform.id,
          ...(q.courseId !== null ? { moodleCourseId: q.courseId } : {}),
        },
        ...(q.changedSince ? { processedAt: { gt: q.changedSince } } : {}),
        ...(q.afterId ? { id: { gt: q.afterId } } : {}),
      },
      include: { course: { select: { id: true, moodleCourseId: true } }, _count: { select: { days: true } } },
      orderBy: { id: 'asc' },
      take: q.limit + 1,
    });
    return toPage(rows, q.limit, (r) => ({
      platform: platform.code,
      courseId: r.course.moodleCourseId,
      userId: r.moodleUserId,
      attendanceCourseId: r.course.id,
      groupName: r.groupName,
      totalMinutes: r.totalMinutes,
      daysWithActivity: r._count.days,
      username: anon ? anon.username(r.username) : r.username,
      fullname: anon ? anon.fullName(r.fullname) : r.fullname,
      changedAt: r.processedAt.toISOString(),
    }));
  }

  /**
   * Actividad diaria por alumno y curso (el `daily-activity` del contrato de
   * ÁTICA), de los cursos de Control Asistencia: minutos conectados
   * calculados desde el registro de Moodle (local_wsgetlog) con el criterio
   * de Control Asistencia (los ratos entre acciones seguidas, con un máximo
   * de inactividad: AttendanceDefaults.idleMinutes, 30 por defecto).
   * `actions` = número de eventos de ese día. Lectura por rango de días.
   */
  async dailyActivity(client: ApiClient, code: string, query: PageQuery) {
    const platform = await this.platform(client, code);
    const q = parseQuery(query);
    const { from, to } = parseDayRange(query);
    const rows = await this.prisma.attendanceDay.findMany({
      where: {
        result: {
          course: {
            platformId: platform.id,
            ...(q.courseId !== null ? { moodleCourseId: q.courseId } : {}),
          },
        },
        ...(from || to ? { date: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
        ...(q.afterId ? { id: { gt: q.afterId } } : {}),
      },
      include: {
        result: {
          select: { moodleUserId: true, groupName: true, processedAt: true, course: { select: { id: true, moodleCourseId: true } } },
        },
      },
      orderBy: { id: 'asc' },
      take: q.limit + 1,
    });
    return toPage(rows, q.limit, (d) => {
      const events = Array.isArray(d.events) ? (d.events as unknown[]) : [];
      return {
        platform: platform.code,
        courseId: d.result.course.moodleCourseId,
        userId: d.result.moodleUserId,
        date: d.date.toISOString().slice(0, 10),
        connectedMinutes: d.minutes,
        firstAccessAt: d.firstTimestamp?.toISOString() ?? null,
        lastAccessAt: d.lastTimestamp?.toISOString() ?? null,
        actions: events.length,
        source: 'control_asistencia',
        attendanceCourseId: d.result.course.id,
        groupName: d.result.groupName,
        events: events
          .map((e) => (typeof e === 'number' || typeof e === 'string' ? new Date(e as any) : null))
          .filter((e): e is Date => !!e && !Number.isNaN(e.getTime()))
          .map((e) => e.toISOString()),
        calculatedAt: d.result.processedAt.toISOString(),
      };
    });
  }
}
