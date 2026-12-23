import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuroraReaderService } from '../aurora/aurora-reader.service';
import { MoodleClient } from '../sync/moodle-client.service';
import {
  DETECT_SCORM_TABLES_SQL,
  ScormTrackSchema,
  TableName,
  courseCustomFieldsSql,
  courseRolesSql,
  firstScormAccessSql,
  formatCustomFieldValue,
} from './scorm-aurora.queries';

// En Moodle el curso con id 1 es la portada del sitio (SITEID), no un curso
// real: no cuenta como consumo ni como trazabilidad.
const SITE_COURSE_ID = 1;

// Campos personalizados del curso que muestra el informe "Acceso SCORM por usuario" de Moodle,
// en su orden. Se muestran siempre (vacíos si el curso no los tiene); el resto de campos se ignora.
export const REPORT_CUSTOM_FIELDS = [
  'Num expediente',
  'Num acción',
  'Num grupo',
  'Horas',
  'Convocatoria (estable)',
  'Editorial (estable)',
  'Ámbito',
  'Año',
];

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
  /^audit/i,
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

// Marca al inicio del nombre separada por guion con espacios ("ADMIN - MARTA",
// "GESTOR - ANDREA", "DOCENTE - JOSE"), vista en Instituto Europa.
const STAFF_NAME_DASH_PATTERN =
  /^(admin|administrador|administradora|gestor|gestora|tutor|tutora|docente|profesor|profesora|coordinador|coordinadora)\s+-\s/i;

// Username de alumno con sufijo de tutor ("51418756w_tutor").
const TUTOR_USERNAME_SUFFIX = /[-_]tutor$/i;

// Cuentas de seguimiento/inspección/auditoría (subconjunto de las técnicas).
const AUDIT_USERNAME_PATTERNS = [/^aud\d+_/i, /^audit/i, /^supervisor/i, /^inspe(_|ccion)/i, /inspector/i, /^seguimiento/i];

// Motivos de exclusión que se muestran en la trazabilidad.
export const EXCLUSION_REASONS = {
  role: 'Rol de profesor/gestor en Moodle',
  admin: 'Administrador / gestor',
  tutor: 'Tutor / docente',
  audit: 'Seguimiento / inspección / auditoría',
  technical: 'Cuenta técnica o de prueba',
} as const;

// Traduce una palabra de marca (tutor, gestor, auditor...) a su motivo.
function reasonForWord(word: string): string {
  const w = word.toLowerCase();
  if (/^(admin|administrador|administradora|gestor|gestora|coordinador|coordinadora)$/.test(w)) return EXCLUSION_REASONS.admin;
  if (/^(tutor|tutora|profesor|profesora|docente)$/.test(w)) return EXCLUSION_REASONS.tutor;
  if (/^(auditor|supervisor|seguimiento)$/.test(w)) return EXCLUSION_REASONS.audit;
  return EXCLUSION_REASONS.technical; // demo
}

// Devuelve el motivo por el que la cuenta NO es un alumno, o null si lo es.
export function classifyAccount(username: string, firstname: string, lastname: string, roles: string[]): string | null {
  const first = firstname || '';
  const last = lastname || '';

  // Primero la marca del nombre: es lo más específico ("(supervisor)" gana a
  // un username "gestor_..."). El rol de Moodle solo da el motivo cuando no
  // hay ninguna otra pista.
  const paren = STAFF_MARKER_PAREN_PATTERN.exec(first) || STAFF_MARKER_PAREN_PATTERN.exec(last);
  if (paren) return reasonForWord(paren[1]);
  const pre = STAFF_MARKER_PREFIX_PATTERN.exec(first) || STAFF_NAME_DASH_PATTERN.exec(first);
  if (pre) return reasonForWord(pre[1]);
  if (STAFF_NAME_WORD_PATTERN.test(first) || STAFF_NAME_WORD_PATTERN.test(last)) return EXCLUSION_REASONS.tutor;

  const lowerUsername = username.toLowerCase();
  if (AUDIT_USERNAME_PATTERNS.some((pattern) => pattern.test(username))) return EXCLUSION_REASONS.audit;
  const prefix = STAFF_USERNAME_PREFIXES.find((p) => lowerUsername.startsWith(p));
  if (prefix) return reasonForWord(prefix);
  if (TUTOR_USERNAME_SUFFIX.test(username)) return EXCLUSION_REASONS.tutor;
  if (/docente/i.test(username)) return EXCLUSION_REASONS.tutor;
  if (TECHNICAL_USERNAME_PATTERNS.some((pattern) => pattern.test(username))) return EXCLUSION_REASONS.technical;
  if (first && first === username) return EXCLUSION_REASONS.technical;

  if (roles.some((r) => NON_STUDENT_ROLES.has(r))) return EXCLUSION_REASONS.role;
  return null;
}

// Máximo de filas por consulta a Aurora (la guía pide LIMIT siempre).
const AURORA_ROW_LIMIT = 50000;
// Cursos por lote en las consultas con IN (...).
const COURSE_CHUNK = 1000;

// Origen del dato de primer acceso.
export type ScormUsageSource = 'aurora' | 'sync';

export interface ScormUsageRecord {
  courseId: number;
  courseName: string;
  courseShortname: string;
  courseStartDate: number | null;
  courseEndDate: number | null;
  userId: number;
  username: string;
  fullname: string;
  email: string;
  activeEnrollment: boolean | null;
  firstAccess: number;
  lastAccess: number | null;
  customFields: Record<string, string>;
  excluded: boolean;
  exclusionReason: string | null;
}

// Primer día del mes actual y ahora, en segundos (rango por defecto).
function defaultRange(): { from: number; to: number } {
  const now = new Date();
  return {
    from: Math.floor(new Date(now.getFullYear(), now.getMonth(), 1).getTime() / 1000),
    to: Math.floor(now.getTime() / 1000),
  };
}

// Ordena por curso y después por nombre del alumno.
function byCourseThenName(a: ScormUsageRecord, b: ScormUsageRecord): number {
  return a.courseName.localeCompare(b.courseName) || a.fullname.localeCompare(b.fullname);
}

// Parte una lista en trozos de tamaño fijo.
function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/**
 * Informe de primer acceso al SCORM por alumno y curso (lo que factura la
 * herramienta de Antonio). Dos fuentes:
 * - "aurora": primer acceso REAL al SCORM leído de la BD del Moodle por el
 *   reader de Aurora (ver scorm-aurora.queries.ts). Incluye alumnos dados de
 *   baja después de entrar. Se usa si la plataforma tiene configurada su
 *   base de datos Aurora y la conexión está disponible (solo en producción).
 * - "sync": aproximación con los datos de "Cursos y Alumnos" (primer acceso
 *   a la PLATAFORMA, no al SCORM, y solo matrículas actuales). Respaldo en
 *   local o si Aurora no responde.
 * En ambos casos el staff no se descarta: va a la trazabilidad con su motivo.
 */
@Injectable()
export class ScormUsageService {
  private readonly logger = new Logger(ScormUsageService.name);

  constructor(
    private prisma: PrismaService,
    private aurora: AuroraReaderService,
  ) {}

  async getPlatformUsage(platformId: string, fromParam?: number, toParam?: number) {
    const platform = await this.prisma.platform.findUnique({ where: { id: platformId } });
    if (!platform) throw new NotFoundException('Plataforma no encontrada.');

    const range = defaultRange();
    const from = Number.isFinite(fromParam) ? Number(fromParam) : range.from;
    const to = Number.isFinite(toParam) ? Number(toParam) : range.to;
    if (from > to) throw new BadRequestException('La fecha "desde" es posterior a "hasta".');

    let source: ScormUsageSource = 'sync';
    let auroraError: string | null = null;
    let records: ScormUsageRecord[] | null = null;
    let customFieldNames: string[] = [];

    if (platform.auroraDatabaseName && this.aurora.isConfigured()) {
      try {
        const result = await this.fromAurora(platform.auroraDatabaseName, from, to);
        records = result.records;
        customFieldNames = result.customFieldNames;
        source = 'aurora';
      } catch (err) {
        auroraError = (err as Error).message;
        this.logger.warn(`Aurora no disponible para ${platform.name}: ${auroraError}`);
      }
    }
    if (!records) {
      records = await this.fromSync(platformId, from, to);
      // Sin Aurora, los campos personalizados del curso (Num expediente, Horas, Año...) se piden en
      // vivo a Moodle por Web Services. Si el token no lo permite, el informe sale igual sin ellos.
      if (records.length && platform.token) {
        try {
          customFieldNames = await this.attachCustomFieldsViaWs(platform.url, platform.token, records);
        } catch (err) {
          this.logger.warn(`Campos personalizados no disponibles para ${platform.name}: ${(err as Error).message}`);
        }
      }
    }

    return {
      platformId,
      platformName: platform.name,
      platformUrl: platform.url,
      lastSyncedAt: platform.coursesLastSyncedAt,
      source,
      auroraConfigured: Boolean(platform.auroraDatabaseName),
      auroraError,
      from,
      to,
      truncated: source === 'aurora' && records.length >= AURORA_ROW_LIMIT,
      customFieldNames: REPORT_CUSTOM_FIELDS,
      records: records.sort(byCourseThenName),
    };
  }

  // Aproximación con datos sincronizados: primer acceso a la plataforma dentro del rango.
  // Lee los campos personalizados de los cursos del informe con core_course_get_courses_by_field
  // (de 100 en 100) y los añade a cada fila. Devuelve los nombres en el orden en que los da Moodle.
  private async attachCustomFieldsViaWs(url: string, token: string, records: ScormUsageRecord[]): Promise<string[]> {
    const client = new MoodleClient(url, token);
    const courseIds = [...new Set(records.map((r) => r.courseId))];
    const byCourse = new Map<number, Record<string, string>>();
    const names: string[] = [];
    for (let i = 0; i < courseIds.length; i += 100) {
      const chunk = courseIds.slice(i, i + 100);
      const resp: any = await client.call('core_course_get_courses_by_field', { field: 'ids', value: chunk.join(',') }, 60000);
      for (const course of resp?.courses || []) {
        const values: Record<string, string> = {};
        for (const cf of course.customfields || []) {
          if (!cf?.name) continue;
          if (!names.includes(cf.name)) names.push(cf.name);
          const raw = cf.value ?? '';
          values[cf.name] = raw === null ? '' : String(raw).replace(/<[^>]*>/g, '').trim();
        }
        byCourse.set(Number(course.id), values);
      }
    }
    for (const r of records) r.customFields = byCourse.get(r.courseId) || {};
    return names;
  }

  private async fromSync(platformId: string, from: number, to: number): Promise<ScormUsageRecord[]> {
    const [courses, enrollments] = await Promise.all([
      this.prisma.course.findMany({
        where: { platformId, courseId: { not: SITE_COURSE_ID } },
        select: { courseId: true, courseName: true, shortname: true, startDate: true, endDate: true },
      }),
      this.prisma.courseEnrollment.findMany({
        where: { platformId, courseId: { not: SITE_COURSE_ID }, firstAccess: { gte: from, lte: to } },
        select: {
          courseId: true,
          userId: true,
          username: true,
          firstname: true,
          lastname: true,
          email: true,
          activeEnrollment: true,
          firstAccess: true,
          lastCourseAccess: true,
          roles: true,
        },
      }),
    ]);
    const courseById = new Map(courses.map((c) => [c.courseId, c]));

    return enrollments.map((e) => {
      const course = courseById.get(e.courseId);
      const exclusionReason = classifyAccount(e.username, e.firstname, e.lastname, e.roles);
      return {
        courseId: e.courseId,
        courseName: course?.courseName || `Curso ${e.courseId}`,
        courseShortname: course?.shortname || '',
        courseStartDate: course?.startDate || null,
        courseEndDate: course?.endDate || null,
        userId: e.userId,
        username: e.username,
        fullname: [e.firstname, e.lastname].filter(Boolean).join(' ').trim(),
        email: e.email || '',
        activeEnrollment: e.activeEnrollment,
        firstAccess: e.firstAccess as number,
        lastAccess: e.lastCourseAccess || null,
        customFields: {},
        excluded: exclusionReason !== null,
        exclusionReason,
      };
    });
  }

  // Detecta prefijo de tablas y versión del esquema SCORM de la instalación.
  private async detectSchema(databaseName: string): Promise<{ prefix: string; schema: ScormTrackSchema }> {
    const rows = await this.aurora.query<{ t: string; T?: string }>(DETECT_SCORM_TABLES_SQL, [databaseName]);
    const names = rows.map((r) => String(r.t ?? r.T ?? ''));
    const attempt = names.find((n) => n.endsWith('scorm_attempt'));
    const legacy = names.find((n) => n.endsWith('scorm_scoes_track'));
    const found = attempt ?? legacy;
    if (!found) throw new Error(`No hay tablas SCORM en la base de datos "${databaseName}".`);
    const prefix = found.slice(0, found.length - (attempt ? 'scorm_attempt' : 'scorm_scoes_track').length);
    if (!/^[A-Za-z0-9_]*$/.test(prefix)) throw new Error(`Prefijo de tablas no válido: "${prefix}".`);
    return { prefix, schema: attempt ? 'attempt' : 'legacy' };
  }

  // Primer acceso real al SCORM, con roles y campos personalizados de cada curso.
  private async fromAurora(databaseName: string, from: number, to: number) {
    const schemaName = this.aurora.quoteSchema(databaseName);
    const { prefix, schema } = await this.detectSchema(databaseName);
    const t: TableName = (name) => `${schemaName}.\`${prefix}${name}\``;

    const now = Math.floor(Date.now() / 1000);
    const rows = await this.aurora.query<any>(firstScormAccessSql(t, schema, AURORA_ROW_LIMIT), [now, from, to]);
    const base = rows.filter((r) => Number(r.courseid) !== SITE_COURSE_ID);

    const courseIds = [...new Set(base.map((r) => Number(r.courseid)))];
    const rolesByPair = new Map<string, string[]>();
    const fieldsByCourse = new Map<number, Record<string, string>>();
    const fieldOrder = new Map<string, number>();

    for (const ids of chunk(courseIds, COURSE_CHUNK)) {
      const [roleRows, fieldRows] = await Promise.all([
        this.aurora.query<any>(courseRolesSql(t), [ids]),
        this.aurora.query<any>(courseCustomFieldsSql(t), [ids]),
      ]);
      for (const r of roleRows) {
        const key = `${r.courseid}|${r.userid}`;
        rolesByPair.set(key, [...(rolesByPair.get(key) || []), String(r.role)]);
      }
      for (const f of fieldRows) {
        const label = String(f.name || f.shortname);
        if (!fieldOrder.has(label)) fieldOrder.set(label, Number(f.sortorder) || 0);
        const fields = fieldsByCourse.get(Number(f.courseid)) || {};
        fields[label] = formatCustomFieldValue(f);
        fieldsByCourse.set(Number(f.courseid), fields);
      }
    }

    const records: ScormUsageRecord[] = base.map((r) => {
      const courseId = Number(r.courseid);
      const userId = Number(r.userid);
      const username = String(r.username || '');
      const firstname = String(r.firstname || '');
      const lastname = String(r.lastname || '');
      const roles = rolesByPair.get(`${courseId}|${userId}`) || [];
      const exclusionReason = classifyAccount(username, firstname, lastname, roles);
      const active = r.activeenrol === null || r.activeenrol === undefined ? null : Number(r.activeenrol) === 1;
      return {
        courseId,
        courseName: String(r.fullname || `Curso ${courseId}`),
        courseShortname: String(r.shortname || ''),
        courseStartDate: Number(r.startdate) || null,
        courseEndDate: Number(r.enddate) || null,
        userId,
        username,
        fullname: [firstname, lastname].filter(Boolean).join(' ').trim(),
        email: String(r.email || ''),
        activeEnrollment: active,
        firstAccess: Number(r.firstaccess),
        lastAccess: Number(r.lastaccess) || null,
        customFields: fieldsByCourse.get(courseId) || {},
        excluded: exclusionReason !== null,
        exclusionReason,
      };
    });

    const customFieldNames = [...fieldOrder.entries()].sort((a, b) => a[1] - b[1]).map(([name]) => name);
    return { records, customFieldNames };
  }
}
