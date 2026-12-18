// Vista de detalle de un curso de Control Asistencia: en vez de abrir un
// modal por acción (como hacía la app original, apilando modales encima de
// modales), cada acción es una pestaña de esta misma página.
import { useEffect, useState } from 'react';
import { ArrowLeft, RefreshCw, Users } from 'lucide-react';
import { getAttendanceMoodleGroups, syncAttendanceCourse } from '../../api';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import GruposCalendarioTab from './GruposCalendarioTab';
import ReportesAsistenciaPage from './ReportesAsistenciaPage';
import InscripcionTab from './InscripcionTab';
import ReglasCondicionalesTab from './ReglasCondicionalesTab';
import DiagnosticoTab from './DiagnosticoTab';

export default function CursoDetallePage({ course, userRole, onBack }) {
  // attendance_user solo ve/sincroniza (igual que en el backend): Inscripción
  // y Reglas condicionales son acciones de alta/gestión, no de consulta.
  const isWriter = userRole === 'admin' || userRole === 'attendance_admin';
  const [groupCount, setGroupCount] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [msg, setMsg] = useState(null);

  // Trae el número de grupos de Moodle solo para mostrarlo en la cabecera
  useEffect(() => {
    if (!course) return;
    getAttendanceMoodleGroups(course.id).then((g) => setGroupCount(g.length)).catch(() => setGroupCount(null));
  }, [course?.id]);

  // Muestra un aviso temporal (éxito o error) que desaparece solo
  function flash(text, type = 'success') {
    setMsg({ text, type });
    setTimeout(() => setMsg(null), 4000);
  }

  // Dispara la sincronización de asistencia de este curso contra Moodle
  async function handleSync() {
    setSyncing(true);
    try {
      const result = await syncAttendanceCourse(course.id);
      flash(`Sincronizado: ${result.processed} alumno(s) procesado(s)`);
    } catch (err) {
      flash(err.message, 'error');
    } finally {
      setSyncing(false);
    }
  }

  // Guarda por si se llega aquí sin curso (navegación directa o id inválido)
  if (!course) {
    return (
      <div className="section-stack">
        <p className="empty">No se encontró el curso. Vuelve a Itinerarios y Cursos.</p>
        <Button type="button" variant="outline" onClick={onBack}><ArrowLeft size={14} /> Volver</Button>
      </div>
    );
  }

  return (
    <div className="section-stack">
      <div className="asis-detail-header">
        <Button type="button" size="sm" variant="outline" onClick={onBack}>
          <ArrowLeft size={14} /> Volver
        </Button>
        <div>
          <p className="eyebrow">Control Asistencia</p>
          <h2 className="card-title section-title">{course.fullname}</h2>
          <p className="panel-description">
            {course.shortname} · ID Moodle {course.moodleCourseId}
            {groupCount != null && <> · <Users size={12} style={{ display: 'inline', verticalAlign: 'middle' }} /> {groupCount} grupo{groupCount === 1 ? '' : 's'}</>}
            {' '}· Objetivo {course.minMinutes} min/día
          </p>
        </div>
        <Button type="button" size="sm" variant="outline" disabled={syncing} onClick={handleSync}>
          <RefreshCw size={14} className={syncing ? 'asis-spin' : ''} /> Sincronizar
        </Button>
      </div>

      {msg && (
        <Alert variant={msg.type === 'error' ? 'destructive' : 'default'}>
          <AlertDescription>{msg.text}</AlertDescription>
        </Alert>
      )}

      <Tabs defaultValue="grupos">
        <TabsList>
          <TabsTrigger value="grupos">Grupos y calendario</TabsTrigger>
          <TabsTrigger value="informes">Informes</TabsTrigger>
          {/* Inscripción y Reglas condicionales son de alta/gestión: ocultas para attendance_user */}
          {isWriter && <TabsTrigger value="inscripcion">Inscripción</TabsTrigger>}
          {isWriter && <TabsTrigger value="reglas">Reglas condicionales</TabsTrigger>}
          <TabsTrigger value="diagnostico">Diagnóstico</TabsTrigger>
        </TabsList>

        <TabsContent value="grupos">
          <GruposCalendarioTab course={course} isWriter={isWriter} />
        </TabsContent>
        <TabsContent value="informes">
          <ReportesAsistenciaPage initialCourse={course} embedded />
        </TabsContent>
        {isWriter && (
          <TabsContent value="inscripcion">
            <InscripcionTab course={course} />
          </TabsContent>
        )}
        {isWriter && (
          <TabsContent value="reglas">
            <ReglasCondicionalesTab course={course} />
          </TabsContent>
        )}
        <TabsContent value="diagnostico">
          <DiagnosticoTab course={course} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
