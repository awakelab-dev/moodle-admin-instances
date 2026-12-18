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
  const [pluginAvailable, setPluginAvailable] = useState(true);

  useEffect(() => {
    load();
  }, [course.id]);

  // Muestra un aviso temporal (éxito o error) que desaparece solo
  function flash(text, type = 'success') {
    setMsg({ text, type });
    setTimeout(() => setMsg(null), 5000);
  }

  // Un 400 de este endpoint significa que Moodle no reconoce
  // enrol_courseapproval_get_instances: el plugin no está instalado en esta
  // plataforma (o el token no tiene permiso), no un fallo de red.
  function isPluginMissingError(err) {
    return err.status === 400;
  }

  // Trae cursos de la plataforma (para el selector de origen) y las reglas condicionales vigentes
  async function load() {
    try {
      const cs = await getAttendanceMoodleCourses(course.platformId);
      setMoodleCourses(cs);
    } catch (err) {
      flash(err.message, 'error');
    }
    try {
      const rs = await getAttendanceConditionalRules(course.platformId, course.moodleCourseId);
      setRules(rs);
      setPluginAvailable(true);
    } catch (err) {
      setRules([]);
      if (isPluginMissingError(err)) {
        setPluginAvailable(false);
      } else {
        flash(err.message, 'error');
      }
    }
  }

  // Crea una regla de inscripción condicional usando el curso origen elegido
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

  // Elimina una regla condicional por su id de instancia en Moodle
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

      {pluginAvailable ? (
        <p className="panel-description">
          Requiere el plugin <code>enrol_courseapproval</code> instalado en esta plataforma Moodle.
        </p>
      ) : (
        <Alert variant="destructive">
          <AlertDescription>
            El plugin <code>enrol_courseapproval</code> no está instalado en esta plataforma Moodle (o el token no
            tiene permiso para usarlo). No se pueden crear ni ver reglas condicionales hasta que se instale.
          </AlertDescription>
        </Alert>
      )}

      <div className="asis-form-actions">
        <Select value={sourceCourseId} onValueChange={setSourceCourseId} disabled={!pluginAvailable}>
          <SelectTrigger className="w-80"><SelectValue placeholder="Curso origen…" /></SelectTrigger>
          <SelectContent>
            {moodleCourses.map((c) => (
              <SelectItem key={c.id} value={String(c.id)}>{c.shortname} — {c.fullname}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button type="button" disabled={!sourceCourseId || !pluginAvailable} onClick={handleCreate}>Añadir regla</Button>
      </div>

      {pluginAvailable && (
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
      )}
    </div>
  );
}
