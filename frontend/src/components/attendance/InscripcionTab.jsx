// Inscripción masiva: elegir curso origen (de la misma plataforma del curso
// de asistencia), listar sus alumnos, seleccionar y matricular en el curso
// destino (el propio `course`), con herencia de grupos y mensaje de
// bienvenida opcionales. Pensado para vivir como pestaña dentro de la vista
// de detalle del curso (no como modal).
import { useEffect, useState } from 'react';
import { getAttendanceMoodleCourses, getAttendanceEnrolledUsers, bulkEnrolAttendance } from '../../api';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '@/components/ui/select';

export default function InscripcionTab({ course }) {
  const [moodleCourses, setMoodleCourses] = useState([]);
  const [sourceCourseId, setSourceCourseId] = useState('');
  const [users, setUsers] = useState([]);
  const [selected, setSelected] = useState(new Set());
  const [sendWelcome, setSendWelcome] = useState(true);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState(null);
  // IDs ya inscritos en el curso destino (este curso de asistencia), para
  // bloquear su checkbox — igual que BulkEnrolModal.tsx:86-105 del original.
  const [destEnrolledIds, setDestEnrolledIds] = useState(new Set());

  // Carga cursos de la plataforma (para elegir origen) y quién ya está inscrito en el destino
  useEffect(() => {
    getAttendanceMoodleCourses(course.platformId).then(setMoodleCourses).catch((err) => flash(err.message, 'error'));
    getAttendanceEnrolledUsers(course.platformId, course.moodleCourseId)
      .then((list) => setDestEnrolledIds(new Set(list.map((u) => u.id))))
      .catch(() => setDestEnrolledIds(new Set()));
  }, [course.id]);

  // Muestra un aviso temporal (éxito o error) que desaparece solo
  function flash(text, type = 'success') {
    setMsg({ text, type });
    setTimeout(() => setMsg(null), 5000);
  }

  // Al elegir curso origen, trae sus alumnos inscritos para poder seleccionarlos
  async function handleSelectSource(value) {
    setSourceCourseId(value);
    setSelected(new Set());
    setLoading(true);
    try {
      const list = await getAttendanceEnrolledUsers(course.platformId, Number(value));
      setUsers(list);
    } catch (err) {
      flash(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  // Marca/desmarca un alumno en la selección para inscribir
  function toggle(id) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // Matricula a los alumnos seleccionados en el curso destino; sourceCourseId
  // se manda para que el backend herede sus grupos de Moodle automáticamente
  async function handleSubmit() {
    if (selected.size === 0) return;
    try {
      const result = await bulkEnrolAttendance(course.platformId, {
        destCourseId: course.moodleCourseId,
        userIds: Array.from(selected),
        sourceCourseId: Number(sourceCourseId) || undefined,
        sendWelcomeMessage: sendWelcome,
      });
      const base = `Inscritos: ${result.success}, ya estaban: ${result.skipped}`;
      const extra = result.warnings?.length ? ` — ${result.warnings.join(' ')}` : '';
      flash(`${base}${extra}`, result.warnings?.length ? 'error' : 'success');
      setSelected(new Set());
    } catch (err) {
      flash(err.message, 'error');
    }
  }

  return (
    <div className="section-stack">
      {msg && (
        <Alert variant={msg.type === 'error' ? 'destructive' : 'default'}>
          <AlertDescription>{msg.text}</AlertDescription>
        </Alert>
      )}

      <div className="asis-form-grid">
        <div>
          <Select value={sourceCourseId} onValueChange={handleSelectSource}>
            <SelectTrigger><SelectValue placeholder="Curso origen…" /></SelectTrigger>
            <SelectContent>
              {moodleCourses.map((c) => (
                <SelectItem key={c.id} value={String(c.id)}>{c.shortname} — {c.fullname}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <label className="asis-checkbox-label">
          <input type="checkbox" checked={sendWelcome} onChange={(e) => setSendWelcome(e.target.checked)} />
          Enviar mensaje de bienvenida
        </label>
      </div>

      {loading ? (
        <p className="empty">Cargando alumnos…</p>
      ) : users.length > 0 ? (
        <div className="asis-user-list">
          {users.map((u) => {
            // Ya inscrito en el curso destino: checkbox deshabilitado para no duplicar matrícula
            const alreadyEnrolled = destEnrolledIds.has(u.id);
            return (
              <label
                key={u.id}
                className={`asis-checkbox-label${alreadyEnrolled ? ' asis-checkbox-label-disabled' : ''}`}
              >
                <input
                  type="checkbox"
                  checked={selected.has(u.id)}
                  disabled={alreadyEnrolled}
                  onChange={() => toggle(u.id)}
                />
                {u.fullname} <span className="asis-user-email">{u.email}</span>
                {alreadyEnrolled && <span className="asis-badge-muted">Ya inscrito</span>}
              </label>
            );
          })}
        </div>
      ) : sourceCourseId ? (
        <p className="empty">Este curso no tiene alumnos inscritos.</p>
      ) : null}

      <div className="asis-form-actions">
        <Button type="button" disabled={selected.size === 0} onClick={handleSubmit}>
          Inscribir {selected.size > 0 ? `(${selected.size})` : ''}
        </Button>
      </div>
    </div>
  );
}
