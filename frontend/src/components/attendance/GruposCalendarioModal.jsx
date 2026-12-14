// Modal de reglas de asistencia por grupo (fechas, horario, minutos
// objetivo, umbral, festivos). Asociadas por `moodleGroupId` (cambio
// intencionado respecto a la app original, que asociaba por nombre de
// grupo): aquí se listan los grupos reales de Moodle y se edita la regla
// de cada uno por su id.
import { useEffect, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import {
  getAttendanceMoodleGroups,
  getAttendanceGroupRules,
  upsertAttendanceGroupRule,
  deleteAttendanceGroupRule,
} from '../../api';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';

function emptyRule(group) {
  return {
    moodleGroupId: group.id,
    groupName: group.name,
    startDate: '',
    endDate: '',
    scheduleTime: '09:00 - 14:00',
    holidays: '',
    minMinutesPerDay: 170,
    globalAttendancePercent: 80,
  };
}

export default function GruposCalendarioModal({ course, onClose }) {
  const [groups, setGroups] = useState([]);
  const [rulesByGroupId, setRulesByGroupId] = useState({});
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    load();
  }, []);

  function flash(text, type = 'success') {
    setMsg({ text, type });
    setTimeout(() => setMsg(null), 4000);
  }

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
              startDate: existing.startDate.slice(0, 10),
              endDate: existing.endDate.slice(0, 10),
              holidays: (existing.holidays || []).join(', '),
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

  function updateField(groupId, field, value) {
    setRulesByGroupId((prev) => ({ ...prev, [groupId]: { ...prev[groupId], [field]: value } }));
  }

  async function handleSave(groupId) {
    const rule = rulesByGroupId[groupId];
    try {
      await upsertAttendanceGroupRule(course.id, {
        moodleGroupId: rule.moodleGroupId,
        groupName: rule.groupName,
        startDate: rule.startDate,
        endDate: rule.endDate,
        scheduleTime: rule.scheduleTime,
        holidays: rule.holidays ? rule.holidays.split(',').map((s) => s.trim()).filter(Boolean) : [],
        minMinutesPerDay: Number(rule.minMinutesPerDay),
        globalAttendancePercent: Number(rule.globalAttendancePercent),
      });
      flash(`Regla de "${rule.groupName}" guardada`);
      load();
    } catch (err) {
      flash(err.message, 'error');
    }
  }

  async function handleDelete(groupId) {
    try {
      await deleteAttendanceGroupRule(course.id, groupId);
      flash('Regla eliminada');
      load();
    } catch (err) {
      flash(err.message, 'error');
    }
  }

  return (
    <div className="confirm-dialog-overlay" onClick={onClose}>
      <Card className="asis-modal-card p-4" onClick={(e) => e.stopPropagation()}>
        <div className="asis-modal-header">
          <h3 className="card-title">Grupos y calendario — {course.fullname}</h3>
          <Button type="button" size="sm" variant="outline" onClick={onClose}><X size={14} /></Button>
        </div>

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
                      <Input type="date" value={rule.startDate} onChange={(e) => updateField(g.id, 'startDate', e.target.value)} />
                    </div>
                    <div>
                      <Label>Fecha fin</Label>
                      <Input type="date" value={rule.endDate} onChange={(e) => updateField(g.id, 'endDate', e.target.value)} />
                    </div>
                    <div>
                      <Label>Horario (ej. 09:00 - 14:00)</Label>
                      <Input value={rule.scheduleTime} onChange={(e) => updateField(g.id, 'scheduleTime', e.target.value)} />
                    </div>
                    <div>
                      <Label>Minutos objetivo/día</Label>
                      <Input type="number" value={rule.minMinutesPerDay} onChange={(e) => updateField(g.id, 'minMinutesPerDay', e.target.value)} />
                    </div>
                    <div>
                      <Label>Umbral de asistencia (%)</Label>
                      <Input type="number" value={rule.globalAttendancePercent} onChange={(e) => updateField(g.id, 'globalAttendancePercent', e.target.value)} />
                    </div>
                    <div>
                      <Label>Festivos (YYYY-MM-DD, separados por coma)</Label>
                      <Input value={rule.holidays} onChange={(e) => updateField(g.id, 'holidays', e.target.value)} />
                    </div>
                  </div>
                  <div className="asis-form-actions">
                    {rule.id && (
                      <Button type="button" size="sm" variant="destructive" onClick={() => handleDelete(g.id)}>
                        <Trash2 size={14} /> Eliminar regla
                      </Button>
                    )}
                    <Button type="button" size="sm" onClick={() => handleSave(g.id)}>Guardar</Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
