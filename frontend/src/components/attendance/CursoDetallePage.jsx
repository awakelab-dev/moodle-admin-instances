// Vista de detalle de un curso de Control Asistencia: en vez de abrir un
// modal por acción (como hacía la app original, apilando modales encima de
// modales), cada acción es una pestaña de esta misma página.
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import GruposCalendarioTab from './GruposCalendarioTab';
import ReportesAsistenciaPage from './ReportesAsistenciaPage';
import InscripcionTab from './InscripcionTab';
import ReglasCondicionalesTab from './ReglasCondicionalesTab';
import DiagnosticoTab from './DiagnosticoTab';

export default function CursoDetallePage({ course, onBack }) {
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
          <p className="panel-description">{course.shortname}</p>
        </div>
      </div>

      <Tabs defaultValue="grupos">
        <TabsList>
          <TabsTrigger value="grupos">Grupos y calendario</TabsTrigger>
          <TabsTrigger value="informes">Informes</TabsTrigger>
          <TabsTrigger value="inscripcion">Inscripción</TabsTrigger>
          <TabsTrigger value="reglas">Reglas condicionales</TabsTrigger>
          <TabsTrigger value="diagnostico">Diagnóstico</TabsTrigger>
        </TabsList>

        <TabsContent value="grupos">
          <GruposCalendarioTab course={course} />
        </TabsContent>
        <TabsContent value="informes">
          <ReportesAsistenciaPage initialCourse={course} embedded />
        </TabsContent>
        <TabsContent value="inscripcion">
          <InscripcionTab course={course} />
        </TabsContent>
        <TabsContent value="reglas">
          <ReglasCondicionalesTab course={course} />
        </TabsContent>
        <TabsContent value="diagnostico">
          <DiagnosticoTab course={course} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
