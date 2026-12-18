// Página "Asistencia Zoom" (Moodle Insights): asistencia a las sesiones de Zoom
// de cada curso. Los datos los registra mod_zoom en cada Moodle (informe de
// participantes de Zoom) y se copian aquí con el plugin
// local_insightsattendance — ver AttendanceSyncService en el backend. Tres
// niveles: plataforma → cursos con sesiones → hoja de asistencia del curso
// (alumnos × sesiones) → detalle de una sesión.
import { useEffect, useMemo, useState } from 'react';
import { RefreshCw, Download } from 'lucide-react';
import {
  getZoomAttendancePlatforms,
  getZoomAttendanceCourses,
  getZoomCourseAttendance,
  getZoomAttendanceSession,
  syncZoomAttendance,
} from '../api';
import { formatPlatformDisplayName } from '@/lib/utils';
import { downloadXlsx } from '@/lib/excel';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table';
import Breadcrumb from './Breadcrumb';
import ConfirmDialog from './ConfirmDialog';

// Qué % de la sesión hay que estar conectado para contar como "asistió".
// 75% por defecto: es el criterio habitual en formación bonificada; se puede
// cambiar en pantalla y todos los totales se recalculan.
const THRESHOLDS = [
  { value: '0', label: 'Cualquier conexión' },
  { value: '50', label: '≥ 50% de la sesión' },
  { value: '75', label: '≥ 75% de la sesión' },
  { value: '80', label: '≥ 80% de la sesión' },
];
// Sesiones de menos de esto (el anfitrión que reabre la sala 1 minuto, una
// prueba) se ocultan por defecto: contarían como sesiones a las que "nadie
// fue" y hundirían el % de asistencia de todo el curso.
const SHORT_SESSION_MINUTES = 15;

// Etiquetas visuales según el estado de sincronización de asistencia de la plataforma
const STATUS_LABELS = {
  ok: { label: 'Conectada', variant: 'secondary' },
  plugin_missing: { label: 'Sin plugin', variant: 'outline' },
  error: { label: 'Error', variant: 'destructive' },
};

// Fecha + hora corta en formato chileno (dd/mm/aa hh:mm)
function formatDateTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  return `${d.toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: '2-digit' })} ${d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })}`;
}

// Solo día/mes, para encabezados de columnas de sesión (ahorra espacio)
function formatShortDate(value) {
  const d = new Date(value);
  return d.toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit' });
}

// Solo hora:minuto
function formatTime(value) {
  return new Date(value).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
}

// Segundos conectado → texto legible ("45 min" o "1 h 20 min")
function formatMinutes(seconds) {
  const m = Math.round((seconds || 0) / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

// Si threshold es 0 basta con haberse conectado algo; si no, hay que llegar al % exigido
function isPresent(pct, threshold) {
  if (pct === undefined || pct === null) return false;
  return threshold === 0 ? pct > 0 : pct >= threshold;
}

// Clase CSS de la celda de asistencia: ausente / presente / parcial (conectado pero bajo el umbral)
function cellClass(pct, threshold) {
  if (pct === undefined || pct === null) return 'att-cell att-cell-absent';
  return isPresent(pct, threshold) ? 'att-cell att-cell-present' : 'att-cell att-cell-partial';
}

// Etiqueta de rol para participantes que no son alumnos (docentes, invitados, etc.)
function roleLabel(roles) {
  if (!roles?.length) return 'Sin matrícula';
  if (roles.some((r) => /teacher/i.test(r))) return 'Docente';
  return roles.join(', ');
}

// Página principal: lista plataformas → cursos → hoja de asistencia → detalle de sesión
export default function ZoomAttendancePage({ userRole }) {
  const isAdmin = userRole === 'admin';
  const [platforms, setPlatforms] = useState([]);
  const [platformId, setPlatformId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [threshold, setThreshold] = useState('75');
  const [hideShort, setHideShort] = useState(true);
  const [course, setCourse] = useState(null); // { courseId, courseName }
  const [sessionId, setSessionId] = useState(null);
  const [msg, setMsg] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [confirmFull, setConfirmFull] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  // Muestra un mensaje flotante que se autodestruye a los 5s
  function flash(text, type = 'success') {
    setMsg({ text, type });
    setTimeout(() => setMsg(null), 5000);
  }

  // Carga plataformas; las ordena dejando primero las que tienen sesiones registradas
  function loadPlatforms(keepSelection = true) {
    return getZoomAttendancePlatforms()
      .then((data) => {
        const sorted = [...data].sort(
          (a, b) =>
            (b.sessionsCount > 0) - (a.sessionsCount > 0) ||
            formatPlatformDisplayName(a.name).localeCompare(formatPlatformDisplayName(b.name)),
        );
        setPlatforms(sorted);
        // Si no hay selección previa, elige la primera plataforma con sesiones
        if (!keepSelection || !platformId) {
          const first = sorted.find((p) => p.sessionsCount > 0) || sorted[0];
          if (first) setPlatformId(first.id);
        }
      })
      .catch((err) => flash(err.message, 'error'));
  }

  // Carga inicial de plataformas al montar
  useEffect(() => {
    loadPlatforms(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const platform = platforms.find((p) => p.id === platformId);

  // Cambiar de plataforma resetea la navegación a curso/sesión
  function selectPlatform(id) {
    setPlatformId(id);
    setCourse(null);
    setSessionId(null);
  }

  // Lanza la sincronización contra Moodle (full = resincronizar todo desde cero)
  async function runSync(full) {
    if (!platformId) return;
    setSyncing(true);
    try {
      const r = await syncZoomAttendance(platformId, full);
      if (r.status === 'ok') {
        flash(`Asistencia sincronizada: ${r.sessionsAdded} sesiones nuevas, ${r.participantsAdded} registros de conexión.`);
      } else if (r.status === 'plugin_missing') {
        flash('Esta plataforma no tiene el plugin de asistencia (o su función no está en el servicio web del token).', 'error');
      } else {
        flash(`Error al sincronizar: ${r.error}`, 'error');
      }
      await loadPlatforms();
      setReloadKey((k) => k + 1);
    } catch (err) {
      flash(err.message, 'error');
    } finally {
      setSyncing(false);
    }
  }

  // Construye las migas de pan según el nivel de navegación actual
  const breadcrumb = [{ label: 'Cursos', onClick: course ? () => { setCourse(null); setSessionId(null); } : undefined }];
  if (course) {
    breadcrumb.push({ label: course.courseName, onClick: sessionId ? () => setSessionId(null) : undefined });
  }
  if (sessionId) breadcrumb.push({ label: 'Sesión' });

  const filters = { from, to };
  // El select guarda el umbral como string; se necesita numérico para comparar %
  const thresholdNum = Number(threshold);

  return (
    <div className="section-stack">
      <div className="config-header">
        <div>
          <p className="eyebrow">Moodle Insights</p>
          <h2 className="card-title section-title">Asistencia Zoom</h2>
          <p className="panel-description">
            Asistencia a las sesiones de Zoom, tal como la registra cada Moodle con el informe de
            participantes de Zoom. Se actualiza cada noche con la sincronización (solo plataformas con
            el plugin de asistencia instalado).
          </p>
        </div>
      </div>

      {msg && (
        <div style={{ position: 'fixed', bottom: '1.25rem', right: '1.25rem', zIndex: 50, maxWidth: 440 }}>
          <Alert variant={msg.type === 'error' ? 'destructive' : 'success'}>
            <AlertDescription>{msg.text}</AlertDescription>
          </Alert>
        </div>
      )}

      <Card className="p-4 min-w-0">
        <div className="att-filters">
          <div className="att-filter att-filter-platform">
            <span className="cs-metric-label">Plataforma</span>
            <Select value={platformId} onValueChange={selectPlatform}>
              <SelectTrigger>
                <SelectValue placeholder="Elige una plataforma" />
              </SelectTrigger>
              <SelectContent>
                {platforms.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {formatPlatformDisplayName(p.name)}
                    {p.sessionsCount > 0 ? ` (${p.sessionsCount} sesiones)` : p.attendanceStatus === 'plugin_missing' ? ' — sin plugin' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="att-filter">
            <span className="cs-metric-label">Desde</span>
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="att-filter">
            <span className="cs-metric-label">Hasta</span>
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="att-filter">
            <span className="cs-metric-label">Cuenta como asistencia</span>
            <Select value={threshold} onValueChange={setThreshold}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {THRESHOLDS.map((t) => (
                  <SelectItem key={t.value} value={t.value}>
                    {t.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <label className="awakelab-filter-toggle att-short-toggle">
          <input type="checkbox" checked={hideShort} onChange={(e) => setHideShort(e.target.checked)} />
          Ocultar sesiones de menos de {SHORT_SESSION_MINUTES} minutos
        </label>

        {platform && (
          <div className="att-status">
            <Badge variant={STATUS_LABELS[platform.attendanceStatus]?.variant || 'outline'}>
              {STATUS_LABELS[platform.attendanceStatus]?.label || 'Nunca sincronizada'}
            </Badge>
            <span className="att-muted">
              Última sincronización: {formatDateTime(platform.attendanceSyncedAt)}
              {platform.lastSessionAt ? ` · Última sesión: ${formatDateTime(platform.lastSessionAt)}` : ''}
            </span>
            {isAdmin && (
              <span className="att-status-actions">
                <Button type="button" variant="outline" size="sm" disabled={syncing} onClick={() => runSync(false)}>
                  <RefreshCw size={14} className={syncing ? 'animate-spin' : ''} />
                  {syncing ? 'Sincronizando…' : 'Sincronizar ahora'}
                </Button>
                <Button type="button" variant="outline" size="sm" disabled={syncing} onClick={() => setConfirmFull(true)}>
                  Resincronizar todo
                </Button>
              </span>
            )}
          </div>
        )}
        {platform?.attendanceStatus === 'plugin_missing' && (
          <Alert className="mt-3">
            <AlertDescription>
              Esta plataforma no tiene el plugin <span className="mono">local_insightsattendance</span>, o su
              función no está en el servicio web que usa el token de Insights. Sin él no hay forma de leer la
              asistencia de Zoom que guarda Moodle.
            </AlertDescription>
          </Alert>
        )}
        {platform?.attendanceStatus === 'error' && (
          <Alert variant="destructive" className="mt-3">
            <AlertDescription>Último error: {platform.attendanceError}</AlertDescription>
          </Alert>
        )}
      </Card>

      {platformId && <Breadcrumb items={breadcrumb} />}

      {platformId && !course && (
        <CoursesList
          key={`${platformId}-${from}-${to}-${reloadKey}`}
          platformId={platformId}
          filters={filters}
          onOpen={(c) => setCourse(c)}
          flash={flash}
        />
      )}
      {platformId && course && !sessionId && (
        <CourseSheet
          key={`${course.courseId}-${from}-${to}-${reloadKey}`}
          platformId={platformId}
          course={course}
          filters={filters}
          threshold={thresholdNum}
          hideShort={hideShort}
          onOpenSession={setSessionId}
          flash={flash}
        />
      )}
      {sessionId && <SessionDetail key={sessionId} sessionId={sessionId} threshold={thresholdNum} flash={flash} />}

      <ConfirmDialog
        open={confirmFull}
        title="Resincronizar toda la asistencia"
        message="Se borra la asistencia guardada de esta plataforma y se vuelve a traer entera desde Moodle. Solo hace falta si en Moodle se volvió a generar el informe de alguna sesión pasada."
        confirmLabel="Resincronizar"
        onConfirm={() => {
          setConfirmFull(false);
          runSync(true);
        }}
        onCancel={() => setConfirmFull(false)}
      />
    </div>
  );
}

// Listado de cursos con sesiones de Zoom de la plataforma seleccionada
function CoursesList({ platformId, filters, onOpen, flash }) {
  const [courses, setCourses] = useState(null);
  const [search, setSearch] = useState('');

  useEffect(() => {
    getZoomAttendanceCourses(platformId, filters)
      .then(setCourses)
      .catch((err) => {
        flash(err.message, 'error');
        setCourses([]);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Filtro de búsqueda local sobre nombre, código corto y categoría
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (courses || []).filter(
      (c) => !term || `${c.courseName} ${c.shortname} ${c.categoryName}`.toLowerCase().includes(term),
    );
  }, [courses, search]);

  if (!courses) return <p className="empty">Cargando cursos…</p>;
  if (!courses.length) return <p className="empty">No hay sesiones de Zoom registradas en esta plataforma (con estas fechas).</p>;

  return (
    <Card className="p-4 min-w-0">
      <Input
        type="text"
        placeholder="Buscar curso"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className="mb-3 max-w-sm"
      />
      <div className="table-wrapper insights-table-wrapper">
        <Table className="course-table">
          <TableHeader>
            <TableRow>
              <TableHead>Curso</TableHead>
              <TableHead>Categoría</TableHead>
              <TableHead className="right">Sesiones</TableHead>
              <TableHead>Primera sesión</TableHead>
              <TableHead>Última sesión</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((c) => (
              <TableRow key={c.courseId} className="att-clickable" onClick={() => onOpen(c)}>
                <TableCell>
                  <div className="course-name-text">{c.courseName}</div>
                  {c.shortname && <div className="att-muted">{c.shortname}</div>}
                </TableCell>
                <TableCell>{c.categoryName || '—'}</TableCell>
                <TableCell className="right">{c.sessionsCount}</TableCell>
                <TableCell>{formatDateTime(c.firstSessionAt)}</TableCell>
                <TableCell>{formatDateTime(c.lastSessionAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </Card>
  );
}

// Hoja de asistencia de un curso: alumnos × sesiones, con totales y export a Excel
function CourseSheet({ platformId, course, filters, threshold, hideShort, onOpenSession, flash }) {
  const [data, setData] = useState(null);
  const [showOthers, setShowOthers] = useState(false);

  useEffect(() => {
    getZoomCourseAttendance(platformId, course.courseId, filters)
      .then(setData)
      .catch((err) => flash(err.message, 'error'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Recalcula agregados cada vez que cambian el umbral o el filtro de sesiones cortas
  const view = useMemo(() => {
    if (!data) return null;
    // Oculta sesiones cortas (ver SHORT_SESSION_MINUTES) si el usuario lo pidió
    const sessions = data.sessions.filter((s) => !hideShort || s.durationMinutes >= SHORT_SESSION_MINUTES);
    const hiddenCount = data.sessions.length - sessions.length;
    // Calcula asistidas/tasa/segundos conectado de una persona sobre las sesiones visibles
    const summarize = (row) => {
      const attended = sessions.filter((s) => isPresent(row.perSession[s.id], threshold)).length;
      const seconds = sessions.reduce(
        (sum, s) => sum + ((row.perSession[s.id] || 0) / 100) * s.durationMinutes * 60,
        0,
      );
      return { ...row, attended, rate: sessions.length ? attended / sessions.length : 0, visibleSeconds: seconds };
    };
    const students = data.students.map(summarize);
    // "Otros" (docentes, invitados) solo se muestran si realmente se conectaron a alguna sesión visible
    const others = data.others.map(summarize).filter((o) => o.attended > 0 || sessions.some((s) => o.perSession[s.id]));
    const avgRate = students.length ? students.reduce((sum, s) => sum + s.rate, 0) / students.length : 0;
    // Cuántos alumnos estuvieron presentes en cada sesión (para la fila de totales)
    const presentPerSession = sessions.map(
      (s) => students.filter((st) => isPresent(st.perSession[s.id], threshold)).length,
    );
    const avgPresent = sessions.length ? presentPerSession.reduce((a, b) => a + b, 0) / sessions.length : 0;
    return { sessions, hiddenCount, students, others, avgRate, presentPerSession, avgPresent };
  }, [data, threshold, hideShort]);

  if (!data || !view) return <p className="empty">Cargando hoja de asistencia…</p>;

  // Exporta la hoja de asistencia visible (alumnos + otros) a un .xlsx
  function exportXlsx() {
    const columns = [
      { header: 'Alumno', key: 'alumno', width: 30 },
      { header: 'Email', key: 'email', width: 30 },
      ...view.sessions.map((s, i) => ({
        header: `${formatShortDate(s.startTime)} ${formatTime(s.startTime)}`,
        key: `s${i}`,
        width: 12,
      })),
      { header: 'Sesiones asistidas', key: 'asistidas', width: 12 },
      { header: '% asistencia', key: 'pct', width: 12 },
      { header: 'Tiempo conectado (min)', key: 'minutos', width: 14 },
    ];
    // Fila base de una persona + una columna por sesión con su % de conexión
    const toRow = (r) => {
      const row = { alumno: r.name, email: r.email, asistidas: `${r.attended}/${view.sessions.length}`, pct: Math.round(r.rate * 100), minutos: Math.round(r.visibleSeconds / 60) };
      view.sessions.forEach((s, i) => {
        row[`s${i}`] = r.perSession[s.id] ?? 0;
      });
      return row;
    };
    downloadXlsx({
      filename: `asistencia-${(data.shortname || data.courseName).replace(/[^\w-]+/g, '_').slice(0, 60)}.xlsx`,
      sheetName: 'Asistencia',
      columns,
      rows: [...view.students.map(toRow), ...view.others.map((o) => ({ ...toRow(o), alumno: `${o.name} (${roleLabel(o.roles)})` }))],
    });
  }

  return (
    <div className="section-stack">
      <Card className="p-4 min-w-0">
        <div className="cs-row-head">
          <div>
            <strong>{data.courseName}</strong>
            {data.shortname && <span className="cs-row-subtitle">{data.shortname}</span>}
          </div>
          <Button type="button" variant="outline" size="sm" onClick={exportXlsx} disabled={!view.sessions.length}>
            <Download size={14} />
            Descargar Excel
          </Button>
        </div>
        <div className="cs-row-metrics">
          <Metric label="Sesiones" value={view.sessions.length} hint={view.hiddenCount ? `${view.hiddenCount} cortas ocultas` : null} />
          <Metric label="Alumnos matriculados" value={data.studentsTotal} />
          <Metric label="Asistencia media" value={`${Math.round(view.avgRate * 100)}%`} />
          <Metric label="Alumnos por sesión (media)" value={view.avgPresent.toFixed(1)} />
        </div>
        {!data.hasRoleData && (
          <p className="att-muted mt-3">
            Esta plataforma aún no tiene sincronizados los roles de matrícula: se cuentan como alumnos todos los
            matriculados.
          </p>
        )}
      </Card>

      {!view.sessions.length ? (
        <p className="empty">No hay sesiones con estos filtros.</p>
      ) : (
        <Card className="p-4 min-w-0">
          <p className="att-muted mb-2">
            Cada celda es el % de la sesión que el alumno estuvo conectado. Pulsa la fecha de una sesión para ver
            quién entró, a qué hora y cuánto tiempo.
          </p>
          <div className="table-wrapper insights-table-wrapper att-sheet-wrapper">
            <table className="course-table att-sheet">
              <thead>
                <tr>
                  <th className="att-sticky">Alumno</th>
                  {view.sessions.map((s) => (
                    <th key={s.id} className="att-session-head" title={`${s.activityName}\n${s.durationMinutes} min`}>
                      <button type="button" className="cs-breadcrumb-link" onClick={() => onOpenSession(s.id)}>
                        {formatShortDate(s.startTime)}
                        <span className="att-session-time">{formatTime(s.startTime)}</span>
                      </button>
                    </th>
                  ))}
                  <th className="right">Asistidas</th>
                  <th className="right">%</th>
                  <th className="right">Tiempo</th>
                </tr>
              </thead>
              <tbody>
                {view.students.map((st) => (
                  <SheetRow key={st.key} row={st} sessions={view.sessions} threshold={threshold} />
                ))}
                <tr className="att-total-row">
                  <td className="att-sticky">Presentes</td>
                  {view.presentPerSession.map((n, i) => (
                    <td key={view.sessions[i].id} className="att-cell">
                      {n}/{data.studentsTotal}
                    </td>
                  ))}
                  <td colSpan={3} />
                </tr>
              </tbody>
            </table>
          </div>

          {view.others.length > 0 && (
            <div className="mt-3">
              <Button type="button" variant="outline" size="sm" onClick={() => setShowOthers((v) => !v)}>
                {showOthers ? 'Ocultar' : 'Ver'} otros participantes ({view.others.length}): docentes, invitados y
                conexiones que Zoom no asoció a un alumno
              </Button>
              {showOthers && (
                <div className="table-wrapper insights-table-wrapper att-sheet-wrapper mt-2">
                  <table className="course-table att-sheet">
                    <tbody>
                      {view.others.map((o) => (
                        <SheetRow key={o.key} row={o} sessions={view.sessions} threshold={threshold} subtitle={roleLabel(o.roles)} />
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

// Fila de la hoja de asistencia: una persona, una celda por sesión
function SheetRow({ row, sessions, threshold, subtitle }) {
  return (
    <tr>
      <td className="att-sticky">
        <div className="att-name">{row.name}</div>
        <div className="att-muted">{subtitle || row.email}</div>
      </td>
      {sessions.map((s) => {
        const pct = row.perSession[s.id];
        return (
          <td key={s.id} className={cellClass(pct, threshold)} title={pct !== undefined ? `${pct}% de ${s.durationMinutes} min` : 'No se conectó'}>
            {pct !== undefined ? `${Math.round(pct)}%` : '—'}
          </td>
        );
      })}
      <td className="right">
        {row.attended}/{sessions.length}
      </td>
      <td className="right">{Math.round(row.rate * 100)}%</td>
      <td className="right">{formatMinutes(row.visibleSeconds)}</td>
    </tr>
  );
}

// Detalle de una sesión concreta: quién entró, cuándo y cuánto tiempo estuvo conectado
function SessionDetail({ sessionId, threshold, flash }) {
  const [data, setData] = useState(null);

  useEffect(() => {
    getZoomAttendanceSession(sessionId)
      .then(setData)
      .catch((err) => flash(err.message, 'error'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!data) return <p className="empty">Cargando sesión…</p>;

  const students = data.people.filter((p) => p.isStudent);
  const present = students.filter((p) => isPresent(p.pct, threshold)).length;

  // Exporta el detalle de la sesión (conectados + ausentes) a un .xlsx
  function exportXlsx() {
    downloadXlsx({
      filename: `sesion-${new Date(data.startTime).toISOString().slice(0, 10)}-${data.courseId}.xlsx`,
      sheetName: 'Sesión',
      columns: [
        { header: 'Nombre', key: 'nombre', width: 30 },
        { header: 'Nombre en Zoom', key: 'zoom', width: 26 },
        { header: 'Email', key: 'email', width: 30 },
        { header: 'Tipo', key: 'tipo', width: 14 },
        { header: 'Primera entrada', key: 'entrada', width: 16 },
        { header: 'Última salida', key: 'salida', width: 16 },
        { header: 'Minutos conectado', key: 'min', width: 12 },
        { header: '% de la sesión', key: 'pct', width: 12 },
        { header: 'Conexiones', key: 'tramos', width: 11 },
      ],
      rows: [
        ...data.people.map((p) => ({
          nombre: p.name,
          zoom: p.zoomName,
          email: p.email,
          tipo: p.isStudent ? 'Alumno' : roleLabel(p.roles),
          entrada: formatDateTime(p.firstJoin),
          salida: formatDateTime(p.lastLeave),
          min: Math.round(p.seconds / 60),
          pct: p.pct,
          tramos: p.segments.length,
        })),
        ...data.absent.map((a) => ({ nombre: a.name, email: a.email, tipo: 'Alumno (no asistió)', min: 0, pct: 0, tramos: 0 })),
      ],
    });
  }

  return (
    <div className="section-stack">
      <Card className="p-4 min-w-0">
        <div className="cs-row-head">
          <div>
            <strong>{data.activityName || data.topic}</strong>
            <span className="cs-row-subtitle">{data.courseName}</span>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={exportXlsx}>
            <Download size={14} />
            Descargar Excel
          </Button>
        </div>
        <div className="cs-row-metrics">
          <Metric label="Inicio" value={formatDateTime(data.startTime)} />
          <Metric label="Fin" value={formatDateTime(data.endTime)} />
          <Metric label="Duración" value={formatMinutes(data.durationMinutes * 60)} />
          <Metric label="Alumnos que asistieron" value={`${present} de ${students.length + data.absent.length}`} />
          <Metric label="Personas conectadas" value={data.participantsCount} />
        </div>
      </Card>

      <Card className="p-4 min-w-0">
        <div className="table-wrapper insights-table-wrapper">
          <Table className="course-table">
            <TableHeader>
              <TableRow>
                <TableHead>Persona</TableHead>
                <TableHead>Tipo</TableHead>
                <TableHead>Primera entrada</TableHead>
                <TableHead>Última salida</TableHead>
                <TableHead className="right">Conectado</TableHead>
                <TableHead className="right">% sesión</TableHead>
                <TableHead className="right">Conexiones</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.people.map((p, i) => (
                <TableRow key={`${p.userId || p.zoomName}-${i}`}>
                  <TableCell>
                    <div className="att-name">{p.name}</div>
                    <div className="att-muted">
                      {p.email}
                      {p.zoomName && p.zoomName !== p.name ? ` · en Zoom: ${p.zoomName}` : ''}
                    </div>
                  </TableCell>
                  <TableCell>{p.isStudent ? 'Alumno' : roleLabel(p.roles)}</TableCell>
                  <TableCell>{formatTime(p.firstJoin)}</TableCell>
                  <TableCell>{formatTime(p.lastLeave)}</TableCell>
                  <TableCell className="right">{formatMinutes(p.seconds)}</TableCell>
                  <TableCell className={`right ${p.isStudent ? cellClass(p.pct, threshold) : ''}`}>{p.pct}%</TableCell>
                  <TableCell
                    className="right"
                    title={p.segments.map((s) => `${formatTime(s.joinTime)}–${formatTime(s.leaveTime)}`).join('\n')}
                  >
                    {p.segments.length}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        {data.absent.length > 0 && (
          <div className="mt-4">
            <span className="cs-metric-label">Alumnos matriculados que no se conectaron ({data.absent.length})</span>
            <ul className="att-absent-list">
              {data.absent.map((a) => (
                <li key={a.userId}>
                  {a.name} <span className="att-muted">{a.email}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>
    </div>
  );
}

// Tarjeta simple de etiqueta + valor (y opcionalmente un detalle secundario)
function Metric({ label, value, hint }) {
  return (
    <div className="cs-metric">
      <span className="cs-metric-label">{label}</span>
      <span className="cs-metric-value">{value}</span>
      {hint && <span className="att-muted">{hint}</span>}
    </div>
  );
}
