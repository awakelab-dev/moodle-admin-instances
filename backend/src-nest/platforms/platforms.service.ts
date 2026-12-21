import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreatePlatformDto } from './dto/create-platform.dto';
import { UpdatePlatformDto } from './dto/update-platform.dto';
import { normalizeUrl, slugifyPlatform, normalizeOptionalAmount, platformCodeFromSlug } from '../common/platform-utils';
import { MoodleClient } from '../sync/moodle-client.service';
import { UsersService } from '../users/users.service';
import type { PublicUser } from '../auth/auth.service';

// El token completo nunca se expone al frontend, solo un fragmento (inicio
// y final) para que el admin pueda reconocer cuál está guardado.
function maskToken(token: string): string {
  if (!token) return '';
  return `${token.substring(0, 6)}...${token.slice(-4)}`;
}

// Quita el campo `data` (puede traer respuestas completas de Moodle) antes
// de devolver el resultado de un check al frontend; solo se necesita el
// dato crudo internamente, para extraer IDs de muestra (curso/tarea/foro).
function toPublicCheck(check: any) {
  return { label: check.label, wsfunction: check.wsfunction, required: check.required, status: check.status, message: check.message };
}

// Ejecuta una función de Web Service y normaliza el resultado a un objeto
// de estado uniforme (ok/error), sin lanzar la excepción hacia arriba, para
// poder acumular todos los checks del test de conexión aunque alguno falle.
async function runWsCheck({ label, wsfunction, required = true, execute }: any) {
  try {
    const data = await execute();
    return { label, wsfunction, required, status: 'ok', message: 'OK', data, reachedMoodle: true };
  } catch (err: any) {
    const message = err?.message || 'Error desconocido al conectar con Moodle.';
    return { label, wsfunction, required, status: 'error', message, data: null, reachedMoodle: /Moodle WS error \[/.test(message) };
  }
}

// Marca un check como "no ejecutado" (en vez de error) cuando falta el dato
// de entrada necesario (p. ej. no hay cursos de muestra para probar
// "contenidos del curso"), para no confundir "falta permiso" con "no se
// pudo probar por falta de datos previos".
function makeSkippedCheck(label: string, wsfunction: string, required: boolean, message: string) {
  return { label, wsfunction, required, status: 'skipped', message };
}

// Toma hasta 5 IDs de curso reales de la plataforma para usarlos como
// muestra en el resto de checks (contenidos, matrícula, tareas...).
function pickSampleCourseIds(courses: any): number[] {
  return (Array.isArray(courses) ? courses : [])
    .map((c: any) => Number(c?.id))
    .filter((id: number) => Number.isFinite(id) && id > 0)
    .slice(0, 5);
}

// Busca el primer ID de tarea real entre los cursos de muestra, para poder
// probar a continuación "entregas de tareas" (mod_assign_get_submissions).
function findFirstAssignmentId(assignmentsData: any): number | null {
  const courses = assignmentsData?.courses || [];
  for (const course of courses) {
    for (const assignment of course.assignments || []) {
      const id = Number(assignment?.id);
      if (Number.isFinite(id) && id > 0) return id;
    }
  }
  return null;
}

// Busca el primer ID de foro real, para poder probar a continuación
// "discusiones de foro" (mod_forum_get_forum_discussions).
function findFirstForumId(forumsData: any): number | null {
  const forums = Array.isArray(forumsData) ? forumsData : [];
  for (const forum of forums) {
    const id = Number(forum?.id);
    if (Number.isFinite(id) && id > 0) return id;
  }
  return null;
}

// Busca el primer ID de discusión real, para poder probar a continuación
// "posts de discusión" (mod_forum_get_discussion_posts).
function findFirstDiscussionId(discussionsData: any): number | null {
  const discussions = discussionsData?.discussions || [];
  for (const d of discussions) {
    const id = Number(d?.discussion ?? d?.id);
    if (Number.isFinite(id) && id > 0) return id;
  }
  return null;
}

// Traduce el resultado de todos los checks (requeridos y opcionales) a un
// mensaje legible para el admin: distingue entre "no conecta", "conecta
// pero faltan permisos requeridos" y "todo OK, con o sin funciones
// opcionales disponibles".
function buildTestSummary(connectionOk: boolean, requiredChecks: any[], optionalChecks: any[]): string {
  if (!connectionOk) return 'No fue posible conectarse al Web Service de Moodle.';

  const requiredErrors = requiredChecks.filter((c) => c.status === 'error');
  const requiredSkipped = requiredChecks.filter((c) => c.status === 'skipped');
  const optionalErrors = optionalChecks.filter((c) => c.status === 'error');
  const optionalSkipped = optionalChecks.filter((c) => c.status === 'skipped');

  if (requiredErrors.length > 0) {
    return `Conexión establecida, pero faltan permisos requeridos: ${requiredErrors.map((c) => c.wsfunction).join(', ')}.`;
  }

  if (requiredSkipped.length > 0) {
    let summary = 'Conexión correcta. No se detectaron permisos faltantes en las pruebas ejecutadas.';
    summary += ` Algunas validaciones requeridas no se pudieron completar: ${requiredSkipped.map((c) => c.wsfunction).join(', ')}.`;
    if (optionalErrors.length > 0) summary += ` Funciones opcionales no disponibles: ${optionalErrors.map((c) => c.wsfunction).join(', ')}.`;
    if (optionalSkipped.length > 0) summary += ` Algunas validaciones opcionales no se pudieron completar: ${optionalSkipped.map((c) => c.wsfunction).join(', ')}.`;
    return summary;
  }

  let summary = 'Conexión correcta y permisos requeridos OK.';
  if (optionalErrors.length > 0) summary += ` Funciones opcionales no disponibles: ${optionalErrors.map((c) => c.wsfunction).join(', ')}.`;
  if (optionalSkipped.length > 0) summary += ` Algunas validaciones opcionales no se pudieron completar: ${optionalSkipped.map((c) => c.wsfunction).join(', ')}.`;
  return summary;
}

// Gestiona el CRUD de plataformas Moodle configuradas (tabla `platform` en
// Postgres) y el test de conexión/permisos contra el Web Service real de
// cada una. No sincroniza cursos/usuarios (eso lo hace SyncModule); aquí
// solo se administra la configuración de la plataforma.
@Injectable()
export class PlatformsService {
  constructor(
    private prisma: PrismaService,
    private usersService: UsersService,
  ) {}

  // Devuelve las plataformas configuradas, con el token enmascarado. Un
  // superadmin ve todas; un usuario "limited" solo ve las que se le hayan
  // asignado (ver UsersService.getPermittedPlatformIds) — así el mismo
  // endpoint sirve tanto para Configuración (solo superadmin, ver
  // PlatformsController) como para el selector de plataformas de Moodle
  // Insights (ambos roles).
  async findAll(currentUser: PublicUser) {
    const permittedIds = await this.usersService.getPermittedPlatformIds(currentUser);
    const platforms = await this.prisma.platform.findMany({
      where: permittedIds ? { id: { in: permittedIds } } : {},
      orderBy: { createdAt: 'asc' },
    });
    return platforms.map((p) => ({
      id: p.id,
      name: p.name,
      slug: p.slug,
      url: p.url,
      source: p.url,
      token: maskToken(p.token),
      hasToken: !!p.token,
      attendanceToken: maskToken(p.attendanceToken || ''),
      hasAttendanceToken: !!p.attendanceToken,
      monthlyCharge: p.monthlyCharge === null ? null : Number(p.monthlyCharge),
      costPerGb: Number(process.env.GLOBAL_COST_PER_GB || 1),
      currency: p.currency,
      provider: p.provider,
      cif: p.cif,
      clientName: p.clientName,
      hostingPlanKey: p.hostingPlanKey,
      estimatedDbGb: p.estimatedDbGb === null ? null : Number(p.estimatedDbGb),
      auroraDatabaseName: p.auroraDatabaseName,
      realDbGb: p.realDbGb === null ? null : Number(p.realDbGb),
      realDbGbSyncedAt: p.realDbGbSyncedAt,
      isActive: p.isActive,
      hasFinancialConfig: p.monthlyCharge !== null,
      hasNotificationsApiKey: !!p.notificationsApiKeyHash,
      hasSecurityApiKey: !!p.securityApiKeyHash,
      lastSyncedAt: p.lastSyncedAt,
      coursesLastSyncedAt: p.coursesLastSyncedAt,
    }));
  }

  // Helper compartido por update/remove/testConnection para no repetir el 404.
  private async getOrThrow(id: string) {
    const platform = await this.prisma.platform.findUnique({ where: { id } });
    if (!platform) throw new NotFoundException('Plataforma no encontrada.');
    return platform;
  }

  // Crea una nueva plataforma, validando que la URL no esté duplicada
  // (normalizada) y que el monto de cobro mensual, si viene, sea válido.
  // Devuelve el id de la plataforma creada.
  async create(dto: CreatePlatformDto) {
    const normalizedUrl = normalizeUrl(dto.url);
    const existing = await this.prisma.platform.findFirst({ where: { url: normalizedUrl } });
    if (existing) throw new ConflictException('Ya existe una plataforma con esa URL.');

    const monthlyCharge = normalizeOptionalAmount(dto.monthlyCharge);
    if (dto.monthlyCharge !== undefined && dto.monthlyCharge !== null && monthlyCharge === null) {
      throw new BadRequestException('monthlyCharge debe ser un número mayor o igual a 0.');
    }

    const slug = slugifyPlatform(dto.name || dto.url);
    const takenCodes = new Set(
      (await this.prisma.platform.findMany({ select: { code: true } })).map((p) => p.code),
    );
    const created = await this.prisma.platform.create({
      data: {
        name: dto.name.trim(),
        slug,
        code: platformCodeFromSlug(slug, takenCodes),
        url: normalizedUrl,
        token: dto.token.trim(),
        attendanceToken: dto.attendanceToken?.trim() || null,
        monthlyCharge,
        currency: 'USD',
        isActive: dto.isActive ?? true,
        provider: dto.provider?.trim() || null,
        cif: dto.cif?.trim() || null,
        clientName: dto.clientName?.trim() || null,
        hostingPlanKey: dto.hostingPlanKey || null,
        estimatedDbGb: dto.estimatedDbGb ?? null,
        auroraDatabaseName: dto.auroraDatabaseName?.trim() || null,
      },
    });
    return { message: 'Plataforma agregada.', id: created.id };
  }

  // Actualiza parcialmente una plataforma existente: solo toca los campos
  // presentes en el DTO. El token solo se reemplaza si viene no vacío (para
  // no forzar a reescribirlo en cada edición); monthlyCharge acepta `null`
  // explícito para borrar la configuración financiera.
  async update(id: string, dto: UpdatePlatformDto) {
    const platform = await this.getOrThrow(id);
    const data: any = {};

    if (dto.name !== undefined) {
      const name = dto.name.trim();
      if (!name) throw new BadRequestException('name no puede estar vacío.');
      data.name = name;
    }

    if (dto.url !== undefined) {
      const normalizedUrl = normalizeUrl(dto.url);
      if (!normalizedUrl) throw new BadRequestException('url no puede estar vacía.');
      const dupe = await this.prisma.platform.findFirst({ where: { url: normalizedUrl, NOT: { id } } });
      if (dupe) throw new ConflictException('Ya existe una plataforma con esa URL.');
      data.url = normalizedUrl;
    }

    if (dto.token !== undefined && dto.token.trim()) {
      data.token = dto.token.trim();
    }

    // attendanceToken sí admite borrarse (mandar cadena vacía), a diferencia
    // de `token`, que es obligatorio y nunca puede quedar vacío.
    if (dto.attendanceToken !== undefined) {
      data.attendanceToken = dto.attendanceToken.trim() || null;
    }

    if (dto.monthlyCharge !== undefined) {
      if (dto.monthlyCharge === null) {
        data.monthlyCharge = null;
      } else {
        const parsed = normalizeOptionalAmount(dto.monthlyCharge);
        if (parsed === null) throw new BadRequestException('monthlyCharge debe ser un número mayor o igual a 0.');
        data.monthlyCharge = parsed;
      }
    }

    if (dto.isActive !== undefined) {
      data.isActive = dto.isActive;
    }

    if (dto.provider !== undefined) {
      data.provider = dto.provider?.trim() || null;
    }

    if (dto.cif !== undefined) {
      data.cif = dto.cif?.trim() || null;
    }

    if (dto.clientName !== undefined) {
      data.clientName = dto.clientName?.trim() || null;
    }

    if (dto.hostingPlanKey !== undefined) {
      data.hostingPlanKey = dto.hostingPlanKey || null;
    }

    if (dto.estimatedDbGb !== undefined) {
      data.estimatedDbGb = dto.estimatedDbGb === null ? null : dto.estimatedDbGb;
    }

    if (dto.auroraDatabaseName !== undefined) {
      data.auroraDatabaseName = dto.auroraDatabaseName?.trim() || null;
    }

    await this.prisma.platform.update({ where: { id: platform.id }, data });
    return { message: 'Plataforma actualizada.' };
  }

  // Elimina una plataforma (y, por relación en cascada, sus cursos/usuarios
  // sincronizados) de la base de datos.
  async remove(id: string) {
    const platform = await this.getOrThrow(id);
    await this.prisma.platform.delete({ where: { id: platform.id } });
    return { message: `Plataforma "${platform.name}" eliminada.` };
  }

  // Prueba en vivo la conexión y los permisos del Web Service de una
  // plataforma: ejecuta una batería de llamadas reales a Moodle (categorías,
  // cursos, contenidos, matrícula, tareas, foros...) usando IDs de muestra
  // sacados de la propia respuesta de Moodle, y devuelve qué funciones
  // requeridas/opcionales están disponibles junto con un resumen legible.
  async testConnection(id: string) {
    const platform = await this.getOrThrow(id);
    const client = new MoodleClient(platform.url, platform.token);
    let connectionOk = false;
    const requiredChecks: any[] = [];
    const optionalChecks: any[] = [];

    const categoriesCheck = await runWsCheck({ label: 'Categorías', wsfunction: 'core_course_get_categories', required: true, execute: () => client.getCategories() });
    requiredChecks.push(toPublicCheck(categoriesCheck));
    connectionOk = connectionOk || categoriesCheck.reachedMoodle;

    const coursesCheck = await runWsCheck({ label: 'Cursos', wsfunction: 'core_course_get_courses', required: true, execute: () => client.getCourses() });
    requiredChecks.push(toPublicCheck(coursesCheck));
    connectionOk = connectionOk || coursesCheck.reachedMoodle;

    const sampleCourseIds = coursesCheck.status === 'ok' ? pickSampleCourseIds(coursesCheck.data) : [];
    const sampleCourseId = sampleCourseIds[0];

    if (!sampleCourseId) {
      requiredChecks.push(makeSkippedCheck('Contenidos del curso', 'core_course_get_contents', true, 'No se encontraron cursos para validar esta función.'));
      requiredChecks.push(makeSkippedCheck('Usuarios inscritos', 'core_enrol_get_enrolled_users', true, 'No se encontraron cursos para validar esta función.'));
      requiredChecks.push(makeSkippedCheck('Tareas', 'mod_assign_get_assignments', true, 'No se encontraron cursos para validar esta función.'));
      requiredChecks.push(makeSkippedCheck('Entregas de tareas', 'mod_assign_get_submissions', true, 'No se encontraron cursos para validar esta función.'));
      optionalChecks.push(makeSkippedCheck('Foros', 'mod_forum_get_forums_by_courses', false, 'No se encontraron cursos para validar esta función opcional.'));
      optionalChecks.push(makeSkippedCheck('Discusiones de foro', 'mod_forum_get_forum_discussions', false, 'No se encontraron foros para validar esta función opcional.'));
      optionalChecks.push(makeSkippedCheck('Posts de discusión', 'mod_forum_get_discussion_posts', false, 'No se encontraron discusiones para validar esta función opcional.'));
    } else {
      const contentsCheck = await runWsCheck({ label: 'Contenidos del curso', wsfunction: 'core_course_get_contents', required: true, execute: () => client.getCourseContents(sampleCourseId) });
      requiredChecks.push(toPublicCheck(contentsCheck));
      connectionOk = connectionOk || contentsCheck.reachedMoodle;

      const enrolledUsersCheck = await runWsCheck({ label: 'Usuarios inscritos', wsfunction: 'core_enrol_get_enrolled_users', required: true, execute: () => client.getEnrolledUsers(sampleCourseId) });
      requiredChecks.push(toPublicCheck(enrolledUsersCheck));
      connectionOk = connectionOk || enrolledUsersCheck.reachedMoodle;

      const backupFilesCheck = await runWsCheck({
        label: 'Archivos de backup del curso',
        wsfunction: 'core_files_get_files',
        required: false,
        execute: () => client.getFiles({ contextid: -1, component: 'backup', filearea: 'course', itemid: 0, filepath: '/', filename: '', contextlevel: 'course', instanceid: sampleCourseId }),
      });
      optionalChecks.push(toPublicCheck(backupFilesCheck));
      connectionOk = connectionOk || backupFilesCheck.reachedMoodle;

      const assignmentsCheck = await runWsCheck({ label: 'Tareas', wsfunction: 'mod_assign_get_assignments', required: true, execute: () => client.getAssignments(sampleCourseIds) });
      requiredChecks.push(toPublicCheck(assignmentsCheck));
      connectionOk = connectionOk || assignmentsCheck.reachedMoodle;

      const sampleAssignmentId = assignmentsCheck.status === 'ok' ? findFirstAssignmentId(assignmentsCheck.data) : null;
      if (sampleAssignmentId) {
        const submissionsCheck = await runWsCheck({ label: 'Entregas de tareas', wsfunction: 'mod_assign_get_submissions', required: true, execute: () => client.getSubmissions([sampleAssignmentId]) });
        requiredChecks.push(toPublicCheck(submissionsCheck));
        connectionOk = connectionOk || submissionsCheck.reachedMoodle;
      } else {
        requiredChecks.push(makeSkippedCheck('Entregas de tareas', 'mod_assign_get_submissions', true, 'No se encontraron tareas en los cursos de muestra para validar esta función.'));
      }

      const forumsCheck = await runWsCheck({ label: 'Foros', wsfunction: 'mod_forum_get_forums_by_courses', required: false, execute: () => client.getForumsByCourses(sampleCourseIds) });
      optionalChecks.push(toPublicCheck(forumsCheck));
      connectionOk = connectionOk || forumsCheck.reachedMoodle;

      const sampleForumId = forumsCheck.status === 'ok' ? findFirstForumId(forumsCheck.data) : null;
      if (sampleForumId) {
        const forumDiscussionsCheck = await runWsCheck({ label: 'Discusiones de foro', wsfunction: 'mod_forum_get_forum_discussions', required: false, execute: () => client.getForumDiscussions(sampleForumId) });
        optionalChecks.push(toPublicCheck(forumDiscussionsCheck));
        connectionOk = connectionOk || forumDiscussionsCheck.reachedMoodle;

        const sampleDiscussionId = forumDiscussionsCheck.status === 'ok' ? findFirstDiscussionId(forumDiscussionsCheck.data) : null;
        if (sampleDiscussionId) {
          const discussionPostsCheck = await runWsCheck({ label: 'Posts de discusión', wsfunction: 'mod_forum_get_discussion_posts', required: false, execute: () => client.getDiscussionPosts(sampleDiscussionId) });
          optionalChecks.push(toPublicCheck(discussionPostsCheck));
          connectionOk = connectionOk || discussionPostsCheck.reachedMoodle;
        } else {
          optionalChecks.push(makeSkippedCheck('Posts de discusión', 'mod_forum_get_discussion_posts', false, 'No se encontraron discusiones en los foros de muestra para validar esta función opcional.'));
        }
      } else {
        optionalChecks.push(makeSkippedCheck('Discusiones de foro', 'mod_forum_get_forum_discussions', false, 'No se encontraron foros en los cursos de muestra para validar esta función opcional.'));
        optionalChecks.push(makeSkippedCheck('Posts de discusión', 'mod_forum_get_discussion_posts', false, 'No se encontraron discusiones en los foros de muestra para validar esta función opcional.'));
      }
    }

    const requiredErrors = requiredChecks.filter((c) => c.status === 'error');
    const optionalErrors = optionalChecks.filter((c) => c.status === 'error');
    const summary = buildTestSummary(connectionOk, requiredChecks, optionalChecks);

    return {
      success: connectionOk && requiredErrors.length === 0,
      connection_ok: connectionOk,
      required_permissions_ok: requiredErrors.length === 0,
      optional_permissions_ok: optionalErrors.length === 0,
      summary,
      error: connectionOk && requiredErrors.length === 0 ? null : summary,
      required_checks: requiredChecks,
      optional_checks: optionalChecks,
    };
  }
}
