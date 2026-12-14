// Página principal de "Control Asistencia": selector de itinerario +
// tarjetas de curso (registrar/editar ajustes/sincronizar/borrar). El
// original reordenaba cursos por drag & drop con @dnd-kit; aquí se
// simplifica a flechas subir/bajar para no añadir una dependencia nueva
// solo para esto — si hace falta drag real más adelante, se puede añadir.
import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, RefreshCw, Settings, Trash2, Users } from 'lucide-react';
import {
  getPlatforms,
  getAttendanceItineraries,
  createAttendanceItinerary,
  deleteAttendanceItinerary,
  getAttendanceCourses,
  registerAttendanceCourse,
  reorderAttendanceCourses,
  deleteAttendanceCourse,
  syncAttendanceCourse,
  getAttendanceImageProxyUrl,
  getStoredAuthSession,
} from '../../api';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '@/components/ui/select';
import ConfirmDialog from '../ConfirmDialog';
import GruposCalendarioModal from './GruposCalendarioModal';
import BulkEnrolModal from './BulkEnrolModal';
import ConditionalEnrolModal from './ConditionalEnrolModal';

const EMPTY_ITINERARY_FORM = { name: '', platformId: '', entityName: '', cif: '' };
const EMPTY_COURSE_FORM = { platformId: '', moodleCourseId: '', entityName: '', cif: '' };

function CourseImage({ courseId, alt }) {
  const [src, setSrc] = useState(null);
  useEffect(() => {
    let revoke;
    getAttendanceImageProxyUrlBlob(courseId).then((url) => {
      if (url) {
        setSrc(url);
        revoke = url;
      }
    });
    return () => {
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [courseId]);
  if (!src) return <div className="asis-course-image asis-course-image-placeholder" aria-hidden="true" />;
  return <img className="asis-course-image" src={src} alt={alt} />;
}

// El endpoint de imagen exige el token de sesión (Authorization header), así
// que no puede usarse directo en <img src>: se pide como blob y se convierte
// en una URL de objeto local.
async function getAttendanceImageProxyUrlBlob(courseId) {
  try {
    const session = getStoredAuthSession();
    const res = await fetch(getAttendanceImageProxyUrl(courseId), {
      headers: session?.token ? { Authorization: `Bearer ${session.token}` } : {},
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

export default function ItinerariosCursosPage({ userRole, onOpenReports }) {
  const isAdmin = userRole === 'admin';

  const [platforms, setPlatforms] = useState([]);
  const [itineraries, setItineraries] = useState([]);
  const [selectedItineraryId, setSelectedItineraryId] = useState(null);
  const [courses, setCourses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState(null);

  const [showItineraryForm, setShowItineraryForm] = useState(false);
  const [itineraryForm, setItineraryForm] = useState(EMPTY_ITINERARY_FORM);
  const [deleteItineraryTarget, setDeleteItineraryTarget] = useState(null);

  const [showCourseForm, setShowCourseForm] = useState(false);
  const [courseForm, setCourseForm] = useState(EMPTY_COURSE_FORM);
  const [deleteCourseTarget, setDeleteCourseTarget] = useState(null);
  const [syncingId, setSyncingId] = useState(null);

  const [groupRulesCourse, setGroupRulesCourse] = useState(null);
  const [bulkEnrolCourse, setBulkEnrolCourse] = useState(null);
  const [conditionalCourse, setConditionalCourse] = useState(null);

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    loadCourses(selectedItineraryId);
  }, [selectedItineraryId]);

  function flash(text, type = 'success') {
    setMsg({ text, type });
    setTimeout(() => setMsg(null), 4000);
  }

  async function load() {
    setLoading(true);
    try {
      const [plats, its] = await Promise.all([getPlatforms(), getAttendanceItineraries()]);
      setPlatforms(plats);
      setItineraries(its);
    } catch (err) {
      flash(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  async function loadCourses(itineraryId) {
    try {
      const list = await getAttendanceCourses(itineraryId || undefined);
      setCourses(list);
    } catch (err) {
      flash(err.message, 'error');
    }
  }

  async function handleCreateItinerary(e) {
    e.preventDefault();
    try {
      await createAttendanceItinerary(itineraryForm);
      setShowItineraryForm(false);
      setItineraryForm(EMPTY_ITINERARY_FORM);
      flash('Itinerario creado');
      load();
    } catch (err) {
      flash(err.message, 'error');
    }
  }

  async function handleDeleteItinerary() {
    try {
      await deleteAttendanceItinerary(deleteItineraryTarget.id);
      setDeleteItineraryTarget(null);
      if (selectedItineraryId === deleteItineraryTarget.id) setSelectedItineraryId(null);
      flash('Itinerario eliminado');
      load();
    } catch (err) {
      flash(err.message, 'error');
    }
  }

  async function handleRegisterCourse(e) {
    e.preventDefault();
    try {
      await registerAttendanceCourse({
        ...courseForm,
        moodleCourseId: Number(courseForm.moodleCourseId),
        itineraryId: selectedItineraryId || undefined,
      });
      setShowCourseForm(false);
      setCourseForm(EMPTY_COURSE_FORM);
      flash('Curso registrado');
      loadCourses(selectedItineraryId);
    } catch (err) {
      flash(err.message, 'error');
    }
  }

  async function handleDeleteCourse() {
    try {
      await deleteAttendanceCourse(deleteCourseTarget.id);
      setDeleteCourseTarget(null);
      flash('Curso eliminado');
      loadCourses(selectedItineraryId);
    } catch (err) {
      flash(err.message, 'error');
    }
  }

  async function handleSync(course) {
    setSyncingId(course.id);
    try {
      const result = await syncAttendanceCourse(course.id);
      flash(`Sincronizado: ${result.processed} alumno(s) procesado(s)`);
    } catch (err) {
      flash(err.message, 'error');
    } finally {
      setSyncingId(null);
    }
  }

  async function handleMove(course, direction) {
    const idx = courses.findIndex((c) => c.id === course.id);
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= courses.length) return;
    const next = [...courses];
    [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
    setCourses(next);
    try {
      await reorderAttendanceCourses(next.map((c) => c.id));
    } catch (err) {
      flash(err.message, 'error');
      loadCourses(selectedItineraryId);
    }
  }

  if (loading) return <p className="empty">Cargando…</p>;

  return (
    <div className="section-stack">
      <div className="config-header">
        <div>
          <p className="eyebrow">Control Asistencia</p>
          <h2 className="card-title section-title">Itinerarios y Cursos</h2>
          <p className="panel-description">Itinerarios, cursos y sincronización de asistencia real desde Moodle.</p>
        </div>
      </div>

      {msg && (
        <Alert variant={msg.type === 'error' ? 'destructive' : 'default'}>
          <AlertDescription>{msg.text}</AlertDescription>
        </Alert>
      )}

      <div className="asis-toolbar">
        <Select value={selectedItineraryId || 'all'} onValueChange={(v) => setSelectedItineraryId(v === 'all' ? null : v)}>
          <SelectTrigger className="w-64">
            <SelectValue placeholder="Todos los cursos" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos los cursos</SelectItem>
            {itineraries.map((it) => (
              <SelectItem key={it.id} value={it.id}>
                {it.name} ({it._count?.courses ?? 0})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {isAdmin && (
          <>
            <Button type="button" size="sm" variant="outline" onClick={() => setShowItineraryForm(true)}>
              <Plus size={14} /> Nuevo itinerario
            </Button>
            {selectedItineraryId && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setDeleteItineraryTarget(itineraries.find((i) => i.id === selectedItineraryId))}
              >
                <Trash2 size={14} /> Borrar itinerario
              </Button>
            )}
            <Button type="button" size="sm" onClick={() => setShowCourseForm(true)}>
              <Plus size={14} /> Registrar curso
            </Button>
          </>
        )}
      </div>

      {showItineraryForm && (
        <Card className="p-4 asis-form-card">
          <form onSubmit={handleCreateItinerary} className="asis-form-grid">
            <div>
              <Label>Nombre</Label>
              <Input required value={itineraryForm.name} onChange={(e) => setItineraryForm({ ...itineraryForm, name: e.target.value })} />
            </div>
            <div>
              <Label>Plataforma</Label>
              <Select value={itineraryForm.platformId} onValueChange={(v) => setItineraryForm({ ...itineraryForm, platformId: v })}>
                <SelectTrigger><SelectValue placeholder="Selecciona…" /></SelectTrigger>
                <SelectContent>
                  {platforms.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Entidad (opcional)</Label>
              <Input value={itineraryForm.entityName} onChange={(e) => setItineraryForm({ ...itineraryForm, entityName: e.target.value })} />
            </div>
            <div>
              <Label>CIF (opcional)</Label>
              <Input value={itineraryForm.cif} onChange={(e) => setItineraryForm({ ...itineraryForm, cif: e.target.value })} />
            </div>
            <div className="asis-form-actions">
              <Button type="button" variant="outline" onClick={() => setShowItineraryForm(false)}>Cancelar</Button>
              <Button type="submit">Crear</Button>
            </div>
          </form>
        </Card>
      )}

      {showCourseForm && (
        <Card className="p-4 asis-form-card">
          <form onSubmit={handleRegisterCourse} className="asis-form-grid">
            <div>
              <Label>Plataforma</Label>
              <Select value={courseForm.platformId} onValueChange={(v) => setCourseForm({ ...courseForm, platformId: v })}>
                <SelectTrigger><SelectValue placeholder="Selecciona…" /></SelectTrigger>
                <SelectContent>
                  {platforms.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>ID del curso en Moodle</Label>
              <Input required type="number" value={courseForm.moodleCourseId} onChange={(e) => setCourseForm({ ...courseForm, moodleCourseId: e.target.value })} />
            </div>
            <div>
              <Label>Entidad (opcional)</Label>
              <Input value={courseForm.entityName} onChange={(e) => setCourseForm({ ...courseForm, entityName: e.target.value })} />
            </div>
            <div>
              <Label>CIF (opcional)</Label>
              <Input value={courseForm.cif} onChange={(e) => setCourseForm({ ...courseForm, cif: e.target.value })} />
            </div>
            <div className="asis-form-actions">
              <Button type="button" variant="outline" onClick={() => setShowCourseForm(false)}>Cancelar</Button>
              <Button type="submit">Registrar</Button>
            </div>
          </form>
        </Card>
      )}

      <div className="asis-course-grid">
        {courses.map((course, idx) => (
          <Card key={course.id} className="asis-course-card p-3">
            {course.imageSourceUrl ? <CourseImage courseId={course.id} alt={course.fullname} /> : <div className="asis-course-image asis-course-image-placeholder" />}
            <h3 className="asis-course-title">{course.fullname}</h3>
            <p className="asis-course-sub">{course.shortname}</p>
            <div className="asis-course-actions">
              <Button size="sm" variant="outline" disabled={syncingId === course.id} onClick={() => handleSync(course)}>
                <RefreshCw size={14} className={syncingId === course.id ? 'asis-spin' : ''} /> Sincronizar
              </Button>
              <Button size="sm" variant="outline" onClick={() => setGroupRulesCourse(course)}>
                <Settings size={14} /> Grupos
              </Button>
              <Button size="sm" variant="outline" onClick={() => onOpenReports?.(course)}>
                Informes
              </Button>
              <Button size="sm" variant="outline" onClick={() => setBulkEnrolCourse(course)}>
                <Users size={14} /> Inscribir
              </Button>
              <Button size="sm" variant="outline" onClick={() => setConditionalCourse(course)}>
                Reglas condicionales
              </Button>
              {isAdmin && (
                <>
                  <Button size="sm" variant="outline" onClick={() => handleMove(course, 'up')} disabled={idx === 0}>
                    <ArrowUp size={14} />
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => handleMove(course, 'down')} disabled={idx === courses.length - 1}>
                    <ArrowDown size={14} />
                  </Button>
                  <Button size="sm" variant="destructive" onClick={() => setDeleteCourseTarget(course)}>
                    <Trash2 size={14} />
                  </Button>
                </>
              )}
            </div>
          </Card>
        ))}
        {courses.length === 0 && <p className="empty">No hay cursos registrados{selectedItineraryId ? ' en este itinerario' : ''}.</p>}
      </div>

      <ConfirmDialog
        open={!!deleteItineraryTarget}
        title="Eliminar itinerario"
        message={`¿Eliminar "${deleteItineraryTarget?.name}"? Los cursos quedarán sin itinerario, no se borran.`}
        onConfirm={handleDeleteItinerary}
        onCancel={() => setDeleteItineraryTarget(null)}
      />
      <ConfirmDialog
        open={!!deleteCourseTarget}
        title="Eliminar curso"
        message={`¿Eliminar "${deleteCourseTarget?.fullname}"? Se borran también sus reglas de grupo y resultados de asistencia.`}
        onConfirm={handleDeleteCourse}
        onCancel={() => setDeleteCourseTarget(null)}
      />

      {groupRulesCourse && (
        <GruposCalendarioModal course={groupRulesCourse} onClose={() => setGroupRulesCourse(null)} />
      )}
      {bulkEnrolCourse && (
        <BulkEnrolModal course={bulkEnrolCourse} onClose={() => setBulkEnrolCourse(null)} />
      )}
      {conditionalCourse && (
        <ConditionalEnrolModal course={conditionalCourse} onClose={() => setConditionalCourse(null)} />
      )}
    </div>
  );
}
