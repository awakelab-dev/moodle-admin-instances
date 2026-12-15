import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { ZoomAttendanceSyncService } from '../sync/zoom-attendance-sync.service';
import type { PublicUser } from '../auth/auth.service';

type Segment = { joinTime: Date; leaveTime: Date };

/**
 * Segundos reales conectados dentro de la sesion: une los tramos (quien entra
 * desde dos dispositivos tiene tramos solapados, y sumar sus duraciones daria
 * mas del 100%) y los recorta a [inicio, fin] de la sesion.
 */
export function connectedSeconds(segments: Segment[], start: Date, end: Date): number {
  const s0 = start.getTime();
  const e0 = end.getTime();
  const intervals = segments
    .map((s) => [Math.max(s.joinTime.getTime(), s0), Math.min(s.leaveTime.getTime(), e0)] as [number, number])
    .filter(([a, b]) => b > a)
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let curStart = -1;
  let curEnd = -1;
  for (const [a, b] of intervals) {
    if (a > curEnd) {
      if (curEnd > curStart) total += curEnd - curStart;
      curStart = a;
      curEnd = b;
    } else if (b > curEnd) {
      curEnd = b;
    }
  }
  if (curEnd > curStart) total += curEnd - curStart;
  return Math.round(total / 1000);
}

/** Duracion de referencia de la sesion en segundos (nunca 0, para poder dividir). */
export function sessionSeconds(session: { startTime: Date; endTime: Date; durationMinutes: number }): number {
  const byTimes = Math.round((session.endTime.getTime() - session.startTime.getTime()) / 1000);
  return Math.max(byTimes, session.durationMinutes * 60, 1);
}

// Identidad de una persona dentro de una sesion: el usuario de Moodle si Zoom
// lo asocio; si no, el nombre que muestra en Zoom (es lo mas estable: el
// email a veces viene en un tramo y en otro no, y partia a la misma persona
// en dos); el email solo si no hay nombre.
function personKey(p: { userId: number | null; email: string; name: string }) {
  if (p.userId) return `u:${p.userId}`;
  const name = p.name.trim().toLowerCase().replace(/\s+/g, ' ');
  if (name) return `n:${name}`;
  return `e:${p.email.trim().toLowerCase()}`;
}

function parseDate(value?: string): Date | undefined {
  if (!value) return undefined;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/**
 * Lecturas de "Asistencia" (Moodle Insights). Todo sale de Postgres (lo que
 * copio ZoomAttendanceSyncService), nunca de Moodle en vivo, y con el mismo
 * filtrado de plataformas permitidas que el resto de Insights.
 */
@Injectable()
export class ZoomAttendanceService {
  constructor(
    private prisma: PrismaService,
    private usersService: UsersService,
    private attendanceSync: ZoomAttendanceSyncService,
  ) {}

  private async assertPlatformAccess(currentUser: PublicUser, platformId: string) {
    const permittedIds = await this.usersService.getPermittedPlatformIds(currentUser);
    if (permittedIds && !permittedIds.includes(platformId)) {
      throw new ForbiddenException('No tienes acceso a esta plataforma.');
    }
  }

  /** Plataformas visibles con el estado de su sincronizacion de asistencia. */
  async listPlatforms(currentUser: PublicUser) {
    const permittedIds = await this.usersService.getPermittedPlatformIds(currentUser);
    const platforms = await this.prisma.platform.findMany({
      where: { isActive: true, ...(permittedIds ? { id: { in: permittedIds } } : {}) },
      select: { id: true, name: true, url: true, attendanceSyncedAt: true, attendanceStatus: true, attendanceError: true },
      orderBy: { name: 'asc' },
    });
    const stats = await this.prisma.zoomSession.groupBy({
      by: ['platformId'],
      where: { platformId: { in: platforms.map((p) => p.id) } },
      _count: { _all: true },
      _max: { startTime: true },
    });
    const statsById = new Map(stats.map((s) => [s.platformId, s]));
    return platforms.map((p) => ({
      ...p,
      sessionsCount: statsById.get(p.id)?._count._all ?? 0,
      lastSessionAt: statsById.get(p.id)?._max.startTime ?? null,
    }));
  }

  /** Cursos de una plataforma que tienen sesiones de Zoom registradas. */
  async listCourses(currentUser: PublicUser, platformId: string, from?: string, to?: string) {
    await this.assertPlatformAccess(currentUser, platformId);
    const startTime = this.rangeFilter(from, to);
    const grouped = await this.prisma.zoomSession.groupBy({
      by: ['courseId'],
      where: { platformId, ...(startTime ? { startTime } : {}) },
      _count: { _all: true },
      _min: { startTime: true },
      _max: { startTime: true },
    });
    const courses = await this.prisma.course.findMany({
      where: { platformId, courseId: { in: grouped.map((g) => g.courseId) } },
      select: { courseId: true, courseName: true, shortname: true, categoryName: true },
    });
    const byId = new Map(courses.map((c) => [c.courseId, c]));
    return grouped
      .map((g) => ({
        courseId: g.courseId,
        courseName: g.courseId === 0 ? 'Actividades borradas' : byId.get(g.courseId)?.courseName ?? `Curso ${g.courseId}`,
        shortname: byId.get(g.courseId)?.shortname ?? '',
        categoryName: byId.get(g.courseId)?.categoryName ?? '',
        sessionsCount: g._count._all,
        firstSessionAt: g._min.startTime,
        lastSessionAt: g._max.startTime,
      }))
      .sort((a, b) => (b.lastSessionAt?.getTime() ?? 0) - (a.lastSessionAt?.getTime() ?? 0));
  }

  /**
   * Hoja de asistencia de un curso: sesiones (columnas) x personas (filas),
   * con el % de cada sesion que estuvo conectada cada persona. Los alumnos
   * matriculados salen siempre (aunque no hayan ido a ninguna); el resto de
   * participantes (docentes, invitados, gente que Zoom no asocio) van aparte
   * en `others`. El umbral de "asistio" lo aplica el frontend.
   */
  async getCourseAttendance(currentUser: PublicUser, platformId: string, courseId: number, from?: string, to?: string) {
    await this.assertPlatformAccess(currentUser, platformId);
    const startTime = this.rangeFilter(from, to);

    const [sessions, enrollments, course] = await Promise.all([
      this.prisma.zoomSession.findMany({
        where: { platformId, courseId, ...(startTime ? { startTime } : {}) },
        orderBy: { startTime: 'asc' },
        include: { participants: { select: { userId: true, name: true, email: true, joinTime: true, leaveTime: true } } },
      }),
      this.prisma.courseEnrollment.findMany({
        where: { platformId, courseId },
        select: { userId: true, firstname: true, lastname: true, email: true, roles: true },
      }),
      this.prisma.course.findUnique({
        where: { platform_course_unique: { platformId, courseId } },
        select: { courseName: true, shortname: true },
      }),
    ]);

    // Sin datos de roles (la plataforma aun no paso por la sincronizacion de
    // "Cursos y Alumnos") se tratan todos los matriculados como alumnos.
    const hasRoleData = enrollments.some((e) => e.roles.length > 0);
    const enrolledById = new Map(enrollments.map((e) => [e.userId, e]));
    const studentIds = new Set(
      enrollments.filter((e) => !hasRoleData || e.roles.includes('student')).map((e) => e.userId),
    );
    const missingNames = enrollments.filter((e) => !e.firstname && !e.lastname).map((e) => e.userId);
    const moodleUsers = missingNames.length
      ? await this.prisma.moodleUser.findMany({
          where: { platformId, userId: { in: missingNames } },
          select: { userId: true, fullname: true },
        })
      : [];
    const fullnameById = new Map(moodleUsers.map((u) => [u.userId, u.fullname]));
    const displayName = (userId: number, fallback = '') => {
      const e = enrolledById.get(userId);
      const name = e ? `${e.firstname} ${e.lastname}`.trim() : '';
      return name || fullnameById.get(userId) || fallback || `Usuario ${userId}`;
    };

    type Row = { key: string; userId: number | null; name: string; email: string; roles: string[]; perSession: Record<string, number>; seconds: number };
    const students = new Map<string, Row>();
    const others = new Map<string, Row>();
    for (const userId of studentIds) {
      const e = enrolledById.get(userId)!;
      students.set(`u:${userId}`, { key: `u:${userId}`, userId, name: displayName(userId), email: e.email, roles: e.roles, perSession: {}, seconds: 0 });
    }

    const sessionRows = sessions.map((s) => {
      const total = sessionSeconds(s);
      const byPerson = new Map<string, typeof s.participants>();
      for (const p of s.participants) {
        const k = personKey(p);
        if (!byPerson.has(k)) byPerson.set(k, []);
        byPerson.get(k)!.push(p);
      }
      let studentsPresent = 0;
      for (const [k, segs] of byPerson) {
        const seconds = connectedSeconds(segs, s.startTime, s.endTime);
        const pct = Math.min(100, Math.round((seconds / total) * 1000) / 10);
        const first = segs[0];
        let row = students.get(k);
        if (row) {
          studentsPresent += 1;
        } else {
          row = others.get(k);
          if (!row) {
            const enrolled = first.userId ? enrolledById.get(first.userId) : undefined;
            row = {
              key: k,
              userId: first.userId,
              name: first.userId ? displayName(first.userId, first.name) : first.name || segs.find((x) => x.email)?.email || 'Sin nombre',
              email: enrolled?.email || segs.find((x) => x.email)?.email || '',
              roles: enrolled?.roles ?? [],
              perSession: {},
              seconds: 0,
            };
            others.set(k, row);
          }
        }
        row.perSession[s.id] = pct;
        row.seconds += seconds;
      }
      return {
        id: s.id,
        startTime: s.startTime,
        endTime: s.endTime,
        durationMinutes: Math.round(total / 60),
        activityName: s.activityName,
        topic: s.topic,
        cmId: s.cmId,
        webinar: s.webinar,
        participantsCount: byPerson.size,
        studentsPresent,
      };
    });

    const byName = (a: Row, b: Row) => a.name.localeCompare(b.name, 'es');
    return {
      courseId,
      courseName: courseId === 0 ? 'Actividades borradas' : course?.courseName ?? `Curso ${courseId}`,
      shortname: course?.shortname ?? '',
      hasRoleData,
      studentsTotal: studentIds.size,
      sessions: sessionRows,
      students: [...students.values()].sort(byName),
      others: [...others.values()].sort(byName),
    };
  }

  /** Detalle de una sesion: cada persona con su tiempo real y sus tramos. */
  async getSession(currentUser: PublicUser, sessionId: string) {
    const s = await this.prisma.zoomSession.findUnique({
      where: { id: sessionId },
      include: { participants: { orderBy: { joinTime: 'asc' } } },
    });
    if (!s) throw new NotFoundException('Sesión no encontrada.');
    await this.assertPlatformAccess(currentUser, s.platformId);

    const enrollments = await this.prisma.courseEnrollment.findMany({
      where: { platformId: s.platformId, courseId: s.courseId },
      select: { userId: true, firstname: true, lastname: true, email: true, roles: true },
    });
    const hasRoleData = enrollments.some((e) => e.roles.length > 0);
    const enrolledById = new Map(enrollments.map((e) => [e.userId, e]));
    const total = sessionSeconds(s);

    const byPerson = new Map<string, typeof s.participants>();
    for (const p of s.participants) {
      const k = personKey(p);
      if (!byPerson.has(k)) byPerson.set(k, []);
      byPerson.get(k)!.push(p);
    }
    const people = [...byPerson.values()].map((segs) => {
      const first = segs[0];
      const enrolled = first.userId ? enrolledById.get(first.userId) : undefined;
      const seconds = connectedSeconds(segs, s.startTime, s.endTime);
      return {
        userId: first.userId,
        name: enrolled ? `${enrolled.firstname} ${enrolled.lastname}`.trim() || first.name : first.name,
        zoomName: first.name,
        email: enrolled?.email || segs.find((x) => x.email)?.email || '',
        roles: enrolled?.roles ?? [],
        isStudent: Boolean(enrolled) && (!hasRoleData || enrolled!.roles.includes('student')),
        firstJoin: segs.reduce((m, x) => (x.joinTime < m ? x.joinTime : m), first.joinTime),
        lastLeave: segs.reduce((m, x) => (x.leaveTime > m ? x.leaveTime : m), first.leaveTime),
        seconds,
        pct: Math.min(100, Math.round((seconds / total) * 1000) / 10),
        segments: segs.map((x) => ({ joinTime: x.joinTime, leaveTime: x.leaveTime, durationSeconds: x.durationSeconds })),
      };
    });
    const presentIds = new Set(people.filter((p) => p.userId).map((p) => p.userId));
    const absent = enrollments
      .filter((e) => (!hasRoleData || e.roles.includes('student')) && !presentIds.has(e.userId))
      .map((e) => ({ userId: e.userId, name: `${e.firstname} ${e.lastname}`.trim() || `Usuario ${e.userId}`, email: e.email }))
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));

    const course = await this.prisma.course.findUnique({
      where: { platform_course_unique: { platformId: s.platformId, courseId: s.courseId } },
      select: { courseName: true },
    });

    return {
      id: s.id,
      platformId: s.platformId,
      courseId: s.courseId,
      courseName: course?.courseName ?? (s.courseId === 0 ? 'Actividad borrada' : `Curso ${s.courseId}`),
      activityName: s.activityName,
      topic: s.topic,
      meetingId: s.meetingId,
      webinar: s.webinar,
      startTime: s.startTime,
      endTime: s.endTime,
      durationMinutes: Math.round(total / 60),
      participantsCount: people.length,
      people: people.sort((a, b) => Number(b.isStudent) - Number(a.isStudent) || a.name.localeCompare(b.name, 'es')),
      absent,
    };
  }

  /** Sincronizacion manual (solo superadmin), solo de asistencia. */
  async syncPlatform(platformId: string, full: boolean) {
    const platform = await this.prisma.platform.findUnique({ where: { id: platformId } });
    if (!platform) throw new NotFoundException('Plataforma no encontrada.');
    return this.attendanceSync.syncPlatform(platform, { full });
  }

  // from/to llegan como YYYY-MM-DD; `to` incluye todo ese dia.
  private rangeFilter(from?: string, to?: string) {
    const gte = parseDate(from);
    const toDate = parseDate(to);
    const lt = toDate ? new Date(toDate.getTime() + 24 * 3600 * 1000) : undefined;
    if (!gte && !lt) return undefined;
    return { ...(gte ? { gte } : {}), ...(lt ? { lt } : {}) };
  }
}
