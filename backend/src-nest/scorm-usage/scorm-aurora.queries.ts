/**
 * Consultas de solo lectura contra la BD de un Moodle (reader de Aurora)
 * para el informe de primer acceso al SCORM.
 *
 * Fuente del dato: el elemento de seguimiento "x.start.time". Moodle lo
 * escribe al abrir cada SCO (mod/scorm/player.php) y NUNCA lo sobrescribe
 * (mod/scorm/locallib.php, scorm_insert_track: "keep the original value"),
 * así que el mínimo por alumno y curso es su primer acceso real al SCORM.
 * Se conserva aunque se dé de baja al alumno del curso, a diferencia de la
 * API de matrículas.
 *
 * `t(name)` recibe el nombre de tabla sin prefijo y devuelve el nombre
 * completo y seguro (esquema + prefijo), para no repetirlo en cada consulta.
 */
export type TableName = (name: string) => string;

// Moodle 4.3+: scorm_attempt + scorm_scoes_value. Antes: scorm_scoes_track.
export type ScormTrackSchema = 'attempt' | 'legacy';

// Tablas que delatan el esquema SCORM y el prefijo de la instalación.
export const DETECT_SCORM_TABLES_SQL = `
SELECT table_name AS t
FROM information_schema.tables
WHERE table_schema = ?
  AND (table_name LIKE '%scorm\\_attempt' OR table_name LIKE '%scorm\\_scoes\\_track')`;

// Primer "x.start.time" por curso y alumno; solo pares cuyo primer acceso cae en [desde, hasta].
function firstAccessSubquery(t: TableName, schema: ScormTrackSchema): string {
  if (schema === 'attempt') {
    return `
    SELECT s.course AS courseid, a.userid AS userid, MIN(v.timemodified) AS firstaccess
    FROM ${t('scorm_scoes_value')} v
    JOIN ${t('scorm_element')} el ON el.id = v.elementid
    JOIN ${t('scorm_attempt')} a ON a.id = v.attemptid
    JOIN ${t('scorm')} s ON s.id = a.scormid
    WHERE el.element = 'x.start.time'
    GROUP BY s.course, a.userid
    HAVING MIN(v.timemodified) BETWEEN ? AND ?`;
  }
  return `
    SELECT s.course AS courseid, tr.userid AS userid, MIN(tr.timemodified) AS firstaccess
    FROM ${t('scorm_scoes_track')} tr
    JOIN ${t('scorm')} s ON s.id = tr.scormid
    WHERE tr.element = 'x.start.time'
    GROUP BY s.course, tr.userid
    HAVING MIN(tr.timemodified) BETWEEN ? AND ?`;
}

// Filas del informe con datos de curso, alumno, matrícula y último acceso al curso.
// Parámetros: [ahora, desde, hasta].
export function firstScormAccessSql(t: TableName, schema: ScormTrackSchema, limit: number): string {
  return `
SELECT fa.courseid, fa.userid, fa.firstaccess,
       c.fullname, c.shortname, c.startdate, c.enddate,
       u.username, u.firstname, u.lastname, u.email, u.deleted,
       la.timeaccess AS lastaccess,
       (SELECT MAX(CASE WHEN ue.status = 0 AND e.status = 0 AND (ue.timeend = 0 OR ue.timeend > ?) THEN 1 ELSE 0 END)
          FROM ${t('user_enrolments')} ue
          JOIN ${t('enrol')} e ON e.id = ue.enrolid
         WHERE e.courseid = fa.courseid AND ue.userid = fa.userid) AS activeenrol
FROM (${firstAccessSubquery(t, schema)}
) fa
JOIN ${t('course')} c ON c.id = fa.courseid
JOIN ${t('user')} u ON u.id = fa.userid
LEFT JOIN ${t('user_lastaccess')} la ON la.userid = fa.userid AND la.courseid = fa.courseid
ORDER BY fa.firstaccess
LIMIT ${Math.max(1, Math.floor(limit))}`;
}

// Roles asignados en el contexto de curso (contextlevel 50). Parámetro: lista de cursos.
export function courseRolesSql(t: TableName): string {
  return `
SELECT ctx.instanceid AS courseid, ra.userid AS userid, r.shortname AS role
FROM ${t('role_assignments')} ra
JOIN ${t('context')} ctx ON ctx.id = ra.contextid AND ctx.contextlevel = 50
JOIN ${t('role')} r ON r.id = ra.roleid
WHERE ctx.instanceid IN (?)`;
}

// Campos personalizados de curso (expediente, acción, grupo, horas...). Parámetro: lista de cursos.
export function courseCustomFieldsSql(t: TableName): string {
  return `
SELECT d.instanceid AS courseid, f.shortname, f.name, f.type, f.configdata, f.sortorder,
       d.value, d.intvalue, d.charvalue
FROM ${t('customfield_data')} d
JOIN ${t('customfield_field')} f ON f.id = d.fieldid
JOIN ${t('customfield_category')} cat ON cat.id = f.categoryid
WHERE cat.component = 'core_course' AND cat.area = 'course' AND d.instanceid IN (?)`;
}

// Texto legible del valor de un campo personalizado según su tipo.
export function formatCustomFieldValue(row: {
  type: string;
  configdata: string | null;
  value: string | null;
  intvalue: number | string | null;
  charvalue: string | null;
}): string {
  const raw = row.value ?? '';
  switch (row.type) {
    case 'select': {
      let options: string[] = [];
      try {
        options = String(JSON.parse(row.configdata || '{}').options || '').split(/\r?\n/);
      } catch {
        options = [];
      }
      const index = Number(row.intvalue ?? raw);
      return index > 0 ? (options[index - 1] ?? '').trim() : '';
    }
    case 'checkbox':
      return Number(row.intvalue ?? raw) ? 'Sí' : 'No';
    case 'date': {
      const ts = Number(row.intvalue ?? raw);
      return ts > 0 ? new Date(ts * 1000).toLocaleDateString('es-ES', { timeZone: 'Europe/Madrid' }) : '';
    }
    default:
      // text/textarea: el textarea guarda HTML; se deja texto plano.
      return String(row.charvalue || raw)
        .replace(/<[^>]*>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
  }
}
