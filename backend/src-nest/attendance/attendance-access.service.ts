import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MoodleClient } from '../sync/moodle-client.service';
import { UsersService } from '../users/users.service';
import type { PublicUser } from '../auth/auth.service';

// Puerto simplificado de `getMoodleAccessConfig` del original: aquí la
// conexión SIEMPRE existe vía `Platform` (no hace falta el respaldo por
// variables de entorno MOODLE_URL/MOODLE_TOKEN del original, que solo tenía
// sentido cuando el curso no estaba registrado con sus propias credenciales).
@Injectable()
export class AttendanceAccessService {
  constructor(
    private prisma: PrismaService,
    private users: UsersService,
  ) {}

  // Nunca se serializa `platform.token`/`attendanceToken` hacia el frontend
  // — solo se usa aquí, server-side, para construir el cliente de Moodle.
  clientFor(platform: { url: string; token: string; attendanceToken: string | null }): MoodleClient {
    return new MoodleClient(platform.url, platform.attendanceToken || platform.token);
  }

  // Carga el curso junto con su plataforma Moodle asociada (1 sola consulta).
  async getPlatformForCourse(courseId: string) {
    const course = await this.prisma.attendanceCourse.findUnique({
      where: { id: courseId },
      include: { platform: true },
    });
    if (!course) throw new NotFoundException('Curso de asistencia no encontrado');
    return course;
  }

  // Igual que getPlatformForCourse pero partiendo del itinerario.
  async getPlatformForItinerary(itineraryId: string) {
    const itinerary = await this.prisma.attendanceItinerary.findUnique({
      where: { id: itineraryId },
      include: { platform: true },
    });
    if (!itinerary) throw new NotFoundException('Itinerario no encontrado');
    return itinerary;
  }

  // `limited` solo puede operar sobre las plataformas de su whitelist
  // (UserPlatformAccess) — la misma restricción que ya aplica en
  // Dashboard/Cursos, respetada aquí en todo el módulo de asistencia.
  // attendance_admin/attendance_user NO usan UserPlatformAccess (esa whitelist
  // es un concepto de Dashboard/Cursos para "limited"): su alcance lo marca
  // solo permittedItineraryIds, así que aquí no tienen restricción por
  // plataforma — si no, un attendance_user recién creado (sin ninguna fila en
  // UserPlatformAccess) vería 0 plataformas, bloqueando también los
  // itinerarios que sí se le asignaron.
  async permittedPlatformIds(user: PublicUser): Promise<string[] | null> {
    if (user.role === 'attendance_admin' || user.role === 'attendance_user') return null;
    return this.users.getPermittedPlatformIds(user);
  }

  async assertPlatformAllowed(user: PublicUser, platformId: string) {
    const permitted = await this.permittedPlatformIds(user);
    if (permitted !== null && !permitted.includes(platformId)) {
      throw new ForbiddenException('No tienes acceso a esta plataforma.');
    }
  }

  // `attendance_user` solo ve los itinerarios que le asignó un
  // attendance_admin/admin (AttendanceUserItineraryAccess) — devuelve `null`
  // para cualquier otro rol (sin restricción por itinerario), igual que
  // permittedPlatformIds hace con las plataformas.
  async permittedItineraryIds(user: PublicUser): Promise<string[] | null> {
    if (user.role !== 'attendance_user') return null;
    const rows = await this.prisma.attendanceUserItineraryAccess.findMany({
      where: { userId: user.id },
      select: { itineraryId: true },
    });
    return rows.map((r) => r.itineraryId);
  }

  async assertItineraryAllowed(user: PublicUser, itineraryId: string | null) {
    const permitted = await this.permittedItineraryIds(user);
    if (permitted === null) return;
    if (!itineraryId || !permitted.includes(itineraryId)) {
      throw new ForbiddenException('No tienes este itinerario asignado.');
    }
  }

  // Combina la comprobación de plataforma (ya existente para `limited`) con
  // la de itinerario (nueva, para `attendance_user`) — un curso suelto sin
  // itinerario nunca es visible para `attendance_user`.
  async assertCourseAllowed(user: PublicUser, course: { platformId: string; itineraryId: string | null }) {
    await this.assertPlatformAllowed(user, course.platformId);
    await this.assertItineraryAllowed(user, course.itineraryId);
  }

  // ───── Gestión de accesos (solo admin/attendance_admin) ─────

  // attendance_admin no tiene acceso a Configuración → Usuarios (fuera de su
  // única sección permitida), así que necesita su propia forma, acotada, de
  // ver qué cuentas "attendance_user" existen para poder asignarles
  // itinerarios — sin exponerle el resto de la gestión de usuarios.
  async listAttendanceUsers() {
    return this.prisma.authUser.findMany({
      where: { role: 'attendance_user' },
      select: { id: true, username: true, displayName: true },
      orderBy: { displayName: 'asc' },
    });
  }

  // Lista plana de IDs de itinerario asignados a un usuario (para pintar checkboxes).
  async listUserItineraryAccess(userId: string) {
    const rows = await this.prisma.attendanceUserItineraryAccess.findMany({ where: { userId } });
    return rows.map((r) => r.itineraryId);
  }

  // Reemplaza por completo el conjunto de itinerarios asignados a un
  // usuario (más simple de razonar desde el frontend que altas/bajas
  // sueltas: la pantalla manda la lista completa de checkboxes marcados).
  async setUserItineraryAccess(userId: string, itineraryIds: string[]) {
    await this.prisma.$transaction([
      this.prisma.attendanceUserItineraryAccess.deleteMany({ where: { userId } }),
      this.prisma.attendanceUserItineraryAccess.createMany({
        data: itineraryIds.map((itineraryId) => ({ userId, itineraryId })),
        skipDuplicates: true,
      }),
    ]);
    return this.listUserItineraryAccess(userId);
  }
}
