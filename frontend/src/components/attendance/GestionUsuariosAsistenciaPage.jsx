// Asignación de itinerarios a cuentas "attendance_user" (solo lo usan admin
// y attendance_admin). Vive dentro de Control Asistencia porque
// attendance_admin no tiene acceso a Configuración → Usuarios (esa pantalla
// es admin-only y gestiona todo el sistema de usuarios); aquí solo se
// reparten itinerarios, no se crean ni editan cuentas.
import { useEffect, useState } from 'react';
import { getAttendanceUsers, getAttendanceItineraries, getAttendanceUserItineraryAccess, setAttendanceUserItineraryAccess } from '../../api';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';

export default function GestionUsuariosAsistenciaPage() {
  const [users, setUsers] = useState([]);
  const [itineraries, setItineraries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState(null);
  const [selectedUserId, setSelectedUserId] = useState(null);
  const [selectedItineraryIds, setSelectedItineraryIds] = useState([]);
  const [saving, setSaving] = useState(false);

  // Carga inicial de usuarios e itinerarios
  useEffect(() => {
    load();
  }, []);

  // Muestra un aviso temporal (éxito o error) que desaparece solo
  function flash(text, type = 'success') {
    setMsg({ text, type });
    setTimeout(() => setMsg(null), 4000);
  }

  // Trae en paralelo la lista de cuentas "usuario" y los itinerarios disponibles
  async function load() {
    setLoading(true);
    try {
      const [userList, itineraryList] = await Promise.all([getAttendanceUsers(), getAttendanceItineraries()]);
      setUsers(userList);
      setItineraries(itineraryList);
    } catch (err) {
      flash(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  // Selecciona un usuario y carga los itinerarios que ya tiene asignados
  async function openUser(user) {
    setSelectedUserId(user.id);
    try {
      const itineraryIds = await getAttendanceUserItineraryAccess(user.id);
      setSelectedItineraryIds(itineraryIds);
    } catch (err) {
      flash(err.message, 'error');
    }
  }

  // Marca/desmarca un itinerario en la selección local (aún no persistida)
  function toggleItinerary(itineraryId) {
    setSelectedItineraryIds((prev) =>
      prev.includes(itineraryId) ? prev.filter((id) => id !== itineraryId) : [...prev, itineraryId]
    );
  }

  // Persiste la lista de itinerarios visibles para el usuario seleccionado
  async function handleSave() {
    setSaving(true);
    try {
      await setAttendanceUserItineraryAccess(selectedUserId, selectedItineraryIds);
      flash('Itinerarios asignados.');
    } catch (err) {
      flash(err.message, 'error');
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <p className="empty">Cargando usuarios…</p>;

  return (
    <div className="section-stack">
      <div className="config-header">
        <div>
          <p className="eyebrow">Control Asistencia</p>
          <h2 className="card-title section-title">Gestión de usuarios</h2>
          <p className="panel-description">
            Qué itinerarios puede ver cada cuenta de Control Asistencia con rol "usuario". Las
            cuentas en sí (alta, contraseña, baja) se crean desde Configuración → Usuarios.
          </p>
        </div>
      </div>

      {msg && (
        <Alert variant={msg.type === 'error' ? 'destructive' : 'default'}>
          <AlertDescription>{msg.text}</AlertDescription>
        </Alert>
      )}

      {!users.length ? (
        <p className="empty">
          No hay ninguna cuenta con rol "Control Asistencia · usuario" todavía. Créala desde
          Configuración → Usuarios.
        </p>
      ) : (
        <div className="asis-usuarios-layout">
          <div className="asis-usuarios-list">
            {users.map((u) => (
              <button
                key={u.id}
                type="button"
                className={`cs-role-chip ${selectedUserId === u.id ? 'active' : ''}`}
                onClick={() => openUser(u)}
              >
                {u.displayName} (@{u.username})
              </button>
            ))}
          </div>

          {selectedUserId && (
            <Card className="p-4 asis-form-card">
              <h3 className="card-title" style={{ marginBottom: '0.75rem' }}>
                Itinerarios asignados
              </h3>
              {!itineraries.length ? (
                <p className="empty">No hay itinerarios registrados todavía.</p>
              ) : (
                <div className="cs-role-filter" style={{ flexWrap: 'wrap' }}>
                  {itineraries.map((it) => (
                    <button
                      key={it.id}
                      type="button"
                      className={`cs-role-chip ${selectedItineraryIds.includes(it.id) ? 'active' : ''}`}
                      onClick={() => toggleItinerary(it.id)}
                    >
                      {it.name} ({it._count?.courses ?? 0})
                    </button>
                  ))}
                </div>
              )}
              <div className="asis-form-actions" style={{ marginTop: '1rem' }}>
                <Button type="button" disabled={saving} onClick={handleSave}>
                  {saving ? 'Guardando…' : 'Guardar asignación'}
                </Button>
              </div>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
