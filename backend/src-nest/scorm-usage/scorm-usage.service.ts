import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

// Roles de Moodle (shortname) que nunca son alumnos — el dato viene en
// CourseEnrollment.roles cuando la matrícula tiene un rol asignado.
const NON_STUDENT_ROLES = new Set(['manager', 'teacher', 'editingteacher', 'inspector']);

// Muchas cuentas de staff (admin/gestor/tutor de plataforma) se matriculan
// en el curso SIN rol asignado (roles = []), así que el filtro de arriba no
// las detecta. En su lugar siguen un prefijo de usuario consistente en todas
// las plataformas Aspasia/Awakelab — confirmado contra datos reales: cuentas
// como "adminsepe", "admin-asp-jorgefer", "gestor-asp-mbrana", "tutorsepe"
// nunca tienen actividad de alumno real, solo quedan registradas como primer/
// último acceso por entrar a administrar el curso.
const STAFF_USERNAME_PREFIXES = ['admin', 'gestor', 'tutor', 'profesor', 'docente', 'coordinador'];

// Otros tutores/auditores/supervisores aparecen con username de alumno real
// (DNI/NIE) pero rol sin sincronizar (roles = []) — ahí el único rastro es
// una marca de rol delante o detrás del nombre, confirmado contra datos
// reales de Fatinafar/Aula Activa/Cetesol/Tadel: "(TUTOR) JOSE MIGUEL",
// "( Tutor) MARIA EUGENIA" (con espacio dentro del paréntesis), "TUTOR_CARLA
// GIOMARA" (con guion bajo, sin paréntesis), "(AUDITOR)", "(supervisor)",
// "(DEMO)", o "SORIA (DOCENTE)" (la marca al final del apellido). SIEMPRE
// anclado a paréntesis o guion bajo — nunca una subcadena suelta como
// "demo" o "aud", que también aparecen dentro de nombres reales de alumnos
// (ej. "AUDREY...", "...PEDEMONTE...").
const STAFF_MARKER_WORDS =
  'tutor|tutora|profesor|profesora|docente|coordinador|coordinadora|administrador|administradora|gestor|gestora|auditor|supervisor|demo|seguimiento';
// El paréntesis puede llevar solo la marca ("(AUDITOR)") o la marca seguida
// de más texto ("(DOCENTE PRACTICAS)") — se exige que la marca sea la
// primera palabra dentro del paréntesis, nunca una coincidencia suelta en
// cualquier parte del texto.
const STAFF_MARKER_PAREN_PATTERN = new RegExp(`\\(\\s*(${STAFF_MARKER_WORDS})\\b[^)]*\\)`, 'i');
// Antes de un guion bajo o guion normal ("TUTOR_CARLA", "TUTOR-ALEJANDRO",
// "Tutora-Karina").
const STAFF_MARKER_PREFIX_PATTERN = new RegExp(`^(${STAFF_MARKER_WORDS})[-_]`, 'i');

// Cuentas técnicas/de servicio (salas de videoconferencia, auditorías,
// usuarios de prueba de soporte/SEPE) — se matriculan y acceden al curso
// pero no son alumnos; se detectan por un prefijo de cuenta conocido o
// porque el nombre de pila es igual al username (nunca pasa con un alumno
// real).
// Ampliado tras auditar Ibecon: cuentas genéricas numeradas (usuario1,
// usuario-generico2), de inspección/seguimiento (inspe_fundae,
// usuarioinspector2024, seguimientomadrid), demo/beta y docentes con
// username sin DNI (luis.docente) — comprobado contra todas las plataformas
// sincronizadas que ninguna de estas reglas atrapa a un alumno real.
const TECHNICAL_USERNAME_PATTERNS = [
  /^videoconferencia\d*$/i,
  /^aud\d+_/i,
  /^usuario_?prueba/i,
  /^usuario[-_]?(generico)?[-_]?\d+$/i,
  /soportelms/i,
  /^auditor/i,
  /^supervisor/i,
  /sepe/i,
  /^demo[-_]/i,
  /^betatester/i,
  /^inspe(_|ccion)/i,
  /inspector/i,
  /^seguimiento/i,
  /docente/i,
  /^alumno_practicas/i,
];

// "MCarmen / Docente adjunto": la palabra suelta en el nombre, sin
// paréntesis — solo "docente", que no aparece en nombres reales de alumnos.
const STAFF_NAME_WORD_PATTERN = /\bdocente\b/i;

function isStaffAccount(username: string, firstname: string, lastname: string, roles: string[]): boolean {
  if (roles.some((r) => NON_STUDENT_ROLES.has(r))) return true;
  const lowerUsername = username.toLowerCase();
  if (STAFF_USERNAME_PREFIXES.some((prefix) => lowerUsername.startsWith(prefix))) return true;
  if (STAFF_MARKER_PAREN_PATTERN.test(firstname || '') || STAFF_MARKER_PAREN_PATTERN.test(lastname || '')) return true;
  if (STAFF_MARKER_PREFIX_PATTERN.test(firstname || '')) return true;
  if (STAFF_NAME_WORD_PATTERN.test(firstname || '') || STAFF_NAME_WORD_PATTERN.test(lastname || '')) return true;
  if (TECHNICAL_USERNAME_PATTERNS.some((pattern) => pattern.test(username))) return true;
  if (firstname && firstname === username) return true;
  return false;
}

/**
 * Informe de acceso tipo SCORM por alumno y curso — el mismo dato que usa
 * la herramienta de Antonio para facturar ("Primer acceso a Scorm"): no
 * mide intentos, finalización ni nota, solo si el alumno llegó a entrar al
 * curso en algún momento (y cuándo fue la última vez).
 *
 * A propósito NO se saca en vivo de Moodle con una función nueva — se
 * probó con mod_scorm_get_scorms_by_courses/mod_scorm_get_scorm_attempt_count
 * y NINGUNA plataforma las tiene habilitadas hoy en su servicio externo,
 * así que hacía falta pedirle a un administrador de cada Moodle que las
 * añadiera al token, un plugin/permiso más por plataforma. En vez de eso,
 * reutiliza CourseEnrollment.firstAccess/lastAccess, que YA se sincroniza
 * para toda plataforma vía "Cursos y Alumnos" (la misma sincronización de
 * siempre, sin tocar nada nuevo en ningún Moodle) — por eso este informe no
 * tiene su propio botón de sincronizar: para refrescarlo, se sincroniza la
 * plataforma como siempre (Configuración o Cursos y Alumnos).
 */
@Injectable()
export class ScormUsageService {
  constructor(private prisma: PrismaService) {}

  async getPlatformUsage(platformId: string) {
    const platform = await this.prisma.platform.findUnique({ where: { id: platformId } });
    if (!platform) throw new NotFoundException('Plataforma no encontrada.');

    const [courses, enrollments] = await Promise.all([
      this.prisma.course.findMany({
        where: { platformId },
        select: { courseId: true, courseName: true, shortname: true, startDate: true, endDate: true },
      }),
      this.prisma.courseEnrollment.findMany({
        where: { platformId },
        select: {
          courseId: true,
          userId: true,
          username: true,
          firstname: true,
          lastname: true,
          firstAccess: true,
          lastAccess: true,
          roles: true,
        },
      }),
    ]);

    const courseById = new Map(courses.map((c) => [c.courseId, c]));

    // Igual que Antonio: un alumno sin ningún acceso registrado no cuenta
    // como consumo (no aparece en su informe tampoco). Además se excluyen
    // cuentas de staff (administradores, gestores, tutores de plataforma):
    // no son alumnos, aunque tengan primer/último acceso registrado por
    // entrar a administrar el curso.
    const records = enrollments
      .filter((e) => e.firstAccess && !isStaffAccount(e.username, e.firstname, e.lastname, e.roles))
      .map((e) => {
        const course = courseById.get(e.courseId);
        return {
          courseId: e.courseId,
          courseName: course?.courseName || `Curso ${e.courseId}`,
          courseShortname: course?.shortname || '',
          courseStartDate: course?.startDate || null,
          courseEndDate: course?.endDate || null,
          userId: e.userId,
          username: e.username,
          fullname: [e.firstname, e.lastname].filter(Boolean).join(' ').trim(),
          firstAccess: e.firstAccess,
          lastAccess: e.lastAccess,
        };
      })
      .sort(
        (a, b) =>
          a.courseName.localeCompare(b.courseName) || a.fullname.localeCompare(b.fullname),
      );

    return {
      platformId,
      platformName: platform.name,
      lastSyncedAt: platform.coursesLastSyncedAt,
      records,
    };
  }
}
