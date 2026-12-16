import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AttendanceAccessService } from './attendance-access.service';
import { AttendanceDefaultsService } from './attendance-defaults.service';
import { AttendanceSyncService } from './attendance-sync.service';
import { BulkEnrolDto } from './dto/bulk-enrol.dto';
import { CreateConditionalRuleDto } from './dto/create-conditional-rule.dto';
import type { PublicUser } from '../auth/auth.service';

// Puerto función a función de las rutas de inscripción masiva/condicional y
// mensaje de bienvenida del original (server.ts líneas 2766-3069), usando
// MoodleClient (vía AttendanceAccessService) en vez de axios directo.
@Injectable()
export class AttendanceEnrolmentService {
  constructor(
    private access: AttendanceAccessService,
    private sync: AttendanceSyncService,
    private defaults: AttendanceDefaultsService,
    private prisma: PrismaService,
  ) {}

  async listMoodleCourses(platformId: string, currentUser: PublicUser) {
    await this.access.assertPlatformAllowed(currentUser, platformId);
    const platform = await this.platformById(platformId);
    const client = this.access.clientFor(platform);
    const courses: any[] = await client.call('core_course_get_courses');
    return (courses || []).filter((c) => c.id !== 1).map((c) => ({ id: c.id, shortname: c.shortname, fullname: c.fullname }));
  }

  async listEnrolledUsers(platformId: string, moodleCourseId: number, currentUser: PublicUser) {
    await this.access.assertPlatformAllowed(currentUser, platformId);
    const platform = await this.platformById(platformId);
    const client = this.access.clientFor(platform);
    const users: any[] = await client.call('core_enrol_get_enrolled_users', { courseid: moodleCourseId });
    return (users || []).map((u) => ({ id: u.id, fullname: u.fullname, email: u.email || '', roles: (u.roles || []).map((r: any) => r.shortname).join(', ') }));
  }

  async bulkEnrol(platformId: string, dto: BulkEnrolDto, currentUser: PublicUser, courseName?: string) {
    await this.access.assertPlatformAllowed(currentUser, platformId);
    const platform = await this.platformById(platformId);
    const client = this.access.clientFor(platform);
    const roleId = dto.roleId ?? 5;

    let alreadyEnrolled = new Set<number>();
    try {
      const enrolled: any[] = await client.call('core_enrol_get_enrolled_users', { courseid: dto.destCourseId });
      (enrolled || []).forEach((u) => alreadyEnrolled.add(u.id));
    } catch {
      // si falla la comprobación, se intenta inscribir a todos igualmente
    }

    const newUserIds = dto.userIds.filter((uid) => !alreadyEnrolled.has(uid));
    const skipped = dto.userIds.length - newUserIds.length;
    if (newUserIds.length === 0) {
      return { success: 0, skipped, error: 0, total: dto.userIds.length };
    }

    const enrolments: Record<string, any> = {};
    newUserIds.forEach((uid, i) => {
      enrolments[`enrolments[${i}][roleid]`] = roleId;
      enrolments[`enrolments[${i}][userid]`] = uid;
      enrolments[`enrolments[${i}][courseid]`] = dto.destCourseId;
    });

    let groupSync: { groupsCreated: number; membershipsAdded: number } | undefined;
    const warnings: string[] = [];
    try {
      await client.call('enrol_manual_enrol_users', enrolments);
    } catch (err: any) {
      // Puerto de server.ts:2834-2843: "message was not sent" es Moodle avisando
      // que no pudo enviar el correo de notificación de matrícula, pero la
      // inscripción sí se completó — no es un error real. Cualquier otra
      // excepción sí es un fallo real de la inscripción. El original también
      // aceptaba cualquier texto con "message", lo que hacía pasar errores
      // reales como avisos de correo; aquí solo se acepta el aviso concreto.
      const msg = String(err?.message || '');
      if (msg.toLowerCase().includes('message was not sent')) {
        warnings.push('Las notificaciones por correo no se enviaron, pero los alumnos fueron inscritos correctamente.');
      } else {
        throw new BadRequestException(msg || 'Error de Moodle al inscribir usuarios');
      }
    }
    if (dto.sourceCourseId) {
      try {
        groupSync = await this.sync.inheritGroupsForUsers(client, dto.sourceCourseId, dto.destCourseId, newUserIds);
      } catch {
        warnings.push('Los alumnos fueron inscritos, pero no se pudieron heredar todos los grupos del curso origen.');
      }
    }

    if (dto.sendWelcomeMessage) {
      try {
        await this.sendWelcomeMessage(platformId, newUserIds, currentUser, courseName);
      } catch {
        warnings.push('Los alumnos fueron inscritos, pero no se pudo enviar el mensaje de bienvenida.');
      }
    }

    return { success: newUserIds.length, skipped, error: 0, total: dto.userIds.length, groupSync, warnings: warnings.length ? warnings : undefined };
  }

  async sendWelcomeMessage(platformId: string, userIds: number[], currentUser: PublicUser, courseName?: string) {
    await this.access.assertPlatformAllowed(currentUser, platformId);
    const platform = await this.platformById(platformId);
    const client = this.access.clientFor(platform);
    const defaults = await this.defaults.get();
    const text = defaults.welcomeMessageTemplate.replace('{{curso}}', courseName || 'del Dashboard');

    const params: Record<string, any> = {};
    userIds.forEach((uid, i) => {
      params[`messages[${i}][touserid]`] = uid;
      params[`messages[${i}][text]`] = text;
      params[`messages[${i}][textformat]`] = 1;
    });
    await client.call('core_message_send_instant_messages', params);
    return { count: userIds.length };
  }

  async listConditionalRules(platformId: string, moodleCourseId: number, currentUser: PublicUser) {
    await this.access.assertPlatformAllowed(currentUser, platformId);
    const platform = await this.platformById(platformId);
    const client = this.access.clientFor(platform);
    // Puerto de server.ts:2949-2970: el original devuelve un 400 con el
    // mensaje de Moodle cuando el plugin enrol_courseapproval no está
    // instalado o el token no tiene permiso, en vez de dejar que la
    // excepción se propague como un 500 genérico sin información.
    try {
      const rules = await client.call('enrol_courseapproval_get_instances', { courseid: moodleCourseId });
      return rules || [];
    } catch (err: any) {
      throw new BadRequestException(err?.message || 'No se pudieron obtener las reglas condicionales de Moodle');
    }
  }

  async createConditionalRule(platformId: string, dto: CreateConditionalRuleDto, currentUser: PublicUser) {
    await this.access.assertPlatformAllowed(currentUser, platformId);
    const platform = await this.platformById(platformId);
    const client = this.access.clientFor(platform);
    const roleId = dto.roleId ?? 5;

    const instanceId = await client.call('enrol_courseapproval_add_instance', {
      courseid: dto.courseId,
      sourcecourseid: dto.sourceCourseId,
      roleid: roleId,
    });

    let groupSync: { groupsCreated: number; membershipsAdded: number } | undefined;
    const warnings: string[] = [];
    try {
      const destUsers: any[] = await client.call('core_enrol_get_enrolled_users', { courseid: dto.courseId });
      const destUserIds = (destUsers || []).map((u) => Number(u.id));
      groupSync = await this.sync.inheritGroupsForUsers(client, dto.sourceCourseId, dto.courseId, destUserIds, { preCreateAllGroups: true });
    } catch {
      warnings.push('La regla se creó, pero no se pudieron heredar todos los grupos del curso origen.');
    }

    return { instanceId, groupSync, warnings: warnings.length ? warnings : undefined };
  }

  async deleteConditionalRule(platformId: string, instanceId: number, currentUser: PublicUser) {
    await this.access.assertPlatformAllowed(currentUser, platformId);
    const platform = await this.platformById(platformId);
    const client = this.access.clientFor(platform);
    return client.call('enrol_courseapproval_delete_instance', { instanceid: instanceId });
  }

  private async platformById(platformId: string) {
    const platform = await this.prisma.platform.findUnique({ where: { id: platformId } });
    if (!platform) throw new NotFoundException('Plataforma no encontrada');
    return platform;
  }
}
