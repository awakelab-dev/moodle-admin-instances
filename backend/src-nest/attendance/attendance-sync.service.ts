import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { AttendanceAccessService } from './attendance-access.service';
import { AttendanceDefaultsService } from './attendance-defaults.service';
import { reconstruirMinutosSesion } from './calc/session-calc';
import { madridDateKey, madridWallTimeToMs } from './calc/madrid-time';
import type { PublicUser } from '../auth/auth.service';

interface DayItem {
  fecha: string;
  minutos: number;
  firstTs: number;
  lastTs: number;
  events: number[];
}

interface UserAgg {
  username: string;
  fullname: string;
  moodleUserId: number;
  groupName: string;
  moodleGroupId: number | null;
  diasDetalle: DayItem[];
}

const normKey = (v: any) => String(v ?? '').trim().toLowerCase();

// Puerto función a función de `GET /api/dailystats/:courseId` del original
// (server.ts líneas 358-815): recolecta accesos vía core_reportbuilder (si el
// informe equivalente al "12" está configurado), lastcourseaccess y, como
// fuente principal cuando está disponible, el plugin `local_wsgetlog`;
// reconstruye sesiones con `reconstruirMinutosSesion` y persiste el
// resultado en una sola transacción (pedido explícito del instructor: el
// original hacía delete+insert sin transacción).
//
// Cambios intencionados respecto al original:
//  - Las reglas de horario/umbral se resuelven por `moodleGroupId`, no por
//    nombre de grupo (ver AttendanceGroupRule en schema.prisma).
//  - Día calendario calculado con `madridDateKey` (Europe/Madrid explícita),
//    no con `Date.getFullYear()/getMonth()/getDate()` del proceso.
//  - No existe `isDemo`: cada sync reemplaza todos los resultados del curso.
@Injectable()
export class AttendanceSyncService {
  private readonly logger = new Logger(AttendanceSyncService.name);

  constructor(
    private prisma: PrismaService,
    private access: AttendanceAccessService,
    private defaults: AttendanceDefaultsService,
  ) {}

  private nightlyRunning = false;

  /**
   * Sincronización nocturna de Control Asistencia: todos los cursos
   * registrados de plataformas activas, uno detrás de otro. La app original
   * solo sincronizaba al pulsar el botón; sin esto, los datos (y lo que lee
   * Ática por /api/v1) solo eran tan recientes como el último clic.
   *
   * 05:00 hora de España: el día anterior ya está completo. Es ligera (~1 s
   * por curso), así que puede coincidir con el sync nocturno de plataformas
   * de las 00:00 sin problema. Un fallo en un curso no para los demás.
   */
  @Cron('0 5 * * *', { timeZone: 'Europe/Madrid', name: 'nightly-attendance-sync' })
  async syncAllCourses() {
    if (this.nightlyRunning) {
      this.logger.warn('Sync nocturno de Control Asistencia omitido: el anterior sigue en curso.');
      return;
    }
    this.nightlyRunning = true;
    const started = Date.now();
    try {
      const courses = await this.prisma.attendanceCourse.findMany({
        where: { platform: { isActive: true } },
        select: { id: true, moodleCourseId: true, platform: { select: { code: true } } },
        orderBy: [{ platformId: 'asc' }, { moodleCourseId: 'asc' }],
      });
      let ok = 0;
      const failed: string[] = [];
      for (const c of courses) {
        const label = `${c.platform.code ?? '?'}/${c.moodleCourseId}`;
        try {
          await this.syncCourse(c.id, null);
          ok++;
        } catch (err: any) {
          failed.push(label);
          this.logger.warn(`Sync nocturno de Control Asistencia: falló ${label}: ${err?.message}`);
        }
      }
      const secs = Math.round((Date.now() - started) / 1000);
      this.logger.log(`✓ Sync nocturno de Control Asistencia: ${ok}/${courses.length} cursos en ${secs}s${failed.length ? ` (fallaron: ${failed.join(', ')})` : ''}.`);
    } finally {
      this.nightlyRunning = false;
    }
  }

  /** `currentUser` null = sync nocturno del sistema (sin comprobación de acceso por usuario). */
  async syncCourse(courseId: string, currentUser: PublicUser | null) {
    const course = await this.access.getPlatformForCourse(courseId);
    if (currentUser) await this.access.assertPlatformAllowed(currentUser, course.platformId);
    const platform = course.platform;
    const client = this.access.clientFor(platform);
    const defaults = await this.defaults.get();

    const groupRules = await this.prisma.attendanceGroupRule.findMany({ where: { courseId } });
    const ruleByGroupId = new Map(groupRules.map((r) => [r.moodleGroupId, r]));
    const horarioCursoDefault = course.scheduleTime || '00:00 - 23:59';

    const enrolled: any[] = await client.call('core_enrol_get_enrolled_users', { courseid: course.moodleCourseId });

    const byUser = new Map<string, UserAgg>();
    const userIdToUsername = new Map<number, string>();

    // Moodle solo devuelve `username` si el token puede ver todos los datos de
    // cualquier usuario del sitio (moodle/user:viewalldetails). Un token de
    // asistencia restringido a sus cursos no lo tiene, así que el username se
    // toma de los usuarios que Insights ya guarda (sync nocturna con el token
    // general) y, solo si falta ahí, del id de Moodle.
    const enrolledIds = (enrolled || []).map((u: any) => Number(u?.id)).filter((id: number) => id > 0);
    const knownUsernames = new Map<number, string>(
      (await this.prisma.moodleUser.findMany({
        where: { platformId: course.platformId, userId: { in: enrolledIds } },
        select: { userId: true, username: true },
      })).map((m) => [m.userId, m.username]),
    );

    for (const u of enrolled) {
      const uname = normKey(u?.username) || normKey(knownUsernames.get(Number(u?.id))) || normKey(u?.id);
      if (!uname) continue;
      const fullname = String(u?.fullname ?? `${u?.firstname ?? ''} ${u?.lastname ?? ''}`).trim() || uname;
      userIdToUsername.set(u.id, uname);

      let groupName = 'Sin Grupo';
      let moodleGroupId: number | null = null;
      const groups = Array.isArray(u?.groups) ? u.groups : [];
      if (groups.length > 0) {
        groupName = String(groups[0]?.name ?? 'Sin Grupo');
        moodleGroupId = Number(groups[0]?.id) || null;
      }

      byUser.set(uname, {
        username: uname,
        fullname,
        moodleUserId: Number(u.id),
        groupName,
        moodleGroupId,
        diasDetalle: [],
      });
    }

    // Grupos "profundos": completa el grupo de alumnos que Moodle no devolvió
    // en core_enrol_get_enrolled_users (p. ej. matriculados por una regla
    // condicional). No sobreescribe si ya se resolvió un grupo arriba.
    try {
      const courseGroups: any[] = await client.call('core_group_get_course_groups', { courseid: course.moodleCourseId });
      if (Array.isArray(courseGroups) && courseGroups.length > 0) {
        const memberParams: Record<string, any> = {};
        courseGroups.forEach((g: any, i: number) => { memberParams[`groupids[${i}]`] = g.id; });
        const membersByGroup: any[] = await client.call('core_group_get_group_members', memberParams);
        const groupById = new Map(courseGroups.map((g: any) => [Number(g.id), g]));
        for (const m of membersByGroup || []) {
          const group = groupById.get(Number(m.groupid));
          if (!group) continue;
          for (const uid of m.userids || []) {
            const uname = userIdToUsername.get(uid);
            const agg = uname ? byUser.get(uname) : undefined;
            if (agg && agg.groupName === 'Sin Grupo') {
              agg.groupName = String(group.name);
              agg.moodleGroupId = Number(group.id);
            }
          }
        }
      }
    } catch (e: any) {
      this.logger.warn(`Sync ${courseId}: no se pudieron resolver grupos profundos: ${e?.message}`);
    }

    // Red de seguridad: hereda grupos desde cursos origen de reglas
    // condicionales, para alumnos matriculados automáticamente sin grupo.
    try {
      const condRules: any[] = await client.call('enrol_courseapproval_get_instances', { courseid: course.moodleCourseId });
      if (Array.isArray(condRules) && condRules.length > 0) {
        const destUserIds = enrolled.map((u: any) => Number(u.id));
        for (const rule of condRules) {
          if (!rule.sourcecourseid) continue;
          try {
            await this.inheritGroupsForUsers(client, Number(rule.sourcecourseid), Number(course.moodleCourseId), destUserIds, { preCreateAllGroups: true });
          } catch (eRule: any) {
            this.logger.warn(`Sync ${courseId}: no se heredaron grupos desde curso origen ${rule.sourcecourseid}: ${eRule?.message}`);
          }
        }
      }
    } catch {
      // enrol_courseapproval puede no estar instalado — no es un error.
    }

    const registrarEvento = (agg: UserAgg, tsMs: number) => {
      const fecha = madridDateKey(tsMs);
      let dia = agg.diasDetalle.find((d) => d.fecha === fecha);
      if (!dia) {
        dia = { fecha, minutos: 0, firstTs: tsMs, lastTs: tsMs, events: [] };
        agg.diasDetalle.push(dia);
      }
      if (tsMs < dia.firstTs) dia.firstTs = tsMs;
      if (tsMs > dia.lastTs) dia.lastTs = tsMs;
      dia.events.push(tsMs);
    };

    // Fuente secundaria: informe Report Builder equivalente al "12" del
    // original (usuario, curso, último acceso), si la plataforma tiene uno
    // configurado. Se omite si el plugin de logs puede usarse (más abajo).
    let logPluginAvailable = false;
    try {
      await client.call('local_wsgetlog_get_logs', { courseid: course.moodleCourseId, since: 0, until: 0, userid: 0, limit: 1 });
      logPluginAvailable = true;
    } catch {
      logPluginAvailable = false;
    }

    if (!logPluginAvailable && platform.attendanceReportBuilderId) {
      try {
        const rows = await this.fetchReportRows(client, platform.attendanceReportBuilderId, course.shortname);
        for (const row of rows) {
          const uname = row.username;
          const agg = uname ? byUser.get(uname) : undefined;
          if (agg && row.tsMs > 0) registrarEvento(agg, row.tsMs);
        }
      } catch (e: any) {
        this.logger.warn(`Sync ${courseId}: informe Report Builder no accesible: ${e?.message}`);
      }

      for (const u of enrolled) {
        const uname = userIdToUsername.get(u?.id);
        const agg = uname ? byUser.get(uname) : undefined;
        const lca = Number(u?.lastcourseaccess ?? 0);
        if (agg && lca > 0) registrarEvento(agg, lca * 1000);
      }
    }

    if (logPluginAvailable) {
      const windowStart = Math.floor(Date.now() / 1000) - defaults.logWindowDays * 24 * 60 * 60;
      try {
        const logsData: any = await client.call('local_wsgetlog_get_logs', {
          courseid: course.moodleCourseId,
          since: windowStart,
          until: 0,
          userid: 0,
          limit: 50000,
        });
        const entries: any[] = Array.isArray(logsData) ? logsData : logsData?.logs || logsData?.events || [];
        for (const entry of entries) {
          const userId = Number(entry.userid ?? entry.relateduserid ?? entry.realuserid);
          const uname = userIdToUsername.get(userId);
          const agg = uname ? byUser.get(uname) : undefined;
          const tsSec = Number(entry.timecreated ?? entry.time ?? 0);
          if (agg && tsSec > 0) registrarEvento(agg, tsSec * 1000);
        }
      } catch (e: any) {
        this.logger.warn(`Sync ${courseId}: error leyendo local_wsgetlog_get_logs: ${e?.message}`);
      }
    }

    for (const agg of byUser.values()) {
      const rule = agg.moodleGroupId != null ? ruleByGroupId.get(agg.moodleGroupId) : undefined;
      const horario = rule?.scheduleTime || horarioCursoDefault;
      const idleMinutes = rule ? undefined : defaults.idleMinutes; // reconstruirMinutosSesion ya trae 30 por defecto
      for (const dia of agg.diasDetalle) {
        dia.minutos = reconstruirMinutosSesion(dia.events, horario, idleMinutes ?? defaults.idleMinutes);
      }
    }

    // Todos los matriculados, también los que no tienen actividad (0 minutos,
    // sin días), como la app original: un alumno que no entra debe aparecer
    // como ausente en informes y en la API, no desaparecer.
    const results = Array.from(byUser.values());

    await this.prisma.$transaction(async (tx) => {
      await tx.attendanceResult.deleteMany({ where: { courseId } });
      for (const agg of results) {
        const totalMinutes = agg.diasDetalle.reduce((sum, d) => sum + d.minutos, 0);
        await tx.attendanceResult.create({
          data: {
            courseId,
            moodleUserId: agg.moodleUserId,
            username: agg.username,
            fullname: agg.fullname,
            groupName: agg.groupName,
            moodleGroupId: agg.moodleGroupId,
            totalMinutes,
            processedAt: new Date(),
            days: {
              create: agg.diasDetalle.map((d) => ({
                date: new Date(d.fecha + 'T00:00:00Z'),
                minutes: d.minutos,
                firstTimestamp: new Date(d.firstTs),
                lastTimestamp: new Date(d.lastTs),
                events: d.events as unknown as object,
              })),
            },
          },
        });
      }
    });

    return { processed: results.length, courseId };
  }

  private async fetchReportRows(client: any, reportId: number, courseShortname: string) {
    const pageSize = 1000;
    let page = 0;
    let hasMore = true;
    const out: { username: string; tsMs: number }[] = [];
    const normFront = courseShortname.toLowerCase();

    while (hasMore) {
      const data: any = await client.call('core_reportbuilder_retrieve_report', { reportid: reportId, perpage: pageSize, page });
      const rows: any[] = data?.data?.rows || data?.rows || [];
      const totalRows = Number(data?.data?.totalrowcount ?? 0);

      for (const row of rows) {
        const cells = row.columns || [];
        const toText = (cell: any) => (typeof cell === 'string' ? cell : cell?.displayvalue ?? cell?.value ?? '');
        const username = normKey(toText(cells[0]));
        const courseVal = String(toText(cells[1]) || '').toLowerCase();
        const dateTextRaw = String(toText(cells[2]) || '');
        if (!username) continue;
        if (!courseVal.includes(normFront) && !normFront.includes(courseVal)) continue;
        if (!dateTextRaw || /^(never|nunca)$/i.test(dateTextRaw)) continue;
        const tsMs = this.parseSpanishDate(dateTextRaw);
        if (tsMs > 0) out.push({ username, tsMs });
      }

      if (rows.length < pageSize || out.length + rows.length >= totalRows) hasMore = false;
      else page++;
    }
    return out;
  }

  // Puerto literal de `parseSpanishDate` del original (server.ts ~615-642).
  private parseSpanishDate(dateStr: string): number {
    const meses: Record<string, number> = {
      enero: 0, febrero: 1, marzo: 2, abril: 3, mayo: 4, junio: 5, julio: 6, agosto: 7, septiembre: 8, octubre: 9, noviembre: 10, diciembre: 11,
      january: 0, february: 1, march: 2, april: 3, may: 4, june: 5, july: 6, august: 7, september: 8, october: 9, november: 10, december: 11,
    };
    try {
      const clean = dateStr.toLowerCase().replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
      let match = clean.match(/(\d{1,2}) de ([a-zñ]+) de (\d{4}) (\d{1,2}):(\d{2})/);
      if (!match) match = clean.match(/(\d{1,2}) ([a-z]+) (\d{4}) (\d{1,2}):(\d{2})/);
      if (match) {
        const dia = parseInt(match[1], 10);
        const anio = parseInt(match[3], 10);
        let hora = parseInt(match[4], 10);
        const min = parseInt(match[5], 10);
        if (clean.includes('pm') && hora < 12) hora += 12;
        if (clean.includes('am') && hora === 12) hora = 0;
        // Europe/Madrid explícita, no la TZ del proceso (cambio #7).
        return madridWallTimeToMs(anio, (meses[match[2]] ?? 0) + 1, dia, hora, min);
      }
    } catch {
      // fecha no parseable — se ignora este acceso
    }
    return 0;
  }

  // Puerto de `inheritGroupsForUsers` del original (server.ts ~2637-2763),
  // usando MoodleClient en vez de axios directo.
  async inheritGroupsForUsers(
    client: any,
    sourceCourseId: number,
    destCourseId: number,
    userIds: number[],
    opts?: { preCreateAllGroups?: boolean },
  ): Promise<{ groupsCreated: number; membershipsAdded: number }> {
    const summary = { groupsCreated: 0, membershipsAdded: 0 };
    const preCreate = opts?.preCreateAllGroups ?? false;
    if (!sourceCourseId || !destCourseId) return summary;
    if (!preCreate && (!userIds || userIds.length === 0)) return summary;

    const userIdSet = new Set((userIds || []).map(Number));
    const srcGroups: any[] = await client.call('core_group_get_course_groups', { courseid: sourceCourseId });
    if (!Array.isArray(srcGroups) || srcGroups.length === 0) return summary;

    const memberParams: Record<string, any> = {};
    srcGroups.forEach((g: any, i: number) => { memberParams[`groupids[${i}]`] = g.id; });
    const membersByGroup: any[] = await client.call('core_group_get_group_members', memberParams);

    const relevantByGroup = new Map<number, number[]>();
    for (const m of membersByGroup || []) {
      const relevant = (m.userids || []).map(Number).filter((uid: number) => userIdSet.has(uid));
      if (relevant.length > 0) relevantByGroup.set(Number(m.groupid), relevant);
    }
    if (relevantByGroup.size === 0 && !preCreate) return summary;

    const destGroups: any[] = await client.call('core_group_get_course_groups', { courseid: destCourseId });
    const destIdByName = new Map<string, number>();
    (destGroups || []).forEach((g: any) => destIdByName.set(g.name, g.id));

    const srcGroupById = new Map(srcGroups.map((g: any) => [Number(g.id), g]));
    const membersToAdd: { groupid: number; userid: number }[] = [];
    const groupIdsToProcess: number[] = preCreate ? srcGroups.map((g: any) => Number(g.id)) : Array.from(relevantByGroup.keys());

    for (const srcGroupId of groupIdsToProcess) {
      const srcGroup = srcGroupById.get(srcGroupId);
      if (!srcGroup) continue;
      let destGroupId = destIdByName.get(srcGroup.name);
      if (!destGroupId) {
        const created: any = await client.call('core_group_create_groups', {
          'groups[0][courseid]': destCourseId,
          'groups[0][name]': srcGroup.name,
          'groups[0][description]': srcGroup.description || '',
          'groups[0][descriptionformat]': srcGroup.descriptionformat ?? 1,
        });
        if (Array.isArray(created) && created[0]?.id) {
          destGroupId = Number(created[0].id);
          destIdByName.set(srcGroup.name, destGroupId);
          summary.groupsCreated++;
        } else {
          continue;
        }
      }
      const relevantUsers = relevantByGroup.get(srcGroupId);
      if (relevantUsers) relevantUsers.forEach((uid) => membersToAdd.push({ groupid: destGroupId as number, userid: uid }));
    }

    if (membersToAdd.length > 0) {
      const addParams: Record<string, any> = {};
      membersToAdd.forEach((m, i) => {
        addParams[`members[${i}][groupid]`] = m.groupid;
        addParams[`members[${i}][userid]`] = m.userid;
      });
      await client.call('core_group_add_group_members', addParams);
      summary.membershipsAdded = membersToAdd.length;
    }

    return summary;
  }
}
