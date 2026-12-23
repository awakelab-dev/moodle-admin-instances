import { useEffect, useMemo, useRef, useState } from 'react';
import { getPlatforms, getScormUsage } from '../api';
import { downloadXlsx } from '@/lib/excel';
import { formatPlatformDisplayName } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

// Texto de la última sincronización de la plataforma.
function formatSyncedAt(value) {
  if (!value) return 'Esta plataforma todavía no se ha sincronizado desde Cursos y Alumnos.';
  return `Según la última sincronización de Cursos y Alumnos: ${new Date(value).toLocaleString('es-ES', {
    dateStyle: 'medium',
    timeStyle: 'short',
  })}`;
}

// Excel guarda las fechas sin zona horaria: se pasa la hora local tal cual
// (como si fuera UTC) para que la celda muestre la misma hora que la tabla.
function toExcelDate(value) {
  if (!value) return null;
  const d = new Date(value * 1000);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000);
}

// "Sí"/"No" para la matrícula activa; sin matrícula = dado de baja del curso.
// Celda de fecha compacta: día en una línea y hora debajo, en gris.
function DateCell({ value }) {
  if (!value) return <span className="text-muted-foreground">—</span>;
  const d = new Date(value * 1000);
  return (
    <div className="whitespace-nowrap tabular-nums">
      {d.toLocaleDateString("es-ES", { day: "2-digit", month: "short", year: "numeric" })}
      <div className="text-xs text-muted-foreground">{d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })}</div>
    </div>
  );
}

// Fecha corta dd/mm/aaaa para las fechas de inicio y fin del curso.
function formatShortDate(value) {
  if (!value) return '—';
  return new Date(value * 1000).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

// Cabecera corta en pantalla para los campos del curso (el nombre completo va en el title).
function shortFieldLabel(name) {
  return name.replace(' (estable)', '').replace(/^Num /, 'Nº ');
}

// Permite partir la línea después de cada "_" (códigos tipo ADGG021PO_FUNDAMENTOS) sin cortar palabras.
function breakAfterUnderscores(text) {
  return text ? String(text).replace(/_/g, "_\u200B") : text;
}

function formatActive(value) {
  if (value === true) return 'Sí';
  if (value === false) return 'No';
  return 'Sin matrícula (baja)';
}

// Límites del filtro de fechas (inputs "yyyy-mm-dd", hora local) en segundos unix.
function dayStart(value) {
  return value ? Math.floor(new Date(`${value}T00:00:00`).getTime() / 1000) : undefined;
}
function dayEnd(value) {
  return value ? Math.floor(new Date(`${value}T23:59:59`).getTime() / 1000) : undefined;
}

// "yyyy-mm-dd" de una fecha local (valor de los inputs de fecha).
function toInputDate(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// Rango por defecto: el mes anterior completo (el que se factura).
function previousMonthRange() {
  const now = new Date();
  return {
    from: toInputDate(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
    to: toInputDate(new Date(now.getFullYear(), now.getMonth(), 0)),
  };
}

const DEFAULT_RANGE = previousMonthRange();

// Plataformas grandes (Ibecon, ~15.000 filas) bloqueaban el navegador
// pintando todo de golpe; el Excel sigue llevando todas.
const PAGE_SIZE = 100;

const TABS = { consumo: 'consumo', excluidos: 'excluidos' };

// Informe de primer acceso al SCORM por plataforma (mismo dato que la
// herramienta de Antonio). Separa el consumo (solo alumnos, lo que se
// factura) de la trazabilidad (staff y cuentas técnicas excluidas, con su
// motivo). El backend lo lee de Aurora si la plataforma lo tiene
// configurado; si no, usa una aproximación con los datos sincronizados.
export default function ScormUsagePage({ awakelabOnly = false }) {
  const [allPlatforms, setAllPlatforms] = useState([]);
  const [platformId, setPlatformId] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [page, setPage] = useState(0);
  const [tab, setTab] = useState(TABS.consumo);
  const [fromDate, setFromDate] = useState(DEFAULT_RANGE.from);
  const [toDate, setToDate] = useState(DEFAULT_RANGE.to);

  useEffect(() => {
    getPlatforms()
      .then((list) => setAllPlatforms(list || []))
      .catch(() => setAllPlatforms([]));
  }, []);

  const platforms = useMemo(
    () => (awakelabOnly ? allPlatforms.filter((p) => p.provider === 'Awakelab') : allPlatforms),
    [allPlatforms, awakelabOnly],
  );

  // Por defecto, la primera plataforma que ya tenga datos sincronizados.
  useEffect(() => {
    if (!platforms.length || platforms.some((p) => p.id === platformId)) return;
    const withData = platforms.find((p) => p.coursesLastSyncedAt);
    setPlatformId((withData || platforms[0]).id);
  }, [platforms, platformId]);

  useEffect(() => {
    if (!platformId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setData(null);
    setPage(0);
    // El rango se filtra en el servidor (en Aurora es obligatorio acotar por fecha).
    getScormUsage(platformId, { from: dayStart(fromDate), to: dayEnd(toDate) })
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'No se pudo cargar el informe de acceso de esta plataforma.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [platformId, fromDate, toDate]);

  const inRange = data?.records || [];
  const isAurora = data?.source === 'aurora';
  const customFieldNames = data?.customFieldNames || [];

  const students = useMemo(() => inRange.filter((r) => !r.excluded), [inRange]);
  const excluded = useMemo(() => inRange.filter((r) => r.excluded), [inRange]);

  // Resumen de excluidos por motivo, de mayor a menor.
  const excludedByReason = useMemo(() => {
    const counts = new Map();
    excluded.forEach((r) => counts.set(r.exclusionReason, (counts.get(r.exclusionReason) || 0) + 1));
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [excluded]);

  const uniqueStudents = useMemo(() => new Set(students.map((r) => r.userId)).size, [students]);

  const records = tab === TABS.consumo ? students : excluded;
  const pageCount = Math.max(1, Math.ceil(records.length / PAGE_SIZE));
  const pageRecords = records.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  // Vuelve a la primera página al cambiar de pestaña o de fechas.
  useEffect(() => setPage(0), [tab, fromDate, toDate]);

  // Al cambiar de página, pestaña o plataforma, la tabla vuelve arriba del todo (y a la izquierda)
  // y, si quedó por encima de la pantalla, se desplaza la página hasta su inicio.
  const tableScrollRef = useRef(null);
  useEffect(() => {
    const el = tableScrollRef.current;
    if (!el) return;
    el.scrollTo({ top: 0, left: 0 });
    if (el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start' });
  }, [page, tab, platformId]);

  // Enlaces a Moodle del curso y del usuario (las columnas "con enlace" del informe de Moodle).
  const moodleBase = (data?.platformUrl || '').replace(/\/+$/, '');
  const courseUrl = (r) => (moodleBase ? `${moodleBase}/course/view.php?id=${r.courseId}` : '');
  const userUrl = (r) => (moodleBase ? `${moodleBase}/user/view.php?id=${r.userId}&course=${r.courseId}` : '');
  const link = (text, url) => (url && text ? { text, hyperlink: url } : text || '');

  // Columnas del informe (pantalla y Excel, mismo orden): los campos del informe "Acceso SCORM por
  // usuario" de Moodle, en el orden que pidió Antonio, y después los campos personalizados del curso
  // (Num expediente, Num acción, Num grupo, Horas, Convocatoria, Editorial, Ámbito, Año...).
  const baseColumns = [
    { header: 'ID único del curso', key: 'courseId', width: 10 },
    { header: 'Nombre completo del curso con enlace', key: 'courseName', width: 40, wrap: true },
    { header: 'URL del curso', key: 'courseUrl', width: 48 },
    { header: 'Fecha de inicio del curso', key: 'courseStart', width: 18, numFmt: 'dd/mm/yyyy hh:mm' },
    { header: 'Fecha de finalización del curso', key: 'courseEnd', width: 18, numFmt: 'dd/mm/yyyy hh:mm' },
    { header: 'Nombre de usuario', key: 'username', width: 16 },
    { header: 'Nombre completo con enlace', key: 'fullname', width: 28, wrap: true },
    { header: 'Dirección de correo', key: 'email', width: 30 },
    { header: 'Primer acceso a Scorm', key: 'firstAccess', width: 18, numFmt: 'dd/mm/yyyy hh:mm' },
    { header: 'Matrícula activa', key: 'active', width: 12 },
    ...customFieldNames.map((name, i) => ({ header: name, key: `cf${i}`, width: 16 })),
  ];
  const toRow = (r) => ({
    courseId: r.courseId,
    courseName: link(r.courseName, courseUrl(r)),
    courseUrl: courseUrl(r),
    courseStart: toExcelDate(r.courseStartDate),
    courseEnd: toExcelDate(r.courseEndDate),
    username: r.username,
    fullname: link(r.fullname, userUrl(r)),
    email: r.email,
    firstAccess: toExcelDate(r.firstAccess),
    active: formatActive(r.activeEnrollment),
    reason: r.exclusionReason,
    ...Object.fromEntries(customFieldNames.map((name, i) => [`cf${i}`, r.customFields?.[name] ?? ''])),
  });

  // Excel con dos hojas: el consumo facturable y la trazabilidad.
  const handleExport = () => {
    if (!inRange.length) return;
    const range = `-${fromDate || 'inicio'}_${toDate || 'hoy'}`;
    downloadXlsx({
      filename: `acceso-scorm-${formatPlatformDisplayName(data.platformName)}${range}.xlsx`,
      sheets: [
        { sheetName: 'Consumo (alumnos)', columns: baseColumns, rows: students.map(toRow) },
        {
          sheetName: 'Excluidos (trazabilidad)',
          columns: [{ header: 'Motivo de exclusión', key: 'reason', width: 30 }, ...baseColumns],
          rows: excluded.map(toRow),
        },
      ],
    });
  };

  const platformOptions = useMemo(
    () => platforms.map((p) => ({ value: p.id, label: formatPlatformDisplayName(p.name) })),
    [platforms],
  );

  const isExcludedTab = tab === TABS.excluidos;
  const colSpan = (isExcludedTab ? 10 : 9) + customFieldNames.length;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Card className="p-4 flex flex-col gap-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1">
            <span className="text-sm text-muted-foreground">Plataforma</span>
            <Select value={platformId} onValueChange={setPlatformId}>
              <SelectTrigger className="w-72 max-w-full">
                <SelectValue placeholder="Elige una plataforma" />
              </SelectTrigger>
              <SelectContent>
                {platformOptions.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <label className="flex flex-col gap-1">
            <span className="text-sm text-muted-foreground">Primer acceso desde</span>
            <Input id="scorm-from" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="w-28" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-sm text-muted-foreground">hasta</span>
            <Input id="scorm-to" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="w-28" />
          </label>
          {(fromDate !== DEFAULT_RANGE.from || toDate !== DEFAULT_RANGE.to) && (
            <Button
              variant="ghost"
              onClick={() => {
                setFromDate(DEFAULT_RANGE.from);
                setToDate(DEFAULT_RANGE.to);
              }}
            >
              Mes anterior
            </Button>
          )}

          <Button variant="outline" onClick={handleExport} disabled={!inRange.length}>
            Descargar Excel
          </Button>
        </div>

        {data && isAurora && (
          <p className="text-sm rounded-md border border-primary/40 bg-primary/10 px-3 py-2">
            Primer acceso real al SCORM, leído en directo de la base de datos del Moodle. Incluye
            alumnos dados de baja después de entrar.
            {data.truncated && ' Hay demasiadas filas: acota el rango de fechas para verlas todas.'}
          </p>
        )}
        {data && !isAurora && (
          <p className="text-sm rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2">
            Aproximación: es el primer acceso a la plataforma, no al SCORM, y solo de alumnos que
            siguen matriculados, así que no coincidirá con el informe de Moodle.{' '}
            {data.auroraError
              ? `No se pudo leer la base de datos del Moodle (${data.auroraError}).`
              : data.auroraConfigured
                ? 'La lectura directa del Moodle solo funciona en producción.'
                : 'Para el dato exacto, rellena "Base de datos Aurora" de esta plataforma en Configuración → Plataformas.'}{' '}
            {formatSyncedAt(data.lastSyncedAt)}
          </p>
        )}

        <p className="text-sm text-muted-foreground">
          El consumo cuenta solo alumnos. Tutores, docentes, administradores, gestores,
          seguimiento y cuentas técnicas no se facturan, pero quedan listados en "Excluidos" con
          el motivo, para poder revisarlos.
        </p>

        {error && <p className="text-sm text-destructive">{error}</p>}
      </Card>

      {data && (
        <div className="flex flex-wrap gap-3 text-sm">
          <Card className="px-4 py-3 flex flex-col">
            <span className="text-muted-foreground">Consumo (filas alumno-curso)</span>
            <span className="text-2xl font-semibold tabular-nums">{students.length.toLocaleString('es-ES')}</span>
          </Card>
          <Card className="px-4 py-3 flex flex-col">
            <span className="text-muted-foreground">Alumnos distintos</span>
            <span className="text-2xl font-semibold tabular-nums">{uniqueStudents.toLocaleString('es-ES')}</span>
          </Card>
          <Card className="px-4 py-3 flex flex-col">
            <span className="text-muted-foreground">Excluidos</span>
            <span className="text-2xl font-semibold tabular-nums">{excluded.length.toLocaleString('es-ES')}</span>
            {excludedByReason.length > 0 && (
              <span className="text-xs text-muted-foreground">
                {excludedByReason.map(([reason, n]) => `${reason}: ${n}`).join(' · ')}
              </span>
            )}
          </Card>
        </div>
      )}

      <div className="flex gap-2" role="tablist">
        <Button
          role="tab"
          aria-selected={!isExcludedTab}
          variant={isExcludedTab ? 'outline' : 'default'}
          onClick={() => setTab(TABS.consumo)}
        >
          Consumo (alumnos) · {students.length.toLocaleString('es-ES')}
        </Button>
        <Button
          role="tab"
          aria-selected={isExcludedTab}
          variant={isExcludedTab ? 'default' : 'outline'}
          onClick={() => setTab(TABS.excluidos)}
        >
          Excluidos (trazabilidad) · {excluded.length.toLocaleString('es-ES')}
        </Button>
      </div>

      <Card className="p-0 overflow-hidden">
        <div ref={tableScrollRef} className="table-wrapper max-h-[calc(100vh-10rem)] overflow-auto">
          <Table className="[&_td]:px-2 [&_td]:py-1.5 [&_td]:text-xs [&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-surface [&_th]:px-2 [&_th]:h-auto [&_th]:py-2 [&_th]:text-[0.65rem]">
            <TableHeader>
              <TableRow>
                {isExcludedTab && <TableHead className="w-28">Motivo</TableHead>}
                <TableHead title="ID único del curso">ID curso</TableHead>
                <TableHead title="Nombre completo del curso con enlace">Curso</TableHead>
                <TableHead title="Nombre completo con enlace">Nombre completo</TableHead>
                <TableHead title="Matrícula activa">Matrícula activa</TableHead>
                <TableHead title="Fecha de inicio del curso">Inicio curso</TableHead>
                <TableHead title="Fecha de finalización del curso">Fin curso</TableHead>
                <TableHead title="Nombre de usuario">Usuario</TableHead>
                <TableHead title="Dirección de correo">Correo</TableHead>
                <TableHead title={isAurora ? 'Primer acceso a Scorm' : 'Primer acceso'}>
                  {isAurora ? 'Primer acceso Scorm' : 'Primer acceso'}
                </TableHead>
                {customFieldNames.map((name) => (
                  <TableHead key={name} title={name}>
                    {shortFieldLabel(name)}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && (
                <TableRow>
                  <TableCell colSpan={colSpan}>Cargando…</TableCell>
                </TableRow>
              )}
              {!loading && !error && data && records.length === 0 && (
                <TableRow>
                  <TableCell colSpan={colSpan}>
                    {isExcludedTab
                      ? 'Ninguna cuenta excluida en este rango.'
                      : 'Sin alumnos con acceso registrado en este rango.'}
                  </TableCell>
                </TableRow>
              )}
              {pageRecords.map((r) => (
                <TableRow key={`${r.courseId}-${r.userId}`}>
                  {isExcludedTab && (
                    <TableCell className="w-28">
                      <span className="inline-block rounded-md border border-border bg-surface-muted px-2 py-0.5 text-xs leading-snug">{r.exclusionReason}</span>
                    </TableCell>
                  )}
                  <TableCell className="whitespace-nowrap font-mono text-xs tabular-nums text-muted-foreground">{r.courseId}</TableCell>
                  <TableCell className="min-w-[13rem] max-w-[16rem] [overflow-wrap:anywhere]">
                    {courseUrl(r) ? (
                      <a href={courseUrl(r)} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                        {breakAfterUnderscores(r.courseName)}
                      </a>
                    ) : (
                      breakAfterUnderscores(r.courseName)
                    )}
                  </TableCell>
                  <TableCell className="min-w-[8rem] [overflow-wrap:anywhere]">
                    {userUrl(r) && r.fullname ? (
                      <a href={userUrl(r)} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                        {r.fullname}
                      </a>
                    ) : (
                      r.fullname || '—'
                    )}
                  </TableCell>
                  <TableCell>{formatActive(r.activeEnrollment)}</TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">{formatShortDate(r.courseStartDate)}</TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">{formatShortDate(r.courseEndDate)}</TableCell>
                  <TableCell className="whitespace-nowrap">{r.username || '—'}</TableCell>
                  <TableCell className="min-w-[8rem] break-all">{r.email || '—'}</TableCell>
                  <TableCell><DateCell value={r.firstAccess} /></TableCell>
                  {customFieldNames.map((name) => (
                    <TableCell key={name} className="tabular-nums [overflow-wrap:anywhere]">
                      {r.customFields?.[name] || '—'}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        {records.length > PAGE_SIZE && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3 text-sm text-muted-foreground">
            <span className="tabular-nums">
              {(page * PAGE_SIZE + 1).toLocaleString('es-ES')}–
              {Math.min((page + 1) * PAGE_SIZE, records.length).toLocaleString('es-ES')} de{' '}
              {records.length.toLocaleString('es-ES')} filas
            </span>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => setPage((p) => p - 1)} disabled={page === 0}>
                Anterior
              </Button>
              <span className="tabular-nums">
                Página {page + 1} de {pageCount}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage((p) => p + 1)}
                disabled={page >= pageCount - 1}
              >
                Siguiente
              </Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
