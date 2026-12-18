import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import {
  getPlatforms,
  getCourses,
  getCourseAccessReport,
  getCourseGradesReport,
  triggerPlatformSync,
  cancelSync,
  getSyncStatus,
  invalidateCache,
} from '../api';
import { formatPlatformDisplayName } from '@/lib/utils';
import { formatUnixSeconds } from '@/lib/formatters';
import { downloadXlsx } from '@/lib/excel';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table';
import Breadcrumb from './Breadcrumb';
import ErrorRetry from './ErrorRetry';

// Detecta cursos "plantilla" (no son cursos reales de alumnos) por el nombre
// de su categoría, para poder ocultarlos del listado con el toggle correspondiente.
function isTemplateCourse(course) {
  return /plantilla/i.test(course.category_name || '');
}

// Cualquier rol distinto de "student" (teacher, editingteacher, manager…)
// se trata como profesor/tutor de cara al filtro y a la etiqueta.
function isTeacherRole(student) {
  return Array.isArray(student.roles) && student.roles.length > 0 && !student.roles.includes('student');
}

// Placeholder de carga para listas (filas simples)
function ListSkeleton({ rows = 6 }) {
  return (
    <div className="cs-list">
      {Array.from({ length: rows }).map((_, idx) => (
        <Skeleton key={idx} className="h-11 w-full" />
      ))}
    </div>
  );
}

// Placeholder de carga para tablas (filas x columnas)
function TableSkeleton({ rows = 6, columns = 4 }) {
  return (
    <div className="cs-table-skeleton">
      {Array.from({ length: rows }).map((_, rowIdx) => (
        <div key={rowIdx} className="cs-table-skeleton-row">
          {Array.from({ length: columns }).map((__, colIdx) => (
            <Skeleton key={colIdx} className="h-4 flex-1" />
          ))}
        </div>
      ))}
    </div>
  );
}

function StatRow({ label, value }) {
  return (
    <div className="cs-stat-row">
      <span className="cs-stat-label">{label}</span>
      <span className="cs-stat-value">{value}</span>
    </div>
  );
}

// Página "Cursos y Alumnos" (menú principal). Navegación jerárquica en un
// solo componente con cuatro niveles controlados por `level`: plataformas ->
// cursos de la plataforma -> detalle de un curso (alumnos o desglose de
// almacenamiento) -> detalle de un alumno. Siempre arranca en `level ===
// 'platforms'`, pidiendo elegir plataforma explícitamente en vez de
// recordar la última visitada.
export default function CoursesStudentsPage() {
  const [level, setLevel] = useState('platforms');
  const [platforms, setPlatforms] = useState([]);
  const [platformsLoading, setPlatformsLoading] = useState(true);
  const [selectedPlatform, setSelectedPlatform] = useState(null);
  // Sincronización completa de la plataforma (storage + matrícula/accesos/
  // calificaciones/foros de "Cursos y Alumnos", como una sola operación) —
  // la misma que dispara el botón de Configuración. `globalSync` es el
  // estado CRUDO del backend (una sola sincronización a la vez, para toda
  // la app, identificada por `platform_id`), sondeado continuamente sin
  // importar qué plataforma se esté viendo — así, si la sync en curso es de
  // OTRA plataforma, esta página lo sabe y no se la apropia visualmente ni
  // deja cancelarla por error (bug encontrado en QA: navegar a otra
  // plataforma mientras una sync seguía corriendo hacía que esta página
  // mostrara su progreso como propio, y "Cancelar" cancelaba la de la otra).
  // `syncStatus` solo se usa para mensajes de error explícitos.
  const [globalSync, setGlobalSync] = useState(null);
  const [cancelingSync, setCancelingSync] = useState(false);
  const [syncStatus, setSyncStatus] = useState(null);
  const selectedPlatformIdRef = useRef(null);
  const prevRunningPlatformIdRef = useRef(null);

  const [platformSearch, setPlatformSearch] = useState('');
  const [courseData, setCourseData] = useState(null);
  const [coursesLoading, setCoursesLoading] = useState(false);
  const [coursesError, setCoursesError] = useState(null);
  const [courseSearch, setCourseSearch] = useState('');
  const [selectedCourse, setSelectedCourse] = useState(null);
  const [hideTemplates, setHideTemplates] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'active' | 'historical'
  const [dateFrom, setDateFrom] = useState(''); // 'YYYY-MM-DD', filtra por fecha de inicio del curso
  const [dateTo, setDateTo] = useState('');
  const [courseSortKey, setCourseSortKey] = useState(null);
  const [courseSortDir, setCourseSortDir] = useState('asc');

  const [courseTab, setCourseTab] = useState('students'); // 'detail' | 'students'

  const [accessReportData, setAccessReportData] = useState(null);
  const [accessReportLoading, setAccessReportLoading] = useState(false);
  const [accessReportError, setAccessReportError] = useState(null);
  const [studentSearch, setStudentSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all'); // 'all' | 'students' | 'teachers'

  // Búsqueda y orden propios de la pestaña "Informe global" (independientes
  // de los de "Lista de alumnos", aunque ambas pestañas leen los mismos
  // `accessReportData`, ya cargados al abrir el curso — se muestran de
  // inmediato, sin esperar a que el usuario pulse un botón).
  const [globalSearchTerm, setGlobalSearchTerm] = useState('');
  const [globalSortKey, setGlobalSortKey] = useState('lastname');
  const [globalSortDir, setGlobalSortDir] = useState('asc');

  // Informe de calificaciones de TODOS los alumnos del curso (distinto del
  // que se consulta para un solo alumno en el nivel "student"). Se lee de
  // Postgres (última sincronización guardada) y se carga de inmediato al
  // abrir el curso, igual que la lista de alumnos.
  const [gradesReportData, setGradesReportData] = useState(null);
  const [gradesReportLoading, setGradesReportLoading] = useState(false);
  const [gradesReportError, setGradesReportError] = useState(null);
  // Alumnos cuya fila de "Detalle" está desplegada mostrando todas sus
  // notas — por defecto solo se ve la primera, para no repetir dentro de
  // cada fila el mismo scroll que ya tiene el recuadro completo.
  const [expandedGradeStudents, setExpandedGradeStudents] = useState(() => new Set());

  function toggleGradeExpanded(userId) {
    setExpandedGradeStudents((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  }

  const [selectedStudent, setSelectedStudent] = useState(null);
  const [studentGrades, setStudentGrades] = useState(null);
  const [studentGradesLoading, setStudentGradesLoading] = useState(false);

  useEffect(() => {
    let isMounted = true;
    getPlatforms()
      .then((response) => {
        if (!isMounted) return;
        const list = (Array.isArray(response) ? response : []).sort((a, b) =>
          formatPlatformDisplayName(a.name).localeCompare(formatPlatformDisplayName(b.name))
        );
        setPlatforms(list);
      })
      .catch(() => {
        if (isMounted) setPlatforms([]);
      })
      .finally(() => {
        if (isMounted) setPlatformsLoading(false);
      });
    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    selectedPlatformIdRef.current = selectedPlatform?.id ?? null;
  }, [selectedPlatform]);

  // Sondeo continuo del estado de sincronización, independiente de qué
  // plataforma se esté viendo o de quién la haya disparado (esta página,
  // Configuración, u otra pestaña/persona) — así el botón "Sincronizar
  // plataforma" siempre refleja el estado REAL de la plataforma que se está
  // viendo, nunca el de otra. Cuando detecta que la sync de la plataforma
  // que seguimos viendo acaba de terminar, refresca sus datos.
  useEffect(() => {
    let cancelled = false;

    async function poll() {
      try {
        const status = await getSyncStatus();
        if (cancelled) return;
        setGlobalSync(status);

        const finishedPlatformId =
          prevRunningPlatformIdRef.current &&
          (status?.status !== 'running' || status?.platform_id !== prevRunningPlatformIdRef.current)
            ? prevRunningPlatformIdRef.current
            : null;
        prevRunningPlatformIdRef.current = status?.status === 'running' ? status.platform_id : null;

        if (finishedPlatformId && finishedPlatformId === selectedPlatformIdRef.current) {
          afterSyncFinished(finishedPlatformId);
        }
      } catch {
        // Sondeo puntual fallido: no interrumpe la vista, se reintenta en el próximo tick.
      }
    }

    poll();
    const intervalId = setInterval(poll, 2000);
    return () => {
      cancelled = true;
      clearInterval(intervalId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Navega al nivel "courses": selecciona la plataforma y carga su lista de cursos
  function openPlatform(platform) {
    setSelectedPlatform(platform);
    setCourseData(null);
    setCourseSearch('');
    setCoursesError(null);
    setSyncStatus(null);
    setLevel('courses');
    setCoursesLoading(true);

    getCourses({ moodleSource: platform.source })
      .then((response) => setCourseData(response))
      .catch(() => {
        setCourseData(null);
        setCoursesError('No se pudieron cargar los cursos de esta plataforma.');
      })
      .finally(() => setCoursesLoading(false));
  }

  // Se llama cuando el sondeo continuo detecta que la sync de `platformId`
  // acaba de terminar — solo si seguimos viendo esa misma plataforma en ese
  // momento (comprobado vía ref, no vía closure, porque el usuario pudo
  // haber navegado a otra plataforma mientras la sync seguía corriendo).
  async function afterSyncFinished(platformId) {
    invalidateCache('platforms');
    const platformsList = await getPlatforms();
    if (selectedPlatformIdRef.current !== platformId) return;
    const refreshed = platformsList.find((p) => p.id === platformId);
    if (refreshed) setSelectedPlatform(refreshed);
    if (selectedCourse) {
      loadAccessReport(selectedCourse.course_id);
      loadGradesReport(selectedCourse.course_id);
    }
  }

  const syncingThisPlatform = Boolean(
    globalSync?.status === 'running' && selectedPlatform && globalSync?.platform_id === selectedPlatform.id,
  );
  const syncingOtherPlatform = Boolean(
    globalSync?.status === 'running' && selectedPlatform && globalSync?.platform_id && globalSync.platform_id !== selectedPlatform.id,
  );

  // Dispara la sincronización de la plataforma vista actualmente; actualiza
  // el estado de forma optimista hasta que el sondeo continuo lo confirme
  async function handleSyncCourses() {
    if (!selectedPlatform || syncingThisPlatform || syncingOtherPlatform) return;
    setSyncStatus(null);
    try {
      await triggerPlatformSync(selectedPlatform.id);
      // Reflejo optimista inmediato — el sondeo continuo (arriba) lo
      // confirmará/corregirá en el siguiente tick como muy tarde en 2s.
      setGlobalSync({
        status: 'running',
        platform_id: selectedPlatform.id,
        current_platform: selectedPlatform.name,
        current_step: 'Iniciando sincronización',
      });
      prevRunningPlatformIdRef.current = selectedPlatform.id;
    } catch (err) {
      if (err.status === 409) return; // carrera con otro disparo casi simultáneo; el sondeo ya lo reflejará
      setSyncStatus({ status: 'failed', sync_errors: [err.message] });
    }
  }

  // Solicita cancelar la sincronización global en curso
  async function handleCancelSync() {
    setCancelingSync(true);
    try {
      await cancelSync();
    } catch (err) {
      setSyncStatus({ status: 'failed', sync_errors: [err.message] });
    } finally {
      setCancelingSync(false);
    }
  }

  // Aplana categorías/cursos de la plataforma elegida en una sola lista
  const allCourses = useMemo(() => {
    if (!courseData?.categories?.length) return [];
    const list = [];
    for (const cat of courseData.categories) {
      for (const course of cat.courses) {
        list.push({ ...course, category_name: cat.category_name });
      }
    }
    return list;
  }, [courseData]);

  // Lista filtrada de la pantalla inicial "elige una plataforma" (25
  // plataformas es demasiado para escanear sin buscador).
  const filteredPlatforms = useMemo(() => {
    if (!platformSearch.trim()) return platforms;
    const term = platformSearch.toLowerCase();
    return platforms.filter((p) => formatPlatformDisplayName(p.name).toLowerCase().includes(term));
  }, [platforms, platformSearch]);

  const templateCount = useMemo(
    () => allCourses.filter(isTemplateCourse).length,
    [allCourses]
  );

  // Alterna asc/desc en la misma columna; columna nueva reinicia en "asc"
  function handleCourseSort(key) {
    if (courseSortKey === key) {
      setCourseSortDir((direction) => (direction === 'asc' ? 'desc' : 'asc'));
    } else {
      setCourseSortKey(key);
      setCourseSortDir('asc');
    }
  }

  function courseSortIcon(key) {
    if (courseSortKey !== key) return ' ↕';
    return courseSortDir === 'asc' ? ' ↑' : ' ↓';
  }

  // Todo lo que afecta al conjunto de cursos EXCEPTO el propio filtro de
  // estado (activo/histórico) — así los contadores de las pestañas "Todos
  // (N)"/"Activos (N)" reflejan el mismo conjunto que el título de la
  // tabla ("Cursos de X (N)"), en vez de contar sobre allCourses sin
  // aplicar "Ocultar plantillas"/búsqueda/fechas como antes (lo que
  // producía dos cifras distintas para la misma pantalla).
  const baseFilteredCourses = useMemo(() => {
    let list = hideTemplates ? allCourses.filter((c) => !isTemplateCourse(c)) : allCourses;
    if (dateFrom) {
      const fromSeconds = new Date(`${dateFrom}T00:00:00`).getTime() / 1000;
      list = list.filter((c) => c.start_date && c.start_date >= fromSeconds);
    }
    if (dateTo) {
      const toSeconds = new Date(`${dateTo}T23:59:59`).getTime() / 1000;
      list = list.filter((c) => c.start_date && c.start_date <= toSeconds);
    }
    if (courseSearch.trim()) {
      const term = courseSearch.toLowerCase();
      list = list.filter(
        (c) =>
          c.course_name.toLowerCase().includes(term) ||
          (c.shortname || '').toLowerCase().includes(term) ||
          c.category_name.toLowerCase().includes(term)
      );
    }
    return list;
  }, [allCourses, courseSearch, hideTemplates, dateFrom, dateTo]);

  const activeCount = useMemo(
    () => baseFilteredCourses.filter((c) => !c.is_historical).length,
    [baseFilteredCourses]
  );
  const historicalCount = useMemo(
    () => baseFilteredCourses.filter((c) => c.is_historical).length,
    [baseFilteredCourses]
  );

  const filteredCourses = useMemo(() => {
    let list = baseFilteredCourses;
    if (statusFilter === 'active') list = list.filter((c) => !c.is_historical);
    if (statusFilter === 'historical') list = list.filter((c) => c.is_historical);
    if (!courseSortKey) return list;
    return [...list].sort((a, b) => {
      const valA = a[courseSortKey] ?? 0;
      const valB = b[courseSortKey] ?? 0;
      if (typeof valA === 'string') {
        return courseSortDir === 'asc' ? valA.localeCompare(valB) : valB.localeCompare(valA);
      }
      return courseSortDir === 'asc' ? valA - valB : valB - valA;
    });
  }, [baseFilteredCourses, statusFilter, courseSortKey, courseSortDir]);

  // Navega al nivel "course" y precarga sus informes guardados (no dispara sync)
  function openCourse(course) {
    setSelectedCourse(course);
    setCourseTab('students');
    setAccessReportData(null);
    setAccessReportError(null);
    setStudentSearch('');
    setGlobalSearchTerm('');
    setGradesReportData(null);
    setGradesReportError(null);
    setExpandedGradeStudents(new Set());
    setLevel('course');
    // Los datos de matrícula/accesos y de calificaciones ya están guardados
    // en Postgres desde la última sincronización — se cargan siempre al
    // abrir el curso, en todas las pestañas, sin esperar a que el usuario
    // pulse un botón. El botón "Sincronizar plataforma" (arriba) es el único
    // que trae datos nuevos de Moodle; estos dos solo leen lo ya guardado.
    loadAccessReport(course.course_id);
    loadGradesReport(course.course_id);
  }

  // Carga la lista de alumnos/accesos del curso (datos ya sincronizados, no en vivo)
  function loadAccessReport(courseId) {
    setAccessReportLoading(true);
    setAccessReportError(null);
    getCourseAccessReport(courseId, { moodleSource: selectedPlatform.source })
      .then((response) => setAccessReportData(response))
      .catch(() => {
        setAccessReportData(null);
        setAccessReportError('No se pudo cargar la lista de alumnos de este curso.');
      })
      .finally(() => setAccessReportLoading(false));
  }

  // Carga el detalle de calificaciones por alumno (guardado en Postgres en
  // la última sincronización, no en vivo); puede venir marcado como no
  // disponible si la plataforma no tiene esa función habilitada en su Web
  // Service externo.
  function loadGradesReport(courseId) {
    if (!selectedPlatform) return;
    setGradesReportLoading(true);
    setGradesReportError(null);
    getCourseGradesReport(courseId, { moodleSource: selectedPlatform.source })
      .then((response) => setGradesReportData(response))
      .catch(() => {
        setGradesReportData(null);
        setGradesReportError('No se pudo cargar el informe de calificaciones de este curso.');
      })
      .finally(() => setGradesReportLoading(false));
  }

  // Orden de la pestaña "Informe global", independiente del de "Lista de alumnos"
  function handleGlobalSort(key) {
    if (globalSortKey === key) {
      setGlobalSortDir((direction) => (direction === 'asc' ? 'desc' : 'asc'));
    } else {
      setGlobalSortKey(key);
      setGlobalSortDir('asc');
    }
  }

  function globalSortIcon(key) {
    if (globalSortKey !== key) return ' ↕';
    return globalSortDir === 'asc' ? ' ↑' : ' ↓';
  }

  // Exporta la ficha de alumnos ("Informe global") a un .xlsx real usando
  // downloadXlsx, con las mismas columnas que se ven en la pestaña.
  function handleExportGlobalReport() {
    if (!globalReportRows.length) return;

    const columns = [
      { header: 'Nombre', key: 'nombre', width: 16 },
      { header: 'Apellidos', key: 'apellidos', width: 20 },
      { header: 'Matrícula activa', key: 'matricula', width: 14 },
      { header: 'Usuario', key: 'usuario', width: 14 },
      { header: 'Email', key: 'email', width: 30 },
      { header: 'Primer acceso (sitio)', key: 'primerAcceso', width: 18 },
      { header: 'Último acceso (curso)', key: 'ultimoAcceso', width: 18 },
      { header: 'Actividades de aprendizaje', key: 'actividades', width: 15 },
      { header: 'Nota final', key: 'notaFinal', width: 12 },
      { header: 'Evaluaciones', key: 'evaluaciones', width: 13 },
      { header: 'Mensajes Foro', key: 'mensajesForo', width: 13 },
    ];

    const rows = globalReportRows.map((student) => ({
      nombre: student.firstname || '',
      apellidos: student.lastname || '',
      matricula: student.activeEnrollment === null ? 'No disponible' : student.activeEnrollment ? 'Sí' : 'No',
      usuario: student.username,
      email: student.email || '',
      primerAcceso: formatUnixSeconds(student.firstAccess),
      ultimoAcceso: formatUnixSeconds(student.lastCourseAccess),
      actividades:
        student.activitiesTotal === null
          ? 'No disponible'
          : `${student.activitiesCompleted}/${student.activitiesTotal}`,
      notaFinal: student.finalGrade === null ? 'No disponible' : student.finalGrade,
      evaluaciones:
        student.evaluationsTotal === null
          ? 'No disponible'
          : `${student.evaluationsCompleted}/${student.evaluationsTotal}`,
      mensajesForo: student.forumMessageCount === null ? 'No disponible' : student.forumMessageCount,
    }));

    const courseLabel = selectedCourse?.shortname || selectedCourse?.course_name || 'curso';
    downloadXlsx({
      filename: `informe-global-${courseLabel}.xlsx`,
      sheetName: 'Ficha de alumnos',
      columns,
      rows,
    });
  }

  // Exporta el detalle de calificaciones a .xlsx. Cada alumno puede ocupar
  // varias filas (una por ítem evaluable); `groupStartRows` marca la fila
  // donde empieza cada alumno para que downloadXlsx la resalte visualmente.
  function handleExportGradesReport() {
    if (!gradesReportData?.students?.length) return;

    const columns = [
      { header: 'Alumno', key: 'alumno', width: 26 },
      { header: 'Evaluaciones', key: 'evaluaciones', width: 14 },
      { header: 'Nota curso (/10)', key: 'notaCurso', width: 15 },
      { header: 'Ítem evaluable', key: 'item', width: 42, wrap: true },
      { header: 'Nota del ítem', key: 'notaItem', width: 14 },
      { header: 'Nota (/10)', key: 'notaItem10', width: 12 },
    ];

    const rows = [];
    const groupStartRows = [];

    for (const student of gradesReportData.students) {
      // +1 por la fila de cabecera del Excel, +1 porque las filas se numeran desde 1
      groupStartRows.push(rows.length + 2);

      const base = {
        alumno: student.fullname,
        evaluaciones: `${student.completedItems}/${student.totalItems}`,
        notaCurso: student.courseScoreOutOf10,
      };

      if (!student.items.length) {
        rows.push({ ...base, item: '', notaItem: '', notaItem10: '' });
        continue;
      }

      student.items.forEach((item, idx) => {
        rows.push({
          ...(idx === 0 ? base : { alumno: '', evaluaciones: '', notaCurso: '' }),
          item: item.itemName,
          notaItem: item.gradeFormatted,
          notaItem10: item.scoreOutOf10,
        });
      });
    }

    const courseLabel = selectedCourse?.shortname || selectedCourse?.course_name || 'curso';
    downloadXlsx({
      filename: `calificaciones-${courseLabel}.xlsx`,
      sheetName: 'Detalle de calificaciones',
      columns,
      rows,
      groupStartRows,
    });
  }

  const allStudents = accessReportData?.students || [];
  // Cuenta alumnos vs. profesores/tutores por separado (ver isTeacherRole)
  const studentsCount = useMemo(() => allStudents.filter((s) => !isTeacherRole(s)).length, [allStudents]);
  const teachersCount = useMemo(() => allStudents.filter(isTeacherRole).length, [allStudents]);

  // Filas de la pestaña "Informe global": mismos datos que "Lista de
  // alumnos" pero con su propia búsqueda y orden por columna.
  // Busca y ordena sobre la misma lista base que "Lista de alumnos", con su propio criterio
  const globalReportRows = useMemo(() => {
    let filtered = allStudents;
    if (globalSearchTerm.trim()) {
      const term = globalSearchTerm.toLowerCase();
      filtered = filtered.filter(
        (s) =>
          s.firstname.toLowerCase().includes(term) ||
          s.lastname.toLowerCase().includes(term) ||
          s.username.toLowerCase().includes(term) ||
          s.email.toLowerCase().includes(term)
      );
    }
    return [...filtered].sort((a, b) => {
      const valA = a[globalSortKey] ?? 0;
      const valB = b[globalSortKey] ?? 0;
      if (typeof valA === 'string') {
        return globalSortDir === 'asc' ? valA.localeCompare(valB) : valB.localeCompare(valA);
      }
      return globalSortDir === 'asc' ? valA - valB : valB - valA;
    });
  }, [allStudents, globalSearchTerm, globalSortKey, globalSortDir]);

  // Pestaña "Lista de alumnos": filtra por rol (alumno/profesor) y texto de búsqueda
  const filteredStudents = useMemo(() => {
    let list = allStudents;
    if (roleFilter === 'students') list = list.filter((s) => !isTeacherRole(s));
    if (roleFilter === 'teachers') list = list.filter(isTeacherRole);
    if (!studentSearch.trim()) return list;
    const term = studentSearch.toLowerCase();
    return list.filter(
      (s) =>
        s.firstname.toLowerCase().includes(term) ||
        s.lastname.toLowerCase().includes(term) ||
        s.username.toLowerCase().includes(term) ||
        s.email.toLowerCase().includes(term)
    );
  }, [allStudents, roleFilter, studentSearch]);

  // Navega al nivel "student": busca sus notas dentro del informe de calificaciones ya cargado
  function openStudent(student) {
    setSelectedStudent(student);
    setStudentGrades(null);
    setLevel('student');

    setStudentGradesLoading(true);
    getCourseGradesReport(selectedCourse.course_id, { moodleSource: selectedPlatform.source })
      .then((response) => {
        if (!response?.available) return;
        const match = response.students.find((s) => s.userId === student.userId);
        setStudentGrades(match || null);
      })
      .catch(() => setStudentGrades(null))
      .finally(() => setStudentGradesLoading(false));
  }

  function backToPlatforms() {
    setLevel('platforms');
    setSelectedPlatform(null);
    setSelectedCourse(null);
    setSelectedStudent(null);
  }

  function backToCourses() {
    setLevel('courses');
    setSelectedCourse(null);
    setSelectedStudent(null);
  }

  function backToCourse() {
    setLevel('course');
    setSelectedStudent(null);
  }

  // Construye las migas de pan según el nivel actual; el último nivel nunca es clicable
  const breadcrumbItems = [
    { label: 'Plataformas', onClick: level !== 'platforms' ? backToPlatforms : undefined },
  ];
  if (selectedPlatform) {
    breadcrumbItems.push({
      label: formatPlatformDisplayName(selectedPlatform.name),
      onClick: level !== 'courses' ? backToCourses : undefined,
    });
  }
  if (selectedCourse) {
    breadcrumbItems.push({
      label: selectedCourse.course_name,
      onClick: level === 'student' ? backToCourse : undefined,
    });
  }
  if (selectedStudent) {
    breadcrumbItems.push({ label: `${selectedStudent.firstname} ${selectedStudent.lastname}`.trim() });
  }

  return (
    <div className="section-stack">
      <div className="config-header">
        <div>
          <p className="eyebrow">Moodle Insights</p>
          <h2 className="card-title section-title">Cursos y Alumnos</h2>
          <p className="panel-description">
            Explora cada plataforma, sus cursos y el detalle de cada alumno matriculado.
          </p>
        </div>
      </div>

      <Breadcrumb items={breadcrumbItems} />

      {level === 'platforms' && (
        <Card className="p-4 min-w-0">
          {platformsLoading ? (
            <ListSkeleton rows={8} />
          ) : !platforms.length ? (
            <p className="empty">No hay plataformas configuradas todavía.</p>
          ) : (
            <>
              <p className="panel-description cs-platform-prompt">
                Elige una plataforma para ver sus cursos y alumnos.
              </p>
              <Input
                type="text"
                className="table-search"
                placeholder="Buscar plataforma"
                value={platformSearch}
                onChange={(e) => setPlatformSearch(e.target.value)}
              />
              {!filteredPlatforms.length && (
                <p className="empty">No se encontraron plataformas.</p>
              )}
              <div className="cs-platform-grid">
                {filteredPlatforms.map((p) => (
                  <button
                    key={p.source}
                    type="button"
                    className="cs-platform-card"
                    onClick={() => openPlatform(p)}
                  >
                    {formatPlatformDisplayName(p.name)}
                  </button>
                ))}
              </div>
            </>
          )}
        </Card>
      )}

      {level === 'courses' && (
        <Card className="p-4 min-w-0">
          <div className="table-header-row">
            <h3 className="card-title table-title">
              Cursos de {formatPlatformDisplayName(selectedPlatform.name)} ({filteredCourses.length})
            </h3>
            <Input
              type="text"
              className="table-search"
              placeholder="Buscar curso o categoría"
              value={courseSearch}
              onChange={(e) => setCourseSearch(e.target.value)}
            />
          </div>
          <div className="course-breakdown-actions">
            <p className="course-breakdown-warning">
              {selectedPlatform.coursesLastSyncedAt
                ? `Última sincronización: ${new Date(selectedPlatform.coursesLastSyncedAt).toLocaleString('es-CL')}.`
                : allCourses.length > 0
                  // coursesLastSyncedAt puede seguir sin fijar aunque ya haya cursos
                  // cargados (p. ej. datos migrados antes de que existiera esta marca
                  // de tiempo) — no decir "sin datos" cuando la tabla de abajo sí los
                  // tiene sería engañoso.
                  ? 'Hay cursos cargados, pero la sincronización dedicada de matrícula y accesos todavía no se ha ejecutado para esta plataforma.'
                  : selectedPlatform.lastSyncedAt
                    ? 'Esta plataforma todavía no tiene datos de cursos y alumnos.'
                    : 'Esta plataforma todavía no se ha sincronizado.'}
              {' '}Algunas plataformas pueden tardar algo más en sincronizar.
            </p>
            <Button
              type="button"
              className="course-breakdown-sync-btn"
              onClick={handleSyncCourses}
              disabled={syncingThisPlatform || syncingOtherPlatform}
            >
              {syncingThisPlatform
                ? globalSync?.current_step || 'Sincronizando…'
                : 'Sincronizar plataforma'}
            </Button>
            {syncingThisPlatform && (
              <Button type="button" variant="outline" onClick={handleCancelSync} disabled={cancelingSync}>
                {cancelingSync ? 'Cancelando…' : 'Cancelar sincronización'}
              </Button>
            )}
          </div>
          {syncingOtherPlatform && (
            <Alert>
              <AlertDescription>
                Hay una sincronización en curso en otra plataforma
                {globalSync?.current_platform ? ` (${formatPlatformDisplayName(globalSync.current_platform)})` : ''}.
                Este botón se habilitará cuando termine.
              </AlertDescription>
            </Alert>
          )}
          {!syncingThisPlatform && !syncingOtherPlatform && syncStatus?.status === 'failed' && Boolean(syncStatus.sync_errors?.length) && (
            <Alert variant="destructive">
              <AlertDescription>{syncStatus.sync_errors[syncStatus.sync_errors.length - 1]}</AlertDescription>
            </Alert>
          )}
          <div className="cs-role-filter">
            <button
              type="button"
              className={`cs-role-chip ${statusFilter === 'all' ? 'active' : ''}`}
              onClick={() => setStatusFilter('all')}
            >
              Todos ({activeCount + historicalCount})
            </button>
            <button
              type="button"
              className={`cs-role-chip ${statusFilter === 'active' ? 'active' : ''}`}
              onClick={() => setStatusFilter('active')}
            >
              Activos ({activeCount})
            </button>
            <button
              type="button"
              className={`cs-role-chip ${statusFilter === 'historical' ? 'active' : ''}`}
              onClick={() => setStatusFilter('historical')}
            >
              Históricos ({historicalCount})
            </button>
          </div>
          <div className="cs-date-filter flex items-center gap-2.5 flex-wrap">
            <Label className="eyebrow" style={{ margin: 0 }}>Inicio del curso:</Label>
            <Input
              type="date"
              className="table-search"
              style={{ width: 'auto' }}
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
            />
            <span className="panel-description" style={{ margin: 0 }}>a</span>
            <Input
              type="date"
              className="table-search"
              style={{ width: 'auto' }}
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
            />
            {(dateFrom || dateTo) && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setDateFrom('');
                  setDateTo('');
                }}
              >
                Limpiar fechas
              </Button>
            )}
          </div>
          {templateCount > 0 && (
            <button
              type="button"
              className="cs-template-toggle"
              onClick={() => setHideTemplates((prev) => !prev)}
            >
              {hideTemplates
                ? `Mostrar plantillas (${templateCount} ocultas)`
                : `Ocultar plantillas (${templateCount})`}
            </button>
          )}
          {coursesLoading ? (
            <TableSkeleton columns={6} />
          ) : coursesError ? (
            <ErrorRetry message={coursesError} onRetry={() => openPlatform(selectedPlatform)} />
          ) : !allCourses.length ? (
            <p className="empty">
              No hay datos de cursos para esta plataforma. Sincronízala primero en Configuración.
            </p>
          ) : (
            <div className="cs-report-box table-wrapper insights-table-wrapper">
              <table className="course-table cs-courses-table">
                <thead>
                  <tr>
                    <th className="sortable" onClick={() => handleCourseSort('course_name')}>
                      Curso{courseSortIcon('course_name')}
                    </th>
                    <th className="sortable" onClick={() => handleCourseSort('category_name')}>
                      Categoría{courseSortIcon('category_name')}
                    </th>
                    <th className="sortable" onClick={() => handleCourseSort('is_historical')}>
                      Status{courseSortIcon('is_historical')}
                    </th>
                    <th className="sortable right" onClick={() => handleCourseSort('enrolled_count')}>
                      Alumnos{courseSortIcon('enrolled_count')}
                    </th>
                    <th className="sortable" onClick={() => handleCourseSort('start_date')}>
                      Inicio{courseSortIcon('start_date')}
                    </th>
                    <th className="sortable" onClick={() => handleCourseSort('end_date')}>
                      Fin{courseSortIcon('end_date')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredCourses.map((course) => (
                    <tr
                      key={course.course_id}
                      className="course-row-clickable"
                      onClick={() => openCourse(course)}
                    >
                      <td>
                        <div className="course-cell">
                          <span className="course-name-text">{course.course_name}</span>
                          {course.shortname && (
                            <span className="course-short">{course.shortname}</span>
                          )}
                        </div>
                      </td>
                      <td>
                        <span className="cat-badge">{course.category_name}</span>
                        {isTemplateCourse(course) && (
                          <Badge variant="secondary" className="cs-template-badge">
                            Plantilla
                          </Badge>
                        )}
                      </td>
                      <td>
                        <Badge variant={course.is_historical ? 'outline' : 'secondary'}>
                          {course.is_historical ? 'Histórico' : 'Activo'}
                        </Badge>
                      </td>
                      <td className="right mono">{course.enrolled_count}</td>
                      <td>{course.start_date ? formatUnixSeconds(course.start_date) : '—'}</td>
                      <td>{course.end_date ? formatUnixSeconds(course.end_date) : '—'}</td>
                    </tr>
                  ))}
                  {!filteredCourses.length && (
                    <tr>
                      <td colSpan={6} className="empty">
                        No se encontraron cursos.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {level === 'course' && selectedCourse && (
        <Card className="p-4 min-w-0">
          <div className="cs-tabs">
            <button
              type="button"
              className={`cs-tab ${courseTab === 'students' ? 'active' : ''}`}
              onClick={() => setCourseTab('students')}
            >
              Lista de alumnos
            </button>
            <button
              type="button"
              className={`cs-tab ${courseTab === 'global' ? 'active' : ''}`}
              onClick={() => setCourseTab('global')}
            >
              Informe global
            </button>
            <button
              type="button"
              className={`cs-tab ${courseTab === 'grades' ? 'active' : ''}`}
              onClick={() => setCourseTab('grades')}
            >
              Calificaciones
            </button>
            <button
              type="button"
              className={`cs-tab ${courseTab === 'detail' ? 'active' : ''}`}
              onClick={() => setCourseTab('detail')}
            >
              Detalle del curso
            </button>
          </div>

          {courseTab === 'students' && (
            <>
              <Input
                type="text"
                className="table-search"
                placeholder="Buscar alumno, usuario o email"
                value={studentSearch}
                onChange={(e) => setStudentSearch(e.target.value)}
              />
              <div className="cs-role-filter">
                <button
                  type="button"
                  className={`cs-role-chip ${roleFilter === 'all' ? 'active' : ''}`}
                  onClick={() => setRoleFilter('all')}
                >
                  Todos ({studentsCount + teachersCount})
                </button>
                <button
                  type="button"
                  className={`cs-role-chip ${roleFilter === 'students' ? 'active' : ''}`}
                  onClick={() => setRoleFilter('students')}
                >
                  Alumnos ({studentsCount})
                </button>
                <button
                  type="button"
                  className={`cs-role-chip ${roleFilter === 'teachers' ? 'active' : ''}`}
                  onClick={() => setRoleFilter('teachers')}
                >
                  Profesores/tutores ({teachersCount})
                </button>
              </div>
              {accessReportLoading ? (
                <>
                  <p className="cs-detail-loading-note">Cargando la última sincronización guardada…</p>
                  <TableSkeleton columns={6} />
                </>
              ) : accessReportError ? (
                <ErrorRetry
                  message={accessReportError}
                  onRetry={() => loadAccessReport(selectedCourse.course_id)}
                />
              ) : accessReportData?.neverSynced ? (
                <p className="empty">
                  Esta plataforma todavía no tiene datos de cursos y alumnos — pulsa "Sincronizar
                  plataforma" arriba para traerlos por primera vez.
                </p>
              ) : !filteredStudents.length ? (
                <p className="empty">No hay alumnos matriculados en este curso.</p>
              ) : (
                <div className="table-wrapper insights-table-wrapper">
                  <table className="course-table">
                    <thead>
                      <tr>
                        <th>Nombre</th>
                        <th>Apellidos</th>
                        <th>Usuario</th>
                        <th>Email</th>
                        <th>Rol</th>
                        <th>Nota final</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredStudents.map((student) => (
                        <tr
                          key={student.userId}
                          className="course-row-clickable"
                          onClick={() => openStudent(student)}
                        >
                          <td>{student.firstname || '—'}</td>
                          <td>{student.lastname || '—'}</td>
                          <td className="mono">{student.username}</td>
                          <td>{student.email || '—'}</td>
                          <td>
                            <Badge variant={isTeacherRole(student) ? 'outline' : 'secondary'}>
                              {isTeacherRole(student) ? 'Profesor/tutor' : 'Alumno'}
                            </Badge>
                          </td>
                          <td>{student.finalGrade ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}

          {courseTab === 'global' && (
            <>
              <div className="table-header-row">
                <p className="panel-description">
                  Matrícula, accesos, actividades completadas, nota final y mensajes de foro
                  de cada alumno, según los datos que expone el Web Service de Moodle.
                </p>
              </div>
              <div className="course-breakdown-actions">
                <p className="course-breakdown-warning">
                  Datos de la última sincronización guardada. Si necesitas datos más recientes de
                  Moodle, usa "Sincronizar plataforma" arriba y luego "Actualizar informe" aquí.
                </p>
                <Button
                  type="button"
                  className="course-breakdown-sync-btn"
                  onClick={() => loadAccessReport(selectedCourse.course_id)}
                  disabled={accessReportLoading}
                >
                  {accessReportLoading ? 'Actualizando…' : 'Actualizar informe'}
                </Button>
                {Boolean(globalReportRows.length) && (
                  <Button type="button" variant="outline" onClick={handleExportGlobalReport}>
                    Descargar informe (Excel)
                  </Button>
                )}
              </div>

              {accessReportLoading ? (
                <TableSkeleton columns={6} />
              ) : accessReportError ? (
                <ErrorRetry
                  message={accessReportError}
                  onRetry={() => loadAccessReport(selectedCourse.course_id)}
                />
              ) : accessReportData?.neverSynced ? (
                <p className="empty">
                  Esta plataforma todavía no tiene datos de cursos y alumnos — pulsa "Sincronizar
                  plataforma" en la lista de cursos.
                </p>
              ) : !globalReportRows.length ? (
                <p className="empty">No hay alumnos matriculados en este curso.</p>
              ) : (
                <>
                  <Input
                    type="text"
                    className="table-search"
                    placeholder="Buscar alumno, usuario o email"
                    value={globalSearchTerm}
                    onChange={(e) => setGlobalSearchTerm(e.target.value)}
                  />
                  <div className="cs-report-box table-wrapper insights-table-wrapper">
                    <Table className="course-table access-report-table">
                      <TableHeader>
                        <TableRow>
                          <TableHead className="sortable" onClick={() => handleGlobalSort('firstname')}>
                            Nombre{globalSortIcon('firstname')}
                          </TableHead>
                          <TableHead className="sortable" onClick={() => handleGlobalSort('lastname')}>
                            Apellidos{globalSortIcon('lastname')}
                          </TableHead>
                          <TableHead>Matrícula activa</TableHead>
                          <TableHead className="sortable" onClick={() => handleGlobalSort('username')}>
                            Usuario{globalSortIcon('username')}
                          </TableHead>
                          <TableHead className="sortable" onClick={() => handleGlobalSort('email')}>
                            Email{globalSortIcon('email')}
                          </TableHead>
                          <TableHead className="sortable" onClick={() => handleGlobalSort('firstAccess')}>
                            Primer acceso (sitio){globalSortIcon('firstAccess')}
                          </TableHead>
                          <TableHead
                            className="sortable"
                            onClick={() => handleGlobalSort('lastCourseAccess')}
                          >
                            Último acceso (curso){globalSortIcon('lastCourseAccess')}
                          </TableHead>
                          <TableHead>Tiempo acumulado</TableHead>
                          <TableHead>Actividades de aprendizaje</TableHead>
                          <TableHead>Nota final</TableHead>
                          <TableHead>Evaluaciones</TableHead>
                          <TableHead>Correos</TableHead>
                          <TableHead>Mensajes Foro</TableHead>
                          <TableHead>Mensajes chats</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {globalReportRows.map((student) => (
                          <TableRow key={student.userId}>
                            <TableCell>{student.firstname || '—'}</TableCell>
                            <TableCell>{student.lastname || '—'}</TableCell>
                            <TableCell>
                              {student.activeEnrollment === null
                                ? 'No disponible'
                                : student.activeEnrollment
                                  ? 'Sí'
                                  : 'No'}
                            </TableCell>
                            <TableCell className="mono">{student.username}</TableCell>
                            <TableCell>{student.email || '—'}</TableCell>
                            <TableCell>{formatUnixSeconds(student.firstAccess)}</TableCell>
                            <TableCell>{formatUnixSeconds(student.lastCourseAccess)}</TableCell>
                            <TableCell className="muted" title="No disponible por Web Services">—</TableCell>
                            <TableCell>
                              {student.activitiesTotal === null ? (
                                <span className="muted" title="Requiere 'Finalización de actividades' activada en el curso">
                                  No disponible
                                </span>
                              ) : (
                                `${student.activitiesCompleted}/${student.activitiesTotal}`
                              )}
                            </TableCell>
                            <TableCell>
                              {student.finalGrade === null ? (
                                <span className="muted" title="Requiere permiso de calificaciones habilitado">
                                  No disponible
                                </span>
                              ) : (
                                student.finalGrade
                              )}
                            </TableCell>
                            <TableCell>
                              {student.evaluationsTotal === null ? (
                                <span className="muted" title="Requiere permiso de calificaciones habilitado">
                                  No disponible
                                </span>
                              ) : (
                                `${student.evaluationsCompleted}/${student.evaluationsTotal}`
                              )}
                            </TableCell>
                            <TableCell className="muted" title="No disponible por Web Services">—</TableCell>
                            <TableCell>
                              {student.forumMessageCount === null ? (
                                <span className="muted" title="No hay foros disponibles en este curso">
                                  No disponible
                                </span>
                              ) : (
                                student.forumMessageCount
                              )}
                            </TableCell>
                            <TableCell className="muted" title="No disponible por Web Services">—</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                  <p className="history-note">
                    "Registros", "Tiempo acumulado", "Correos" y "Mensajes chats" no están
                    disponibles por Web Services de Moodle — solo existen dentro de plugins de
                    informes (como block_advanced_reports), que no exponen API. "Actividades de
                    aprendizaje" necesita que el curso tenga activada la "Finalización de
                    actividades"; "Nota final" necesita el permiso de calificaciones habilitado;
                    "Mensajes Foro" necesita que el curso tenga al menos un foro.
                  </p>
                </>
              )}
            </>
          )}

          {courseTab === 'grades' && (
            <>
              <div className="table-header-row">
                <p className="panel-description">
                  Nota de cada tarea, examen y actividad evaluable por alumno matriculado,
                  según la última sincronización (<span className="mono">gradereport_user_get_grade_items</span>).
                </p>
              </div>
              <div className="course-breakdown-actions">
                <p className="course-breakdown-warning">
                  Datos de la última sincronización guardada. Si necesitas datos más recientes de
                  Moodle, usa "Sincronizar plataforma" arriba y luego "Actualizar calificaciones" aquí.
                </p>
                <Button
                  type="button"
                  className="course-breakdown-sync-btn"
                  onClick={() => loadGradesReport(selectedCourse.course_id)}
                  disabled={gradesReportLoading}
                >
                  {gradesReportLoading ? 'Actualizando…' : 'Actualizar calificaciones'}
                </Button>
                {Boolean(gradesReportData?.students?.length) && gradesReportData?.available && (
                  <Button type="button" variant="outline" onClick={handleExportGradesReport}>
                    Descargar informe (Excel)
                  </Button>
                )}
              </div>

              {gradesReportLoading ? (
                <p className="empty">Cargando la última sincronización guardada…</p>
              ) : gradesReportError ? (
                <ErrorRetry
                  message={gradesReportError}
                  onRetry={() => loadGradesReport(selectedCourse.course_id)}
                />
              ) : gradesReportData?.available === false ? (
                // "Todavía no sincronizado" es un estado normal (mismo caso que
                // "Lista de alumnos" cuando neverSynced), no un error — solo la
                // falta real de la función de calificaciones en el Moodle de
                // origen se muestra en rojo.
                <p className={gradesReportData?.reason ? 'empty' : 'empty error'}>
                  {gradesReportData?.reason ||
                    'Esta plataforma todavía no tiene habilitada la función de calificaciones.'}
                </p>
              ) : !gradesReportData?.students?.length ? (
                <p className="empty">No hay calificaciones registradas para este curso todavía.</p>
              ) : (
                <div className="cs-report-box table-wrapper insights-table-wrapper">
                  <Table className="course-table">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Alumno</TableHead>
                        <TableHead className="right">Evaluaciones</TableHead>
                        <TableHead className="right">Nota curso (/10)</TableHead>
                        <TableHead>Detalle</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {gradesReportData.students.map((student) => (
                        <TableRow key={student.userId}>
                          <TableCell>{student.fullname || '—'}</TableCell>
                          <TableCell className="right mono">
                            {student.completedItems}/{student.totalItems}
                          </TableCell>
                          <TableCell className="right mono bold">{student.courseScoreOutOf10}</TableCell>
                          <TableCell>
                            {student.items.length ? (
                              <div className="grade-detail-collapsible">
                                <div className="grade-detail-row">
                                  <span className="grade-detail-name">{student.items[0].itemName}</span>
                                  <span className="grade-detail-value mono">
                                    {student.items[0].gradeFormatted} ({student.items[0].scoreOutOf10}/10)
                                  </span>
                                </div>
                                {student.items.length > 1 && (
                                  <>
                                    <button
                                      type="button"
                                      className="grade-detail-toggle"
                                      onClick={() => toggleGradeExpanded(student.userId)}
                                    >
                                      <ChevronDown
                                        size={14}
                                        className={expandedGradeStudents.has(student.userId) ? 'open' : ''}
                                      />
                                      {expandedGradeStudents.has(student.userId)
                                        ? 'Ocultar'
                                        : `Ver ${student.items.length - 1} más`}
                                    </button>
                                    {expandedGradeStudents.has(student.userId) && (
                                      <div className="grade-detail-cell">
                                        {student.items.slice(1).map((item, idx) => (
                                          <div key={idx} className="grade-detail-row">
                                            <span className="grade-detail-name">{item.itemName}</span>
                                            <span className="grade-detail-value mono">
                                              {item.gradeFormatted} ({item.scoreOutOf10}/10)
                                            </span>
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </>
                                )}
                              </div>
                            ) : (
                              '—'
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </>
          )}

          {courseTab === 'detail' && (
            <div className="cs-detail-card">
              <StatRow label="Nombre del curso" value={selectedCourse.course_name || '—'} />
              <StatRow label="Código" value={selectedCourse.shortname || '—'} />
              <StatRow label="Categoría" value={selectedCourse.category_name || '—'} />
              <StatRow
                label="Estado"
                value={<Badge variant={selectedCourse.is_historical ? 'outline' : 'secondary'}>
                  {selectedCourse.is_historical ? 'Histórico' : 'Activo'}
                </Badge>}
              />
              <StatRow
                label="Fecha de inicio"
                value={selectedCourse.start_date ? formatUnixSeconds(selectedCourse.start_date) : '—'}
              />
              <StatRow
                label="Fecha de fin"
                value={selectedCourse.end_date ? formatUnixSeconds(selectedCourse.end_date) : '—'}
              />
              <StatRow label="Alumnos matriculados" value={selectedCourse.enrolled_count ?? '—'} />
            </div>
          )}
        </Card>
      )}

      {level === 'student' && selectedStudent && (
        <Card className="p-4 min-w-0">
          <h3 className="card-title table-title">
            {selectedStudent.firstname} {selectedStudent.lastname}
          </h3>
          <p className="panel-description">Estadísticas del curso {selectedCourse?.course_name}</p>

          <div className="cs-detail-card">
            <StatRow label="Nombre" value={selectedStudent.firstname || '—'} />
            <StatRow label="Apellidos" value={selectedStudent.lastname || '—'} />
            <StatRow
              label="Matrícula activa"
              value={
                selectedStudent.activeEnrollment === null
                  ? 'No disponible'
                  : selectedStudent.activeEnrollment
                    ? 'Sí'
                    : 'No'
              }
            />
            <StatRow label="Usuario" value={selectedStudent.username} />
            <StatRow label="Email" value={selectedStudent.email || '—'} />
            <StatRow label="Primer acceso (sitio)" value={formatUnixSeconds(selectedStudent.firstAccess)} />
            <StatRow
              label="Último acceso (curso)"
              value={formatUnixSeconds(selectedStudent.lastCourseAccess)}
            />
            <StatRow
              label="Registros"
              value={<Badge variant="secondary">No disponible</Badge>}
            />
            <StatRow
              label="Tiempo acumulado"
              value={<Badge variant="secondary">No disponible</Badge>}
            />
            <StatRow
              label="Actividades de aprendizaje"
              value={
                selectedStudent.activitiesTotal === null
                  ? 'No disponible'
                  : `${selectedStudent.activitiesCompleted}/${selectedStudent.activitiesTotal}`
              }
            />
            <StatRow
              label="Evaluaciones"
              value={
                selectedStudent.evaluationsTotal === null
                  ? 'No disponible'
                  : `${selectedStudent.evaluationsCompleted}/${selectedStudent.evaluationsTotal}`
              }
            />
            <StatRow label="Nota final" value={selectedStudent.finalGrade ?? 'No disponible'} />
            <StatRow
              label="Correos"
              value={<Badge variant="secondary">No disponible</Badge>}
            />
            <StatRow
              label="Mensajes Foro"
              value={selectedStudent.forumMessageCount ?? 'No disponible'}
            />
            <StatRow
              label="Mensajes chats"
              value={<Badge variant="secondary">No disponible</Badge>}
            />
          </div>

          {studentGradesLoading ? (
            <div className="grade-detail-cell" style={{ maxHeight: 220 }}>
              {Array.from({ length: 4 }).map((_, idx) => (
                <Skeleton key={idx} className="h-4 w-full" />
              ))}
            </div>
          ) : studentGrades?.items?.length ? (
            <div className="cs-grades-detail">
              <p className="eyebrow">Detalle por evaluación</p>
              <div className="grade-detail-cell" style={{ maxHeight: 220 }}>
                {studentGrades.items.map((item, idx) => (
                  <div key={idx} className="grade-detail-row">
                    <span className="grade-detail-name">{item.itemName}</span>
                    <span className="grade-detail-value mono">{item.gradeFormatted}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </Card>
      )}
    </div>
  );
}
