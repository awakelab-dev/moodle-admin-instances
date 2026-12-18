// Informes de asistencia: semanal (lunes-viernes, por grupo) y diario
// (entrada/salida/sesiones/minutos/estado), con vista previa en pantalla y
// descarga en el mismo formato Excel que la app original.
import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { getAttendanceCourses, getAttendanceWeeklyReport, getAttendanceDailyReport, downloadAttendanceWeeklyExcel, downloadAttendanceDailyExcel, getAttendanceMoodleGroups, getAttendanceActivityRange } from '../../api';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '@/components/ui/select';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table';

// Devuelve el lunes de la semana de `date` (domingo cuenta como fin de la semana anterior)
function mondayOf(date) {
  const d = new Date(date);
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d.toISOString().slice(0, 10);
}

// Devuelve el viernes de la misma semana que un lunes dado
function fridayOf(mondayStr) {
  const d = new Date(mondayStr + 'T12:00:00');
  d.setDate(d.getDate() + 4);
  return d.toISOString().slice(0, 10);
}

// Formatea una fecha ISO (yyyy-mm-dd) como dd/mm/yyyy para mostrar en pantalla
function formatEs(isoDate) {
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}

export default function ReportesAsistenciaPage({ initialCourse, embedded = false }) {
  const [courses, setCourses] = useState([]);
  const [courseId, setCourseId] = useState(initialCourse?.id || '');
  const [tab, setTab] = useState('weekly');

  // Modo embebido (pestaña "Informes" dentro del detalle de curso): el curso viene fijo por props
  useEffect(() => {
    if (embedded && initialCourse?.id) setCourseId(initialCourse.id);
  }, [embedded, initialCourse?.id]);

  const today = new Date().toISOString().slice(0, 10);
  const [startDate, setStartDate] = useState(mondayOf(today));
  const [endDate, setEndDate] = useState(fridayOf(mondayOf(today)));
  const [date, setDate] = useState(today);

  const [groups, setGroups] = useState([]);
  const [groupId, setGroupId] = useState('');
  const [userQuery, setUserQuery] = useState('');

  const [weeklyRows, setWeeklyRows] = useState([]);
  const [dailyRows, setDailyRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState(null);
  const [activityRange, setActivityRange] = useState(null);

  // Solo hace falta el selector de curso en la página independiente, no embebida
  useEffect(() => {
    if (embedded) return;
    getAttendanceCourses().then(setCourses).catch((err) => flash(err.message, 'error'));
  }, [embedded]);

  // Al cambiar de curso, recarga grupos y el rango de fechas con datos sincronizados
  useEffect(() => {
    if (!courseId) {
      setGroups([]);
      setActivityRange(null);
      return;
    }
    setGroupId('');
    getAttendanceMoodleGroups(courseId).then(setGroups).catch(() => setGroups([]));
    getAttendanceActivityRange(courseId).then(setActivityRange).catch(() => setActivityRange(null));
  }, [courseId]);

  useEffect(() => {
    if (courseId) loadPreview();
  }, [courseId, tab]);

  // Muestra un aviso temporal (éxito o error) que desaparece solo
  function flash(text, type = 'success') {
    setMsg({ text, type });
    setTimeout(() => setMsg(null), 5000);
  }

  // Trae la vista previa (semanal o diaria según la pestaña activa) con los filtros aplicados
  async function loadPreview() {
    setLoading(true);
    try {
      const filters = { groupId: groupId || undefined, userQuery: userQuery || undefined };
      if (tab === 'weekly') {
        const res = await getAttendanceWeeklyReport(courseId, { startDate, endDate, ...filters });
        setWeeklyRows(res.data);
      } else {
        const res = await getAttendanceDailyReport(courseId, { date, ...filters });
        setDailyRows(res.data);
      }
    } catch (err) {
      flash(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  // Descarga el mismo informe (semanal o diario) como Excel
  async function handleDownload() {
    const filters = { groupId: groupId || undefined, userQuery: userQuery || undefined };
    try {
      if (tab === 'weekly') await downloadAttendanceWeeklyExcel(courseId, { startDate, endDate, ...filters });
      else await downloadAttendanceDailyExcel(courseId, { date, ...filters });
    } catch (err) {
      flash(err.message, 'error');
    }
  }

  // Las columnas de día (lunes..viernes) son dinámicas: se infieren de las claves de la fila que no son metadatos fijos
  const weekDayKeys = weeklyRows.length > 0 ? Object.keys(weeklyRows[0]).filter((k) => !['nombre', 'grupo', 'totalSemana', 'estado', 'objetivo'].includes(k)) : [];

  return (
    <div className="section-stack">
      {!embedded && (
        <div className="config-header">
          <div>
            <p className="eyebrow">Control Asistencia</p>
            <h2 className="card-title section-title">Informes de Asistencia</h2>
            <p className="panel-description">Vista previa y exportación a Excel, semanal o diaria.</p>
          </div>
        </div>
      )}

      {msg && (
        <Alert variant={msg.type === 'error' ? 'destructive' : 'default'}>
          <AlertDescription>{msg.text}</AlertDescription>
        </Alert>
      )}

      {!embedded && (
        <div className="asis-toolbar">
          <Select value={courseId} onValueChange={setCourseId}>
            <SelectTrigger className="w-80"><SelectValue placeholder="Selecciona un curso…" /></SelectTrigger>
            <SelectContent>
              {courses.map((c) => <SelectItem key={c.id} value={c.id}>{c.fullname}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      )}

      {courseId && activityRange && (
        activityRange.firstDate ? (
          <p className="asis-hint">
            Actividad sincronizada entre el {formatEs(activityRange.firstDate)} y el {formatEs(activityRange.lastDate)}. Elige fechas dentro de ese rango para ver datos.
          </p>
        ) : (
          <p className="asis-hint">Este curso aún no tiene minutos de asistencia sincronizados — pulsa "Sincronizar" en la tarjeta del curso primero.</p>
        )
      )}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="weekly">Semanal</TabsTrigger>
          <TabsTrigger value="daily">Diario</TabsTrigger>
        </TabsList>

        <TabsContent value="weekly">
          <div className="asis-toolbar">
            <div>
              <Label>Desde (lunes)</Label>
              <Input
                type="date"
                value={startDate}
                onChange={(e) => {
                  const newStart = e.target.value;
                  setStartDate(newStart);
                  // El informe solo admite una semana: al cambiar el inicio,
                  // recoloca el fin en el viernes de esa misma semana para
                  // que no quede un rango de varias semanas por error.
                  setEndDate(fridayOf(mondayOf(newStart)));
                }}
              />
            </div>
            <div>
              <Label>Hasta (viernes)</Label>
              <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </div>
            <div>
              <Label>Filtrar grupo</Label>
              <Select value={groupId || 'todos'} onValueChange={(v) => setGroupId(v === 'todos' ? '' : v)}>
                <SelectTrigger className="w-48"><SelectValue placeholder="Todos" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="todos">Todos</SelectItem>
                  {groups.map((g) => <SelectItem key={g.id} value={String(g.id)}>{g.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Buscar alumno</Label>
              <Input value={userQuery} onChange={(e) => setUserQuery(e.target.value)} placeholder="Nombre o usuario…" />
            </div>
            <Button type="button" onClick={loadPreview} disabled={!courseId}>Ver vista previa</Button>
            <Button type="button" variant="outline" onClick={handleDownload} disabled={!courseId}>
              <Download size={14} /> Descargar Excel
            </Button>
          </div>

          {loading ? (
            <p className="empty">Cargando…</p>
          ) : weeklyRows.length > 0 ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Alumno</TableHead>
                  <TableHead>Grupo</TableHead>
                  {weekDayKeys.map((k) => <TableHead key={k}>{k}</TableHead>)}
                  <TableHead>Total</TableHead>
                  <TableHead>Estado</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {weeklyRows.map((row, idx) => (
                  <TableRow key={idx}>
                    <TableCell>{row.nombre}</TableCell>
                    <TableCell>{row.grupo}</TableCell>
                    {/* El backend marca un día festivo con -1 en vez de minutos */}
                    {weekDayKeys.map((k) => <TableCell key={k}>{row[k] === -1 ? 'Feriado' : row[k]}</TableCell>)}
                    <TableCell>{row.totalSemana}</TableCell>
                    <TableCell>{row.estado}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <p className="empty">Sin datos para este curso/rango. Sincroniza el curso primero.</p>
          )}
        </TabsContent>

        <TabsContent value="daily">
          <div className="asis-toolbar">
            <div>
              <Label>Fecha</Label>
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div>
              <Label>Filtrar grupo</Label>
              <Select value={groupId || 'todos'} onValueChange={(v) => setGroupId(v === 'todos' ? '' : v)}>
                <SelectTrigger className="w-48"><SelectValue placeholder="Todos" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="todos">Todos</SelectItem>
                  {groups.map((g) => <SelectItem key={g.id} value={String(g.id)}>{g.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Buscar alumno</Label>
              <Input value={userQuery} onChange={(e) => setUserQuery(e.target.value)} placeholder="Nombre o usuario…" />
            </div>
            <Button type="button" onClick={loadPreview} disabled={!courseId}>Ver vista previa</Button>
            <Button type="button" variant="outline" onClick={handleDownload} disabled={!courseId}>
              <Download size={14} /> Descargar Excel
            </Button>
          </div>

          {loading ? (
            <p className="empty">Cargando…</p>
          ) : dailyRows.length > 0 ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Alumno</TableHead>
                  <TableHead>Grupo</TableHead>
                  <TableHead>Entrada</TableHead>
                  <TableHead>Salida</TableHead>
                  <TableHead>Sesiones</TableHead>
                  <TableHead>Minutos</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead>Cumple</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {dailyRows.map((row, idx) => (
                  <TableRow key={idx}>
                    <TableCell>{row.nombre}</TableCell>
                    <TableCell>{row.grupo}</TableCell>
                    <TableCell>{row.entrada}</TableCell>
                    <TableCell>{row.salida}</TableCell>
                    <TableCell>{row.sesiones}</TableCell>
                    <TableCell>{row.minutos}</TableCell>
                    <TableCell>{row.estado}</TableCell>
                    <TableCell>{row.cumple}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <p className="empty">Sin datos para esta fecha. Sincroniza el curso primero.</p>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
