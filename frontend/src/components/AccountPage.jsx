// Página "Mi cuenta": disponible para cualquier usuario autenticado
// (cualquier rol), permite cambiar la propia contraseña sin pasar por un
// superadmin. Distinto de UsersPage (admin-only, resetea la contraseña de
// cualquier usuario): aquí hace falta conocer la contraseña actual.
import { useState } from 'react';
import { changeOwnPassword } from '../api';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';

const EMPTY_FORM = { currentPassword: '', newPassword: '', confirmPassword: '' };

export default function AccountPage({ currentUser }) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState(null);

  function flash(type, text) {
    setMsg({ type, text });
  }

  // Valida localmente antes de llamar a la API (evita un viaje de red inútil)
  async function handleSubmit(e) {
    e.preventDefault();
    setMsg(null);

    if (form.newPassword.length < 8) {
      flash('error', 'La nueva contraseña debe tener al menos 8 caracteres.');
      return;
    }
    if (form.newPassword !== form.confirmPassword) {
      flash('error', 'La confirmación no coincide con la nueva contraseña.');
      return;
    }

    setSaving(true);
    try {
      await changeOwnPassword(form.currentPassword, form.newPassword);
      setForm(EMPTY_FORM);
      flash('success', 'Contraseña actualizada correctamente.');
    } catch (err) {
      flash('error', err?.message || 'No se pudo cambiar la contraseña.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="section-stack">
      <div className="config-header">
        <div>
          <p className="eyebrow">Configuración</p>
          <h2 className="card-title section-title">Mi cuenta</h2>
          <p className="panel-description">
            Sesión de {currentUser?.displayName || currentUser?.username}
            {currentUser?.username ? ` (${currentUser.username})` : ''}.
          </p>
        </div>
      </div>

      <Card className="p-6 max-w-md">
        <h3 className="card-title mb-4">Cambiar contraseña</h3>

        {msg && (
          <Alert variant={msg.type === 'error' ? 'destructive' : 'default'} className="mb-4">
            <AlertDescription>{msg.text}</AlertDescription>
          </Alert>
        )}

        <form onSubmit={handleSubmit} className="grid gap-4">
          <div className="grid gap-1.5">
            <Label>Contraseña actual</Label>
            <Input
              type="password"
              autoComplete="current-password"
              value={form.currentPassword}
              onChange={(e) => setForm({ ...form, currentPassword: e.target.value })}
              required
            />
          </div>
          <div className="grid gap-1.5">
            <Label>Nueva contraseña</Label>
            <Input
              type="password"
              placeholder="Mínimo 8 caracteres"
              autoComplete="new-password"
              value={form.newPassword}
              onChange={(e) => setForm({ ...form, newPassword: e.target.value })}
              required
            />
          </div>
          <div className="grid gap-1.5">
            <Label>Confirmar nueva contraseña</Label>
            <Input
              type="password"
              autoComplete="new-password"
              value={form.confirmPassword}
              onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })}
              required
            />
          </div>
          <Button type="submit" disabled={saving}>
            {saving ? 'Guardando…' : 'Guardar contraseña'}
          </Button>
        </form>
      </Card>
    </div>
  );
}
