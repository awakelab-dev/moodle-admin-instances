import { useEffect, useMemo, useState } from 'react';
import { getPlatforms, getScormUsage } from '../api';
import { downloadXlsx } from '@/lib/excel';
import { formatPlatformDisplayName } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

function formatTimestamp(value) {
  if (!value) return '—';
  return new Date(value * 1000).toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' });
}

function formatSyncedAt(value) {
  if (!value) return 'Esta plataforma todavía no se ha sincronizado desde Cursos y Alumnos.';
  return `Según la última sincronización de Cursos y Alumnos: ${new Date(value).toLocaleString('es-ES', {
    dateStyle: 'medium',
    timeStyle: 'short',
  })}`;
}

// Informe de acceso tipo SCORM por alumno, para una plataforma elegida: el
// mismo dato que usa la herramienta de Antonio para facturar ("Primer
// acceso a Scorm") — si el alumno llegó a entrar al curso, y cuándo fue su
// último acceso. Sale directo de CourseEnrollment (ya sincronizado por
// "Cursos y Alumnos"), sin ninguna llamada nueva a Moodle ni botón de
// sincronizar propio: para refrescarlo, se sincroniza la plataforma como
// siempre.
// Excel guarda las fechas sin zona horaria: se pasa la hora local tal cual
// (como si fuera UTC) para que la celda muestre la misma hora que la tabla.
function toExcelDate(value) {
  if (!value) return null;
  const d = new Date(value * 1000);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000);
}

// Plataformas grandes (Ibecon, ~15.000 filas) bloqueaban el navegador
// pintando todo de golpe; el Excel sigue llevando todas.
const PAGE_SIZE = 100;

export default function ScormUsagePage({ awakelabOnly = false }) {
  const [allPlatforms, setAllPlatforms] = useState([]);
  const [platformId, setPlatformId] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [page, setPage] = useState(0);

  useEffect(() => {
    getPlatforms()
      .then((list) => setAllPlatforms(list || []))
      .catch(() => setAllPlatforms([]));
  }, []);

  const platforms = useMemo(
    () => (awakelabOnly ? allPlatforms.filter((p) => p.provider === 'Awakelab') : allPlatforms),
    [allPlatforms, awakelabOnly],
  );

  useEffect(() => {
    if (!platforms.length || platforms.some((p) => p.id === platformId)) return;
    // Prioriza una plataforma que ya tenga datos sincronizados de "Cursos y
    // Alumnos" — si se elige por defecto una sin sincronizar, la tabla sale
    // vacía y confunde en la primera impresión.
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
    getScormUsage(platformId)
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch(() => {
        if (!cancelled) setError('No se pudo cargar el informe de acceso de esta plataforma.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [platformId]);

  const records = data?.records || [];
  const pageCount = Math.max(1, Math.ceil(records.length / PAGE_SIZE));
  const pageRecords = records.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  const handleExport = () => {
    if (!data?.records?.length) return;
    downloadXlsx({
      filename: `acceso-scorm-${formatPlatformDisplayName(data.platformName)}.xlsx`,
      sheetName: 'Acceso SCORM',
      columns: [
        { header: 'Curso', key: 'courseName', width: 36 },
        { header: 'Alumno', key: 'fullname', width: 28 },
        { header: 'Usuario', key: 'username', width: 20 },
        { header: 'Primer acceso', key: 'firstAccess', width: 20, numFmt: 'dd/mm/yyyy hh:mm' },
        { header: 'Último acceso', key: 'lastAccess', width: 20, numFmt: 'dd/mm/yyyy hh:mm' },
      ],
      rows: data.records.map((r) => ({
        courseName: r.courseName,
        fullname: r.fullname,
        username: r.username,
        firstAccess: toExcelDate(r.firstAccess),
        lastAccess: toExcelDate(r.lastAccess),
      })),
    });
  };

  const platformOptions = useMemo(
    () => platforms.map((p) => ({ value: p.id, label: formatPlatformDisplayName(p.name) })),
    [platforms],
  );

  return (
    <div className="flex flex-col gap-4">
      <Card className="p-4 flex flex-col gap-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1">
            <span className="text-sm text-muted-foreground">Plataforma</span>
            <Select value={platformId} onValueChange={setPlatformId}>
              <SelectTrigger className="w-72">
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

          <Button variant="outline" onClick={handleExport} disabled={!data?.records?.length}>
            Descargar Excel
          </Button>

          <span className="text-sm text-muted-foreground ml-auto">{formatSyncedAt(data?.lastSyncedAt)}</span>
        </div>

        <p className="text-sm text-muted-foreground">
          Para cada alumno con al menos un acceso registrado: cuándo entró al curso por primera y por
          última vez (mismo dato que usa la facturación por "primer acceso" — no mide intentos ni nota).
          Sale de los datos que "Cursos y Alumnos" ya sincroniza para toda la plataforma; sincroniza la
          plataforma como siempre para refrescarlo.
        </p>

        {error && <p className="text-sm text-destructive">{error}</p>}
      </Card>

      <Card className="p-0 overflow-hidden">
        <div className="table-wrapper">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Curso</TableHead>
                <TableHead>Alumno</TableHead>
                <TableHead>Primer acceso</TableHead>
                <TableHead>Último acceso</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && (
                <TableRow>
                  <TableCell colSpan={4}>Cargando…</TableCell>
                </TableRow>
              )}
              {!loading && !error && records.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4}>
                    Sin alumnos con acceso registrado todavía en esta plataforma.
                  </TableCell>
                </TableRow>
              )}
              {pageRecords.map((r) => (
                <TableRow key={`${r.courseId}-${r.userId}`}>
                  <TableCell>{r.courseName}</TableCell>
                  <TableCell>
                    {r.fullname || r.username}
                    {r.fullname && r.username && (
                      <span className="text-muted-foreground"> ({r.username})</span>
                    )}
                  </TableCell>
                  <TableCell>{formatTimestamp(r.firstAccess)}</TableCell>
                  <TableCell>{formatTimestamp(r.lastAccess)}</TableCell>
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
