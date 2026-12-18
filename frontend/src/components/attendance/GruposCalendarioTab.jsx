// Reglas de asistencia por grupo (fechas, horario, minutos objetivo,
// umbral, festivos). Asociadas por `moodleGroupId` (cambio intencionado
// respecto a la app original, que asociaba por nombre de grupo): aquí se
// listan los grupos reales de Moodle y se edita la regla de cada uno por
// su id. Pensado para vivir como pestaña dentro de la vista de detalle
// del curso (no como modal).
import { useEffect, useState } from 'react';
import { Trash2, CalendarDays } from 'lucide-react';
import {
  getAttendanceMoodleGroups,
  getAttendanceGroupRules,
  upsertAttendanceGroupRule,
  deleteAttendanceGroupRule,
} from '../../api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';
import HolidayCalendar from './HolidayCalendar';
import ConfirmDialog from '../ConfirmDialog';

// Regla por defecto para un grupo de Moodle sin regla guardada todavía
function emptyRule(group) {
  return {
    moodleGroupId: group.id,
    groupName: group.name,
    startDate: '',
    endDate: '',
    scheduleTime: '09:00 - 14:00',
    holidays: [],
    minMinutesPerDay: 170,
    globalAttendancePercent: 80,
  };
}

export default function GruposCalendarioTab({ course, isWriter = true }) {
  const [groups, setGroups] = useState([]);
  const [rulesByGroupId, setRulesByGroupId] = useState({});
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState(null);
  const [calendarOpenFor, setCalendarOpenFor] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);

  useEffect(() => {
    load();
  }, [course.id]);

  // Muestra un aviso temporal (éxito o error) que desaparece solo
  function flash(text, type = 'success') {
    setMsg({ text, type });
    setTimeout(() => setMsg(null), 4000);
  }

  // Trae grupos reales de Moodle y las reglas guardadas, y las empareja por moodleGroupId
  async function load() {
    setLoading(true);
    try {
      const [groupList, ruleList] = await Promise.all([
        getAttendanceMoodleGroups(course.id),
        getAttendanceGroupRules(course.id),
      ]);
      setGroups(groupList);
      const byId = {};
      for (const g of groupList) {
        const existing = ruleList.find((r) => r.moodleGroupId === g.id);
        byId[g.id] = existing
          ? {
              ...existing,
              // Las fechas llegan como timestamp ISO completo; se recortan a yyyy-mm-dd para el <input type="date">
              startDate: existing.startDate.slice(0, 10),
              endDate: existing.endDate.slice(0, 10),
              holidays: existing.holidays || [],
            }
          : emptyRule(g);
      }
      setRulesByGroupId(byId);
    } catch (err) {
      flash(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  // Actualiza un campo del formulario de regla de un grupo concreto
  function updateField(groupId, field, value) {
    setRulesByGroupId((prev) => ({ ...prev, [groupId]: { ...prev[groupId], [field]: value } }));
  }

  // Marca/desmarca una fecha como festivo dentro de la regla de un grupo
  function toggleHoliday(groupId, dateStr) {
    setRulesByGroupId((prev) => {
      const current = prev[groupId].holidays || [];
      const next = current.includes(dateStr) ? current.filter((d) => d !== dateStr) : [...current, dateStr];
      return { ...prev, [groupId]: { ...prev[groupId], holidays: next } };
    });
  }

  // Abre/cierra el calendario de festivos; exige rango de fechas ya definido
  function handleToggleCalendar(groupId, rule) {
    if (calendarOpenFor === groupId) {
      setCalendarOpenFor(null);
      return;
    }
    if (!rule.startDate || !rule.endDate) {
      flash('Establece fecha inicio y fecha fin antes de configurar festivos.', 'error');
      return;
    }
    setCalendarOpenFor(groupId);
  }

  // Guarda (crea o actualiza) la regla de asistencia de un grupo
  async function handleSave(groupId) {
    const rule = rulesByGroupId[groupId];
    try {
      await upsertAttendanceGroupRule(course.id, {
        moodleGroupId: rule.moodleGroupId,
        groupName: rule.groupName,
        startDate: rule.startDate,
        endDate: rule.endDate,
        scheduleTime: rule.scheduleTime,
        holidays: rule.holidays || [],
        minMinutesPerDay: Number(rule.minMinutesPerDay),
        globalAttendancePercent: Number(rule.globalAttendancePercent),
      });
      flash(`Regla de "${rule.groupName}" guardada`);
      load();
    } catch (err) {
      flash(err.message, 'error');
    }
  }

  // Borra la regla de asistencia de un grupo tras confirmación
  async function handleDelete(groupId) {
    try {
      await deleteAttendanceGroupRule(course.id, groupId);
      flash('Regla eliminada');
      load();
    } catch (err) {
      flash(err.message, 'error');
    } finally {
      setDeleteTarget(null);
    }
  }

  return (
    <div className="section-stack">
      {msg && (
        <Alert variant={msg.type === 'error' ? 'destructive' : 'default'}>
          <AlertDescription>{msg.text}</AlertDescription>
        </Alert>
      )}

      {loading ? (
        <p className="empty">Cargando grupos de Moodle…</p>
      ) : groups.length === 0 ? (
        <p className="empty">Este curso no tiene grupos en Moodle.</p>
      ) : (
        <div className="asis-group-rules-list">
          {groups.map((g) => {
            const rule = rulesByGroupId[g.id] || emptyRule(g);
            return (
              <div key={g.id} className="asis-group-rule-row">
                <h4 className="asis-group-rule-name">{g.name}</h4>
                <div className="asis-form-grid">
                  <div>
                    <Label>Fecha inicio</Label>
                    <Input type="date" disabled={!isWriter} value={rule.startDate} onChange={(e) => updateField(g.id, 'startDate', e.target.value)} />
                  </div>
                  <div>
                    <Label>Fecha fin</Label>
                    <Input type="date" disabled={!isWriter} value={rule.endDate} onChange={(e) => updateField(g.id, 'endDate', e.target.value)} />
                  </div>
                  <div>
                    <Label>Horario (ej. 09:00 - 14:00)</Label>
                    <Input disabled={!isWriter} value={rule.scheduleTime} onChange={(e) => updateField(g.id, 'scheduleTime', e.target.value)} />
                  </div>
                  <div>
                    <Label>Minutos objetivo/día</Label>
                    <Input type="number" disabled={!isWriter} value={rule.minMinutesPerDay} onChange={(e) => updateField(g.id, 'minMinutesPerDay', e.target.value)} />
                  </div>
                  <div>
                    <Label>Umbral de asistencia (%)</Label>
                    <Input type="number" disabled={!isWriter} value={rule.globalAttendancePercent} onChange={(e) => updateField(g.id, 'globalAttendancePercent', e.target.value)} />
                  </div>
                  <div>
                    <Label>Festivos</Label>
                    <Button type="button" variant="outline" size="sm" disabled={!isWriter} onClick={() => handleToggleCalendar(g.id, rule)}>
                      <CalendarDays size={14} /> {rule.holidays.length > 0 ? `${rule.holidays.length} festivo(s) marcado(s)` : 'Configurar festivos'}
                    </Button>
                  </div>
                </div>
                {calendarOpenFor === g.id && (
                  <HolidayCalendar
                    startDate={rule.startDate}
                    endDate={rule.endDate}
                    holidays={rule.holidays}
                    onToggle={(dateStr) => toggleHoliday(g.id, dateStr)}
                  />
                )}
                {/* attendance_user solo consulta: guardar/eliminar reglas requiere rol admin/attendance_admin */}
                {isWriter && (
                  <div className="asis-form-actions">
                    {rule.id && (
                      <Button type="button" size="sm" variant="destructive" onClick={() => setDeleteTarget(g)}>
                        <Trash2 size={14} /> Eliminar regla
                      </Button>
                    )}
                    <Button type="button" size="sm" onClick={() => handleSave(g.id)}>Guardar</Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      <ConfirmDialog
        open={!!deleteTarget}
        title="Eliminar regla"
        message={`¿Eliminar la regla de asistencia de "${deleteTarget?.name}"?`}
        onConfirm={() => handleDelete(deleteTarget.id)}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
