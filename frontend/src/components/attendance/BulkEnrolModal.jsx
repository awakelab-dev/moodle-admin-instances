// Inscripción masiva: elegir curso origen (de la misma plataforma del curso
// de asistencia), listar sus alumnos, seleccionar y matricular en el curso
// destino (el propio `course`), con herencia de grupos y mensaje de
// bienvenida opcionales.
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { getAttendanceMoodleCourses, getAttendanceEnrolledUsers, bulkEnrolAttendance } from '../../api';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '@/components/ui/select';

export default function BulkEnrolModal({ course, onClose }) {
  const [moodleCourses, setMoodleCourses] = useState([]);
  const [sourceCourseId, setSourceCourseId] = useState('');
  const [users, setUsers] = useState([]);
  const [selected, setSelected] = useState(new Set());
  const [sendWelcome, setSendWelcome] = useState(true);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    getAttendanceMoodleCourses(course.platformId).then(setMoodleCourses).catch((err) => flash(err.message, 'error'));
  }, []);

  function flash(text, type = 'success') {
    setMsg({ text, type });
    setTimeout(() => setMsg(null), 5000);
  }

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

  function toggle(id) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleSubmit() {
    if (selected.size === 0) return;
    try {
      const result = await bulkEnrolAttendance(course.platformId, {
        destCourseId: course.moodleCourseId,
        userIds: Array.from(selected),
        sourceCourseId: Number(sourceCourseId) || undefined,
        sendWelcomeMessage: sendWelcome,
      });
      flash(`Inscritos: ${result.success}, ya estaban: ${result.skipped}`);
      setSelected(new Set());
    } catch (err) {
      flash(err.message, 'error');
    }
  }

  return (
    <div className="confirm-dialog-overlay" onClick={onClose}>
      <Card className="asis-modal-card p-4" onClick={(e) => e.stopPropagation()}>
        <div className="asis-modal-header">
          <h3 className="card-title">Inscripción masiva — {course.fullname}</h3>
          <Button type="button" size="sm" variant="outline" onClick={onClose}><X size={14} /></Button>
        </div>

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
            {users.map((u) => (
              <label key={u.id} className="asis-checkbox-label">
                <input type="checkbox" checked={selected.has(u.id)} onChange={() => toggle(u.id)} />
                {u.fullname} <span className="asis-user-email">{u.email}</span>
              </label>
            ))}
          </div>
        ) : sourceCourseId ? (
          <p className="empty">Este curso no tiene alumnos inscritos.</p>
        ) : null}

        <div className="asis-form-actions">
          <Button type="button" disabled={selected.size === 0} onClick={handleSubmit}>
            Inscribir {selected.size > 0 ? `(${selected.size})` : ''}
          </Button>
        </div>
      </Card>
    </div>
  );
}
