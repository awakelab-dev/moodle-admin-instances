// Página principal de "Control Asistencia": selector de itinerario +
// tarjetas de curso (registrar/editar ajustes/sincronizar/borrar). El
// original reordenaba cursos por drag & drop con @dnd-kit; aquí se
// simplifica a flechas subir/bajar para no añadir una dependencia nueva
// solo para esto — si hace falta drag real más adelante, se puede añadir.
// Las acciones por curso (grupos, informes, inscripción, reglas) ya no
// abren modales: "Ver curso" navega a una vista de detalle con pestañas.
import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowDownUp, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import {
  getPlatforms,
  getAttendanceItineraries,
  createAttendanceItinerary,
  updateAttendanceItinerary,
  deleteAttendanceItinerary,
  getAttendanceCourses,
  registerAttendanceCourse,
  updateAttendanceCourseSettings,
  reorderAttendanceCourses,
  deleteAttendanceCourse,
  syncAttendanceCourse,
  syncAttendanceOrderFromMoodle,
  getAttendanceImageProxyUrl,
  getStoredAuthSession,
} from '../../api';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '@/components/ui/select';
import ConfirmDialog from '../ConfirmDialog';

const EMPTY_ITINERARY_FORM = { name: '', platformId: '', entityName: '', cif: '' };
const EMPTY_COURSE_FORM = { platformId: '', moodleCourseId: '', entityName: '', cif: '' };
// Radix Select no admite value="" en un SelectItem — valor especial para "sin itinerario"
const NO_ITINERARY = '__none__';

// Carga la imagen del curso vía blob autenticado (ver getAttendanceImageProxyUrlBlob) y libera el objectURL al desmontar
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

export default function ItinerariosCursosPage({ userRole, onOpenCourse }) {
  // attendance_admin tiene el mismo nivel de escritura que "admin" dentro de
  // este módulo; attendance_user (y cualquier otro rol) solo ve y sincroniza.
  const isAdmin = userRole === 'admin' || userRole === 'attendance_admin';

  const [platforms, setPlatforms] = useState([]);
  const [itineraries, setItineraries] = useState([]);
  const [selectedItineraryId, setSelectedItineraryId] = useState(null);
  const [courses, setCourses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState(null);

  const [showItineraryForm, setShowItineraryForm] = useState(false);
  const [editingItineraryId, setEditingItineraryId] = useState(null);
  const [itineraryForm, setItineraryForm] = useState(EMPTY_ITINERARY_FORM);
  const [deleteItineraryTarget, setDeleteItineraryTarget] = useState(null);

  const [showCourseForm, setShowCourseForm] = useState(false);
  const [courseForm, setCourseForm] = useState(EMPTY_COURSE_FORM);
  const [deleteCourseTarget, setDeleteCourseTarget] = useState(null);
  const [syncingId, setSyncingId] = useState(null);

  const [showSyncOrderForm, setShowSyncOrderForm] = useState(false);
  const [parentCourseIdInput, setParentCourseIdInput] = useState('');
  const [syncingOrder, setSyncingOrder] = useState(false);

  useEffect(() => {
    load();
  }, []);

  // Recarga cursos cada vez que cambia el itinerario seleccionado (o se quita el filtro)
  useEffect(() => {
    loadCourses(selectedItineraryId);
  }, [selectedItineraryId]);

  // Muestra un aviso temporal (éxito o error) que desaparece solo
  function flash(text, type = 'success') {
    setMsg({ text, type });
    setTimeout(() => setMsg(null), 4000);
  }

  // Carga plataformas e itinerarios en paralelo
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

  // Trae los cursos registrados, opcionalmente filtrados por itinerario
  async function loadCourses(itineraryId) {
    try {
      const list = await getAttendanceCourses(itineraryId || undefined);
      setCourses(list);
    } catch (err) {
      flash(err.message, 'error');
    }
  }

  // Abre el formulario de itinerario en blanco (modo creación)
  function openNewItineraryForm() {
    setEditingItineraryId(null);
    setItineraryForm(EMPTY_ITINERARY_FORM);
    setShowItineraryForm(true);
  }

  // Abre el formulario de itinerario precargado con sus datos (modo edición)
  function openEditItineraryForm(itinerary) {
    setEditingItineraryId(itinerary.id);
    setItineraryForm({
      name: itinerary.name || '',
      platformId: itinerary.platformId || '',
      entityName: itinerary.entityName || '',
      cif: itinerary.cif || '',
    });
    setShowItineraryForm(true);
  }

  // Crea o actualiza el itinerario según si hay un id en edición
  async function handleSubmitItinerary(e) {
    e.preventDefault();
    try {
      if (editingItineraryId) {
        await updateAttendanceItinerary(editingItineraryId, itineraryForm);
        flash('Itinerario actualizado');
      } else {
        await createAttendanceItinerary(itineraryForm);
        flash('Itinerario creado');
      }
      setShowItineraryForm(false);
      setEditingItineraryId(null);
      setItineraryForm(EMPTY_ITINERARY_FORM);
      load();
    } catch (err) {
      flash(err.message, 'error');
    }
  }

  // Borra el itinerario y limpia el filtro seleccionado si era el que se borró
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

  // Registra un curso nuevo; usa el itinerario del dropdown seleccionado para
  // asociarlo directamente al filtro activo (si no hay filtro, queda sin itinerario)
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

  // Borra el curso de asistencia junto con sus reglas y resultados (ver ConfirmDialog de abajo)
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

  // Sincroniza asistencia de un curso puntual; disponible también para attendance_user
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

  // Mueve un curso a otro itinerario (o lo deja sin itinerario) sin borrarlo
  // — conserva sus reglas de grupo y resultados de asistencia ya sincronizados.
  async function handleMoveToItinerary(course, newItineraryId) {
    try {
      await updateAttendanceCourseSettings(course.id, {
        itineraryId: newItineraryId === NO_ITINERARY ? '' : newItineraryId,
      });
      flash('Curso movido de itinerario.');
      loadCourses(selectedItineraryId);
    } catch (err) {
      flash(err.message, 'error');
    }
  }

  // Reordena los cursos registrados según el orden de secciones de un curso padre en Moodle
  async function handleSyncOrderFromMoodle() {
    if (!parentCourseIdInput) return;
    setSyncingOrder(true);
    try {
      const result = await syncAttendanceOrderFromMoodle({
        parentMoodleCourseId: Number(parentCourseIdInput),
        itineraryId: selectedItineraryId || undefined,
      });
      flash(result.message || `${result.applied} curso(s) reordenados`);
      setShowSyncOrderForm(false);
      setParentCourseIdInput('');
      loadCourses(selectedItineraryId);
    } catch (err) {
      flash(err.message, 'error');
    } finally {
      setSyncingOrder(false);
    }
  }

  // Reordena manualmente un curso una posición arriba/abajo (sustituye el drag & drop del original)
  async function handleMove(course, direction) {
    const idx = courses.findIndex((c) => c.id === course.id);
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= courses.length) return;
    const next = [...courses];
    // Actualización optimista: se reordena en pantalla antes de confirmar con el backend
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

        {/* Gestión de itinerarios/cursos (crear, editar, borrar, reordenar) solo para admin/attendance_admin */}
        {isAdmin && (
          <>
            <Button type="button" size="sm" variant="outline" onClick={openNewItineraryForm}>
              <Plus size={14} /> Nuevo itinerario
            </Button>
            {selectedItineraryId && (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => openEditItineraryForm(itineraries.find((i) => i.id === selectedItineraryId))}
                >
                  <Pencil size={14} /> Editar itinerario
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setDeleteItineraryTarget(itineraries.find((i) => i.id === selectedItineraryId))}
                >
                  <Trash2 size={14} /> Borrar itinerario
                </Button>
              </>
            )}
            <Button type="button" size="sm" onClick={() => setShowCourseForm(true)}>
              <Plus size={14} /> Registrar curso
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setShowSyncOrderForm((v) => !v)}>
              <ArrowDownUp size={14} /> Orden desde Moodle
            </Button>
          </>
        )}

        <Badge variant="outline">{courses.length} curso{courses.length === 1 ? '' : 's'}</Badge>
      </div>

      {showSyncOrderForm && (
        <Card className="p-4 asis-form-card">
          <div className="asis-form-grid">
            <div>
              <Label>ID del curso padre en Moodle</Label>
              <Input
                type="number"
                value={parentCourseIdInput}
                onChange={(e) => setParentCourseIdInput(e.target.value)}
                placeholder="Ej. 123"
              />
            </div>
            <div className="asis-form-actions">
              <Button type="button" variant="outline" onClick={() => setShowSyncOrderForm(false)}>Cancelar</Button>
              <Button type="button" disabled={!parentCourseIdInput || syncingOrder} onClick={handleSyncOrderFromMoodle}>
                {syncingOrder ? 'Sincronizando…' : 'Sincronizar orden'}
              </Button>
            </div>
          </div>
          <p className="panel-description">
            Lee las secciones de ese curso en Moodle y reordena los cursos registrados según el orden de sus módulos.
          </p>
        </Card>
      )}

      {showItineraryForm && (
        <Card className="p-4 asis-form-card">
          <form onSubmit={handleSubmitItinerary} className="asis-form-grid">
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
              <Button type="button" variant="outline" onClick={() => { setShowItineraryForm(false); setEditingItineraryId(null); }}>Cancelar</Button>
              <Button type="submit">{editingItineraryId ? 'Guardar cambios' : 'Crear'}</Button>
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
          <Card
            key={course.id}
            className="asis-course-card asis-course-card-clickable p-3"
            onClick={() => onOpenCourse?.(course)}
          >
            {course.imageSourceUrl ? <CourseImage courseId={course.id} alt={course.fullname} /> : <div className="asis-course-image asis-course-image-placeholder" />}
            <h3 className="asis-course-title">{course.fullname}</h3>
            <p className="asis-course-sub">{course.shortname} · ID Moodle {course.moodleCourseId}</p>
            {course.entityName && <p className="asis-course-sub">{course.entityName}</p>}
            <div className="asis-course-actions" onClick={(e) => e.stopPropagation()}>
              <Button size="sm" variant="outline" disabled={syncingId === course.id} onClick={() => handleSync(course)}>
                <RefreshCw size={14} className={syncingId === course.id ? 'asis-spin' : ''} /> Sincronizar
              </Button>
              <Button size="sm" onClick={() => onOpenCourse?.(course)}>
                Ver curso
              </Button>
              {/* Reordenar/borrar solo para admin/attendance_admin; ver/sincronizar es para cualquier rol */}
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
            {/* Mover a otro itinerario de la misma plataforma, sin borrar el curso
                (conserva reglas de grupo y resultados ya sincronizados). */}
            {isAdmin && (
              <div className="asis-course-actions" onClick={(e) => e.stopPropagation()}>
                <Select
                  value={course.itineraryId || NO_ITINERARY}
                  onValueChange={(value) => handleMoveToItinerary(course, value)}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="Mover a itinerario…" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_ITINERARY}>Sin itinerario</SelectItem>
                    {itineraries
                      .filter((it) => it.platformId === course.platformId)
                      .map((it) => (
                        <SelectItem key={it.id} value={it.id}>
                          {it.name}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
            )}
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
    </div>
  );
}
