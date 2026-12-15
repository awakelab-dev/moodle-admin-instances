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

  async getPlatformForCourse(courseId: string) {
    const course = await this.prisma.attendanceCourse.findUnique({
      where: { id: courseId },
      include: { platform: true },
    });
    if (!course) throw new NotFoundException('Curso de asistencia no encontrado');
    return course;
  }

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
  async assertPlatformAllowed(user: PublicUser, platformId: string) {
    const permitted = await this.users.getPermittedPlatformIds(user);
    if (permitted !== null && !permitted.includes(platformId)) {
      throw new ForbiddenException('No tienes acceso a esta plataforma.');
    }
  }

  async permittedPlatformIds(user: PublicUser): Promise<string[] | null> {
    return this.users.getPermittedPlatformIds(user);
  }
}
