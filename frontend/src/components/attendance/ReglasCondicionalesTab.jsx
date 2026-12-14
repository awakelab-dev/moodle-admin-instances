// Inscripción condicional: lista las reglas `enrol_courseapproval` del curso
// (datos en vivo de Moodle, no hay tabla propia — igual que el original) y
// permite crear/borrar, con herencia de grupos automática al crear. Pensado
// para vivir como pestaña dentro de la vista de detalle del curso (no como
// modal).
import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { getAttendanceMoodleCourses, getAttendanceConditionalRules, createAttendanceConditionalRule, deleteAttendanceConditionalRule } from '../../api';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '@/components/ui/select';

export default function ReglasCondicionalesTab({ course }) {
  const [moodleCourses, setMoodleCourses] = useState([]);
  const [rules, setRules] = useState([]);
  const [sourceCourseId, setSourceCourseId] = useState('');
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    load();
  }, [course.id]);

  function flash(text, type = 'success') {
    setMsg({ text, type });
    setTimeout(() => setMsg(null), 5000);
  }

  async function load() {
    try {
      const [cs, rs] = await Promise.all([
        getAttendanceMoodleCourses(course.platformId),
        getAttendanceConditionalRules(course.platformId, course.moodleCourseId),
      ]);
      setMoodleCourses(cs);
      setRules(rs);
    } catch (err) {
      flash(err.message, 'error');
    }
  }

  async function handleCreate() {
    if (!sourceCourseId) return;
    try {
      await createAttendanceConditionalRule(course.platformId, {
        courseId: course.moodleCourseId,
        sourceCourseId: Number(sourceCourseId),
      });
      flash('Regla creada');
      setSourceCourseId('');
      load();
    } catch (err) {
      flash(err.message, 'error');
    }
  }

  async function handleDelete(instanceId) {
    try {
      await deleteAttendanceConditionalRule(course.platformId, instanceId);
      flash('Regla eliminada');
      load();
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

      <p className="panel-description">
        Requiere el plugin <code>enrol_courseapproval</code> instalado en esta plataforma Moodle.
      </p>

      <div className="asis-form-actions">
        <Select value={sourceCourseId} onValueChange={setSourceCourseId}>
          <SelectTrigger className="w-80"><SelectValue placeholder="Curso origen…" /></SelectTrigger>
          <SelectContent>
            {moodleCourses.map((c) => (
              <SelectItem key={c.id} value={String(c.id)}>{c.shortname} — {c.fullname}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button type="button" disabled={!sourceCourseId} onClick={handleCreate}>Añadir regla</Button>
      </div>

      <div className="asis-group-rules-list">
        {rules.map((r) => (
          <div key={r.id} className="asis-group-rule-row">
            <span>Curso origen: {r.sourcecourseid} · Rol: {r.roleid}</span>
            <Button type="button" size="sm" variant="destructive" onClick={() => handleDelete(r.id)}>
              <Trash2 size={14} />
            </Button>
          </div>
        ))}
        {rules.length === 0 && <p className="empty">Sin reglas condicionales para este curso.</p>}
      </div>
    </div>
  );
}
