import { ConflictException, Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { MoodleClient } from './moodle-client.service';

// Sesiones por llamada al web service. Una sesion grande trae ~60 tramos de
// participante, asi que 200 sesiones son ~12k filas: respuesta de pocos MB.
const PAGE_SIZE = 200;
// Tope de paginas por corrida: con PAGE_SIZE 200 son 40.000 sesiones, mas
// que cualquier plataforma actual (la mayor tiene ~2.000). Evita un bucle
// infinito si el plugin devolviera siempre hasmore=true por un fallo.
const MAX_PAGES = 200;

// Mensajes con los que Moodle responde cuando la funcion no existe (plugin
// sin instalar) o no esta en el servicio del token (instalado pero sin
// anadir al servicio de Insights). Cualquier otro fallo es un 'error' real.
// El texto depende del idioma del sitio ("Can't find data record in database
// table external_functions" / "No se puede encontrar registro de datos en la
// tabla external_functions..."), por eso se busca el nombre de la tabla, que
// solo sale en ese error.
const PLUGIN_MISSING_PATTERNS = [
  /external_functions/i,
  /access control exception/i,
  /control de acceso/i,
  /accessexception/i,
];

export type AttendanceSyncResult = {
  status: 'ok' | 'plugin_missing' | 'error';
  sessionsAdded: number;
  participantsAdded: number;
  error?: string;
};

function toDate(unixSeconds: number): Date {
  return new Date((Number(unixSeconds) || 0) * 1000);
}

/**
 * Copia en Postgres la asistencia de Zoom de una plataforma, leyendo el web
 * service del plugin local_insightsattendance (que a su vez lee lo que
 * mod_zoom ya guarda en Moodle). Incremental: pide solo las sesiones con id
 * de Moodle mayor que la ultima guardada. Una sesion llega una sola vez y
 * con todos sus participantes, asi que no hace falta actualizar nada viejo;
 * `full` borra lo de la plataforma y lo vuelve a traer entero (por si en
 * Moodle se rehizo el informe de alguna sesion pasada).
 *
 * Nunca lanza por un fallo de Moodle: devuelve el estado y lo guarda en la
 * plataforma (attendanceStatus/attendanceError), porque la mayoria de
 * plataformas no tendran el plugin y eso no debe romper la sincronizacion
 * nocturna completa.
 */
@Injectable()
export class ZoomAttendanceSyncService {
  private running = new Set<string>();

  constructor(private prisma: PrismaService) {}

  isRunning(platformId: string) {
    return this.running.has(platformId);
  }

  async syncPlatform(
    platform: { id: string; url: string; token: string; name: string },
    options: { full?: boolean } = {},
  ): Promise<AttendanceSyncResult> {
    if (this.running.has(platform.id)) {
      throw new ConflictException('Ya hay una sincronización de asistencia en curso para esta plataforma.');
    }
    this.running.add(platform.id);
    try {
      return await this.doSync(platform, options);
    } finally {
      this.running.delete(platform.id);
    }
  }

  private async doSync(
    platform: { id: string; url: string; token: string; name: string },
    options: { full?: boolean },
  ): Promise<AttendanceSyncResult> {
    const client = new MoodleClient(platform.url, platform.token);
    let sessionsAdded = 0;
    let participantsAdded = 0;

    try {
      // Primera pagina ANTES de borrar nada: si el plugin no esta, un
      // "full" no debe dejar la plataforma sin los datos que ya tenia.
      let sinceId = 0;
      if (!options.full) {
        const last = await this.prisma.zoomSession.aggregate({
          where: { platformId: platform.id },
          _max: { moodleSessionId: true },
        });
        sinceId = last._max.moodleSessionId ?? 0;
      }
      let page = await client.getZoomAttendance(sinceId, PAGE_SIZE);

      if (options.full) {
        await this.prisma.zoomSession.deleteMany({ where: { platformId: platform.id } });
      }

      for (let n = 0; n < MAX_PAGES; n++) {
        // Una respuesta sin la forma esperada NO es "0 sesiones": el
        // 2026-12-14, recien instalado el plugin, 4 plataformas devolvieron
        // algo vacio sin excepcion y se dieron por sincronizadas sin datos.
        if (!page || typeof page !== 'object' || !Array.isArray(page.sessions)) {
          throw new Error(`Respuesta inesperada del web service de asistencia: ${JSON.stringify(page)?.slice(0, 200)}`);
        }
        const sessions: any[] = page.sessions;
        if (sessions.length) {
          const added = await this.savePage(platform.id, sessions);
          sessionsAdded += added.sessions;
          participantsAdded += added.participants;
        }
        if (!page?.hasmore || !sessions.length) break;
        page = await client.getZoomAttendance(Number(page.lastid), PAGE_SIZE);
      }

      await this.prisma.platform.update({
        where: { id: platform.id },
        data: { attendanceSyncedAt: new Date(), attendanceStatus: 'ok', attendanceError: null },
      });
      return { status: 'ok', sessionsAdded, participantsAdded };
    } catch (err: any) {
      const message = String(err?.message || err);
      const status = PLUGIN_MISSING_PATTERNS.some((re) => re.test(message)) ? 'plugin_missing' : 'error';
      await this.prisma.platform.update({
        where: { id: platform.id },
        data: { attendanceSyncedAt: new Date(), attendanceStatus: status, attendanceError: message.slice(0, 1000) },
      });
      return { status, sessionsAdded, participantsAdded, error: message };
    }
  }

  // Guarda una pagina en una transaccion: o entran la sesion y todos sus
  // participantes, o nada (si no, una sesion a medias nunca se completaria,
  // porque la siguiente corrida empieza despues de su id).
  private async savePage(platformId: string, sessions: any[]) {
    const existing = await this.prisma.zoomSession.findMany({
      where: { platformId, moodleSessionId: { in: sessions.map((s) => Number(s.id)) } },
      select: { moodleSessionId: true },
    });
    const skip = new Set(existing.map((e) => e.moodleSessionId));

    const sessionRows: any[] = [];
    const participantRows: any[] = [];
    for (const s of sessions) {
      if (skip.has(Number(s.id))) continue;
      const sessionId = randomUUID();
      sessionRows.push({
        id: sessionId,
        platformId,
        moodleSessionId: Number(s.id),
        courseId: Number(s.courseid) || 0,
        cmId: Number(s.cmid) || 0,
        zoomId: Number(s.zoomid) || 0,
        activityName: s.activityname || '',
        meetingId: String(s.meetingid ?? ''),
        uuid: s.uuid || '',
        topic: s.topic || '',
        webinar: Boolean(Number(s.webinar)),
        startTime: toDate(s.starttime),
        endTime: toDate(s.endtime),
        durationMinutes: Number(s.duration) || 0,
        totalMinutes: Number(s.totalminutes) || 0,
        participantsCount: Number(s.participantscount) || 0,
      });
      for (const p of Array.isArray(s.participants) ? s.participants : []) {
        participantRows.push({
          sessionId,
          platformId,
          moodleRowId: Number(p.id),
          userId: Number(p.userid) > 0 ? Number(p.userid) : null,
          zoomUserId: p.zoomuserid || '',
          name: p.name || '',
          email: p.email || '',
          joinTime: toDate(p.jointime),
          leaveTime: toDate(p.leavetime),
          durationSeconds: Number(p.duration) || 0,
        });
      }
    }
    if (!sessionRows.length) return { sessions: 0, participants: 0 };

    await this.prisma.$transaction([
      this.prisma.zoomSession.createMany({ data: sessionRows }),
      this.prisma.zoomParticipant.createMany({ data: participantRows, skipDuplicates: true }),
    ]);
    return { sessions: sessionRows.length, participants: participantRows.length };
  }
}
