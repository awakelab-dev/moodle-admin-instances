import { useState, useEffect, useRef } from 'react';
import {
  getPlatforms,
  addPlatform,
  updatePlatform,
  deletePlatform,
  testPlatform,
  triggerPlatformSync,
  cancelSync,
  getSyncStatus,
  invalidateCache,
  getHostingPlans,
  syncInfraDbSize,
} from '../api';
import { downloadXlsx } from '@/lib/excel';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { formatPlatformDisplayName } from '@/lib/utils';
import { formatCurrency, formatCurrencyPrecise } from '@/lib/formatters';
import ConfirmDialog from './ConfirmDialog';

const EMPTY_FORM = {
  name: '',
  url: '',
  token: '',
  attendanceToken: '',
  provider: '',
  cif: '',
  clientName: '',
  hostingPlanKey: '',
  estimatedDbGb: '',
  auroraDatabaseName: '',
};

// Valor especial del Select de plan para "sin plan asignado" — igual razón
// que ALL_PROVIDERS más abajo (Radix no admite value="" en un SelectItem).
const NO_PLAN = '__none__';

// Valor especial del filtro de proveedor para "todas, incluidas las que no
// tienen proveedor asignado" — distinto de un string vacío real, que
// Radix Select no admite como value de un SelectItem.
const ALL_PROVIDERS = '__all__';

// Símbolo visual (✓/✗/•) para cada ítem del detalle de test de conexión
function getCheckPrefix(status) {
  if (status === 'ok') return '✓';
  if (status === 'error') return '✗';
  return '•';
}

// Lista de checks de un test de conexión (permisos/funciones de Web Service)
function renderCheckList(title, checks = []) {
  if (!Array.isArray(checks) || checks.length === 0) return null;

  return (
    <div className="test-detail-group">
      <div className="test-detail-title">{title}</div>
      <ul className="test-detail-list">
        {checks.map((check) => (
          <li
            key={`${title}-${check.wsfunction}`}
            className={`test-detail-item test-detail-${check.status}`}
          >
            <span className="test-detail-prefix">{getCheckPrefix(check.status)}</span>
            <span>
              <strong>{check.label}</strong> — <span className="mono">{check.wsfunction}</span>
              {check.message && check.message !== 'OK' ? `: ${check.message}` : ''}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Etiqueta legible de la fecha de última sincronización, o aviso si nunca se sincronizó
function formatLastSync(value) {
  if (!value) return 'Nunca sincronizada';

  try {
    return `Última sincronización: ${new Intl.DateTimeFormat('es-CL', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(value))}`;
  } catch {
    return 'Nunca sincronizada';
  }
}

// Exporta la tabla de Administración (CIF/Cliente/Plataforma/Plan/Precio) a
// un .xlsx real — misma columna que se ve en las tarjetas, para que alguien
// pueda llevársela fuera del dashboard (p. ej. a contabilidad).
async function exportPlatformsToExcel(platforms, hostingPlans) {
  const planByKey = new Map(hostingPlans.map((p) => [p.key, p]));
  await downloadXlsx({
    filename: `plataformas-${new Date().toISOString().slice(0, 10)}.xlsx`,
    sheetName: 'Plataformas',
    columns: [
      { header: 'CIF', key: 'cif', width: 16 },
      { header: 'Cliente', key: 'clientName', width: 36 },
      { header: 'Plataforma', key: 'name', width: 28 },
      { header: 'URL', key: 'url', width: 36 },
      { header: 'Proveedor', key: 'provider', width: 14 },
      { header: 'Plan', key: 'plan', width: 16 },
      { header: 'GB incluidos', key: 'diskGb', width: 12 },
      { header: 'Precio sin IPC', key: 'priceWithoutIpc', width: 16 },
      { header: 'Precio con IPC', key: 'priceWithIpc', width: 16 },
    ],
    rows: platforms.map((p) => {
      const plan = planByKey.get(p.hostingPlanKey);
      return {
        cif: p.cif || '',
        clientName: p.clientName || '',
        name: formatPlatformDisplayName(p.name),
        url: p.url,
        provider: p.provider || '',
        plan: plan?.name || '',
        diskGb: plan?.diskGb ?? '',
        priceWithoutIpc: plan?.priceWithoutIpc ?? '',
        priceWithIpc: plan?.priceWithIpc ?? '',
      };
    }),
  });
}

// Tiempo transcurrido de una sincronización en curso, en formato "Xm Ys"
function formatElapsed(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes > 0 ? `${minutes}m ${String(seconds).padStart(2, '0')}s` : `${seconds}s`;
}

// Página "Configuración": alta/edición/baja de plataformas Moodle, prueba de
// conexión con cada una (test de permisos del Web Service) y disparo de
// sincronizaciones manuales, con seguimiento en vivo del progreso de la
// sincronización en curso (propia o iniciada desde otra sesión/pestaña).
export default function ConfigPage() {
  const [platforms, setPlatforms] = useState([]);
  const [hostingPlans, setHostingPlans] = useState([]);
  const [providerFilter, setProviderFilter] = useState(ALL_PROVIDERS);
  const [form, setForm] = useState(EMPTY_FORM);
  const [editingId, setEditingId] = useState(null); // null = adding, number = editing
  const [showForm, setShowForm] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState(null);
  const [testResults, setTestResults] = useState({});
  const [toggleLoading, setToggleLoading] = useState({});
  const [syncLoading, setSyncLoading] = useState({});
  const [syncStartedAt, setSyncStartedAt] = useState({});
  const [syncProgress, setSyncProgress] = useState({});
  const [cancelingSync, setCancelingSync] = useState(false);
  const [dbSizeSyncing, setDbSizeSyncing] = useState(false);
  const [dbSizeMsg, setDbSizeMsg] = useState(null);
  const [nowMs, setNowMs] = useState(Date.now());
  const platformsRef = useRef([]);
  const trackedSyncIdsRef = useRef(new Set());
  // Cada sincronización que termina llama a load() para refrescar la lista.
  // Si se sincronizan dos plataformas seguidas, puede haber dos load() en
  // vuelo a la vez — sin esto, si la petición más antigua responde más
  // tarde que la más nueva (orden de red no garantizado), su resultado
  // (más viejo) sobrescribe el más reciente y la plataforma recién
  // sincronizada "desaparece"/vuelve a su estado anterior. Solo se aplica
  // la respuesta si sigue siendo la última petición pedida.
  const loadRequestIdRef = useRef(0);

  // Refresca el reloj cada segundo solo mientras haya alguna sync en curso (para el cronómetro)
  useEffect(() => {
    if (!Object.values(syncLoading).some(Boolean)) return undefined;
    const intervalId = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(intervalId);
  }, [syncLoading]);

  // Carga la lista de plataformas desde la API
  async function load() {
    const requestId = ++loadRequestIdRef.current;
    try {
      const data = await getPlatforms();
      // Descarta la respuesta si mientras tanto se pidió un load() más
      // nuevo (p. ej. por otra sincronización terminando casi a la vez) —
      // solo la última petición en vuelo puede actualizar el estado.
      if (requestId !== loadRequestIdRef.current) return platformsRef.current;
      setPlatforms(data);
      platformsRef.current = data;
      return data;
    } catch {
      // Un fallo puntual de red no debe vaciar la lista ya cargada — se
      // deja el estado anterior tal cual en vez de mostrar "sin
      // plataformas" por un error transitorio.
      return platformsRef.current;
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    getHostingPlans()
      .then(setHostingPlans)
      .catch(() => setHostingPlans([]));
  }, []);

  // Vigía continuo: en cualquier momento (no solo al entrar a la página) que
  // haya una sincronización en curso —la hayas lanzado tú o no, esté su
  // tarjeta a la vista o no— la reenganchamos a la barra de progreso de esa
  // plataforma en concreto, para que nunca parezca "salida de la nada".
  useEffect(() => {
    let cancelled = false;

    async function poll() {
      try {
        const status = await getSyncStatus();
        if (cancelled) return;
        if (status?.status !== 'running' || !status.platform_id) return;

        const platform = platformsRef.current.find((item) => item.id === status.platform_id);
        if (!platform) return;

        const startedAtMs = status.started_at ? new Date(status.started_at).getTime() : Date.now();
        trackSyncOnce(platform, startedAtMs);
      } catch {
        // ignorar errores de sondeo, no interrumpir la vista
      }
    }

    poll();
    const intervalId = setInterval(poll, 2500);
    return () => {
      cancelled = true;
      clearInterval(intervalId);
    };
  }, []);

  // Limpia el estado de seguimiento (loading/progreso/cronómetro) de una plataforma
  function finishSyncTracking(platformId) {
    setSyncLoading((prev) => ({ ...prev, [platformId]: false }));
    setSyncStartedAt((prev) => {
      const next = { ...prev };
      delete next[platformId];
      return next;
    });
    setSyncProgress((prev) => {
      const next = { ...prev };
      delete next[platformId];
      return next;
    });
  }

  // Sondea el endpoint de estado de sincronización cada 1.5s hasta que deja
  // de estar "running", actualizando el progreso (porcentaje y paso actual)
  // de la plataforma indicada. Devuelve el estado final (completado/fallido).
  async function pollSyncStatus(platformId) {
    let status;
    do {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      status = await getSyncStatus();
      setSyncProgress((prev) => ({
        ...prev,
        [platformId]: {
          percent:
            status?.items_total > 0
              ? Math.min(100, Math.round((status.items_done / status.items_total) * 100))
              : null,
          step: status?.current_step || null,
        },
      }));
    } while (status?.status === 'running');
    return status;
  }

  // Activa el seguimiento visual (barra de progreso) de la sincronización de
  // una plataforma y espera a que termine vía pollSyncStatus. Al terminar,
  // invalida las cachés de plataformas/cursos y recarga la lista para
  // reflejar los datos recién sincronizados.
  async function trackSync(platform, startedAtMs) {
    setSyncLoading((prev) => ({ ...prev, [platform.id]: true }));
    setSyncStartedAt((prev) => ({ ...prev, [platform.id]: startedAtMs }));
    setSyncProgress((prev) => ({ ...prev, [platform.id]: null }));
    try {
      const status = await pollSyncStatus(platform.id);
      invalidateCache('platforms');
      invalidateCache('courses:');
      await load();
      const lastError = status?.sync_errors?.[status.sync_errors.length - 1];
      if (status?.status === 'failed' && lastError) {
        flash(lastError, 'error');
      } else {
        flash(`"${formatPlatformDisplayName(platform.name)}" sincronizada.`);
      }
    } catch (err) {
      flash(err.message, 'error');
    } finally {
      finishSyncTracking(platform.id);
    }
  }

  // Muestra un mensaje de éxito/error temporal (desaparece solo a los 4s)
  function flash(text, type = 'success') {
    setMsg({ text, type });
    setTimeout(() => setMsg(null), 4000);
  }

  // Abre el formulario vacío para dar de alta una plataforma nueva
  function openAdd() {
    setForm(EMPTY_FORM);
    setEditingId(null);
    setShowForm(true);
    setDbSizeMsg(null);
  }

  // Precarga el formulario con los datos de la plataforma, dejando los tokens
  // en blanco (no se devuelven desde la API por seguridad)
  function openEdit(p) {
    setForm({
      name: p.name,
      url: p.url,
      token: '',
      attendanceToken: '',
      provider: p.provider || '',
      cif: p.cif || '',
      clientName: p.clientName || '',
      hostingPlanKey: p.hostingPlanKey || '',
      estimatedDbGb: p.estimatedDbGb === null || p.estimatedDbGb === undefined ? '' : String(p.estimatedDbGb),
      auroraDatabaseName: p.auroraDatabaseName || '',
    });
    setEditingId(p.id);
    setShowForm(true);
    setDbSizeMsg(null);
  }

  function closeForm() {
    setShowForm(false);
    setForm(EMPTY_FORM);
    setEditingId(null);
  }

  // Lee el tamaño real de la BD de la plataforma en edición desde el reader
  // de Aurora (ver InfraDbSizeService) — solo disponible mientras se edita
  // una plataforma ya existente (necesita su id).
  async function handleSyncDbSize() {
    if (!editingId) return;
    setDbSizeSyncing(true);
    setDbSizeMsg(null);
    try {
      const result = await syncInfraDbSize(editingId);
      // Además del aviso global (flash), se muestra un mensaje justo junto al
      // botón: con 47 plataformas en la lista, el formulario de edición se
      // abre a mitad de la página y el aviso de arriba del todo queda fuera
      // de la vista — este sí es visible sin hacer scroll.
      setDbSizeMsg({ text: `Tamaño real de BD actualizado: ${result.gb} GB.`, type: 'success' });
      flash(`Tamaño real de BD actualizado: ${result.gb} GB.`);
      await load();
    } catch (err) {
      const text = err.message || 'No se pudo leer el tamaño real de la BD.';
      setDbSizeMsg({ text, type: 'error' });
      flash(text, 'error');
    } finally {
      setDbSizeSyncing(false);
    }
  }

  // Alta o edición de plataforma; en edición solo envía los tokens si se rellenaron
  // (campo vacío = mantener el token actual, no borrarlo)
  async function handleSubmit(e) {
    e.preventDefault();
    try {
      if (editingId !== null) {
        const payload = {
          name: form.name,
          url: form.url,
          provider: form.provider.trim(),
          cif: form.cif.trim(),
          clientName: form.clientName.trim(),
          hostingPlanKey: form.hostingPlanKey || null,
          estimatedDbGb: form.estimatedDbGb === '' ? null : Number(form.estimatedDbGb),
          auroraDatabaseName: form.auroraDatabaseName.trim(),
        };

        if (form.token) payload.token = form.token;
        if (form.attendanceToken) payload.attendanceToken = form.attendanceToken;

        await updatePlatform(editingId, payload);
        flash('Plataforma actualizada.');
      } else {
        if (!form.name || !form.url || !form.token) {
          flash('Todos los campos son requeridos.', 'error');
          return;
        }
        if (!form.hostingPlanKey) {
          flash('Elige un plan de hosting — ya no se puede dar de alta una plataforma sin plan.', 'error');
          return;
        }

        await addPlatform({
          ...form,
          hostingPlanKey: form.hostingPlanKey,
        });
        flash('Plataforma agregada.');
      }
      closeForm();
      await load();
    } catch (err) {
      flash(err.message, 'error');
    }
  }

  // Abre el diálogo de confirmación; el borrado real ocurre en confirmDelete
  function handleDelete(p) {
    setDeleteTarget(p);
  }

  async function confirmDelete() {
    const p = deleteTarget;
    if (!p) return;
    setDeleteTarget(null);
    try {
      await deletePlatform(p.id);
      flash(`"${formatPlatformDisplayName(p.name)}" eliminada.`);
      await load();
    } catch (err) {
      flash(err.message, 'error');
    }
  }

  // Prueba de conexión: verifica que el token tiene permisos para las funciones del Web Service
  async function handleTest(p) {
    setTestResults((prev) => ({ ...prev, [p.id]: { loading: true } }));
    try {
      const result = await testPlatform(p.id);
      setTestResults((prev) => ({ ...prev, [p.id]: result }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [p.id]: { success: false, error: err.message },
      }));
    }
  }
  // Evita enganchar el seguimiento (trackSync) más de una vez para la misma
  // plataforma si, por ejemplo, tanto el vigía continuo como handleSyncOne
  // detectan la misma sincronización en curso casi al mismo tiempo.
  function trackSyncOnce(platform, startedAtMs) {
    if (trackedSyncIdsRef.current.has(platform.id)) return;
    trackedSyncIdsRef.current.add(platform.id);
    trackSync(platform, startedAtMs).finally(() => {
      trackedSyncIdsRef.current.delete(platform.id);
    });
  }

  // Solicita cancelar la sincronización global en curso (no es instantáneo)
  async function handleCancelSync() {
    setCancelingSync(true);
    try {
      await cancelSync();
      flash('Cancelación solicitada. Puede tardar unos segundos en detenerse.');
    } catch (err) {
      flash(err.message, 'error');
    } finally {
      setCancelingSync(false);
    }
  }

  // Dispara la sincronización manual de una plataforma. El backend solo
  // permite una sincronización global a la vez: si ya hay una en curso
  // (HTTP 409), se comprueba si es justo la de esta plataforma (para
  // simplemente reenganchar el seguimiento) o de otra distinta (para avisar
  // al usuario que debe esperar).
  async function handleSyncOne(p) {
    try {
      await triggerPlatformSync(p.id);
    } catch (err) {
      if (err.status === 409) {
        // El backend ya tenía una sincronización corriendo — puede ser esta misma
        // plataforma (p.ej. la iniciamos antes de cambiar de pestaña) u otra distinta.
        try {
          const status = await getSyncStatus();
          if (status?.platform_id === p.id) {
            const startedAtMs = status.started_at ? new Date(status.started_at).getTime() : Date.now();
            trackSyncOnce(p, startedAtMs);
            return;
          }
          flash(
            `Ya hay una sincronización en curso${status?.current_platform ? ` (${formatPlatformDisplayName(status.current_platform)})` : ''}. Espera a que termine.`,
            'error'
          );
          return;
        } catch {
          flash('Ya hay una sincronización en curso. Espera a que termine.', 'error');
          return;
        }
      }
      flash(err.message, 'error');
      return;
    }

    trackSyncOnce(p, Date.now());
  }

  // Activa/desactiva una plataforma para que cuente (o no) en las métricas agregadas
  async function handleToggleActive(platform) {
    const nextActive = !platform.isActive;
    setToggleLoading((prev) => ({ ...prev, [platform.id]: true }));
    try {
      await updatePlatform(platform.id, { isActive: nextActive });
      setPlatforms((prev) =>
        prev.map((item) =>
          item.id === platform.id ? { ...item, isActive: nextActive } : item
        )
      );
      flash(
        `"${formatPlatformDisplayName(platform.name)}" ${nextActive ? 'activada' : 'desactivada'} para métricas.`
      );
    } catch (err) {
      flash(err.message, 'error');
    } finally {
      setToggleLoading((prev) => ({ ...prev, [platform.id]: false }));
    }
  }

  // Formulario de alta/edición de plataforma (controlado por `form`/`editingId`)
  function renderPlatformForm() {
    return (
      <Card className="p-4 pt-4">
        <div className="panel-header panel-header-compact">
          <div>
            <p className="eyebrow">
              {editingId !== null ? 'Edición' : 'Nueva conexión'}
            </p>
            <h3 className="card-title">
              {editingId !== null ? 'Editar plataforma' : 'Nueva plataforma'}
            </h3>
          </div>
        </div>
        <form onSubmit={handleSubmit} className="grid gap-3.5" noValidate>
          <div className="grid grid-cols-2 gap-3.5 max-[720px]:grid-cols-1">
            <div className="grid gap-1.5">
              <Label>Nombre</Label>
              <Input
                type="text"
                placeholder="Ej: Moodle Producción"
                autoComplete="off"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <div className="grid gap-1.5">
              <Label>URL</Label>
              <Input
                type="url"
                placeholder="https://moodle.ejemplo.com"
                autoComplete="off"
                value={form.url}
                onChange={(e) => setForm({ ...form, url: e.target.value })}
              />
            </div>
            <div className="grid gap-1.5 col-span-2 max-[720px]:col-span-1">
              <Label>
                Token WS
                {editingId !== null && (
                  <span className="form-hint"> (dejar vacío para mantener el actual)</span>
                )}
              </Label>
              <Input
                type="password"
                placeholder="abc123def456..."
                autoComplete="new-password"
                value={form.token}
                onChange={(e) => setForm({ ...form, token: e.target.value })}
              />
            </div>
            <div className="grid gap-1.5 col-span-2 max-[720px]:col-span-1">
              <Label>
                Token de Control Asistencia <span className="form-hint">(opcional)</span>
                {editingId !== null && (
                  <span className="form-hint"> (dejar vacío para mantener el actual)</span>
                )}
              </Label>
              <Input
                type="password"
                placeholder="Solo si esta plataforma usa Control Asistencia..."
                autoComplete="new-password"
                value={form.attendanceToken}
                onChange={(e) => setForm({ ...form, attendanceToken: e.target.value })}
              />
              <span className="form-hint">
                Token separado con permisos de matrícula/grupos/mensajes y local_wsgetlog. Si se
                deja vacío, Control Asistencia usa el Token WS normal.
              </span>
            </div>
            <div className="grid gap-1.5">
              <Label>Proveedor <span className="form-hint">(opcional)</span></Label>
              <Input
                type="text"
                placeholder="Ej: DGF"
                autoComplete="off"
                value={form.provider}
                onChange={(e) => setForm({ ...form, provider: e.target.value })}
              />
            </div>
            <div className="grid gap-1.5">
              <Label>CIF del cliente <span className="form-hint">(opcional)</span></Label>
              <Input
                type="text"
                placeholder="Ej: B12345678"
                autoComplete="off"
                value={form.cif}
                onChange={(e) => setForm({ ...form, cif: e.target.value })}
              />
            </div>
            <div className="grid gap-1.5">
              <Label>Cliente / razón social <span className="form-hint">(opcional)</span></Label>
              <Input
                type="text"
                placeholder="Ej: Formación y Desarrollo Integral S.L."
                autoComplete="off"
                value={form.clientName}
                onChange={(e) => setForm({ ...form, clientName: e.target.value })}
              />
            </div>
            <div className="grid gap-1.5">
              <Label>Plan de hosting</Label>
              <Select
                value={form.hostingPlanKey || NO_PLAN}
                onValueChange={(value) => setForm({ ...form, hostingPlanKey: value === NO_PLAN ? '' : value })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_PLAN}>Sin plan asignado</SelectItem>
                  {hostingPlans.map((plan) => (
                    <SelectItem key={plan.key} value={plan.key}>
                      {plan.name} ({plan.diskGb} GB)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label>
                GB de base de datos (estimado) <span className="form-hint">(provisional, para Márgenes)</span>
              </Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                placeholder="Ej: 5"
                value={form.estimatedDbGb}
                onChange={(e) => setForm({ ...form, estimatedDbGb: e.target.value })}
              />
            </div>
            <div className="grid gap-1.5 col-span-2 max-[720px]:col-span-1 min-w-0">
              <Label className="block break-words whitespace-normal">
                Base de datos Aurora{' '}
                <span className="form-hint break-words whitespace-normal">
                  (nombre de esquema, p. ej. "ibecon_20250422")
                </span>
              </Label>
              <Input
                type="text"
                placeholder="Ej: ibecon_20250422"
                value={form.auroraDatabaseName}
                onChange={(e) => setForm({ ...form, auroraDatabaseName: e.target.value })}
              />
              {editingId !== null && (() => {
                const editingPlatform = platforms.find((p) => p.id === editingId);
                return (
                  <div className="grid gap-1.5 min-w-0">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="block w-full h-auto whitespace-normal break-words text-center py-2"
                      disabled={!form.auroraDatabaseName.trim() || dbSizeSyncing}
                      onClick={handleSyncDbSize}
                    >
                      {dbSizeSyncing ? 'Sincronizando…' : 'Sincronizar tamaño real de BD'}
                    </Button>
                    {dbSizeMsg && (
                      <p
                        className={`text-sm whitespace-normal min-w-0 [overflow-wrap:anywhere] ${
                          dbSizeMsg.type === 'error' ? 'text-destructive' : 'text-foreground'
                        }`}
                      >
                        {dbSizeMsg.text}
                      </p>
                    )}
                    {editingPlatform?.realDbGb != null && (
                      <span className="form-hint break-words whitespace-normal">
                        Último valor real: {editingPlatform.realDbGb} GB
                        {editingPlatform.realDbGbSyncedAt
                          ? ` (${new Date(editingPlatform.realDbGbSyncedAt).toLocaleString('es-ES')})`
                          : ''}
                      </span>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>
          <div className="flex flex-wrap justify-end gap-2.5">
            <Button type="submit">
              {editingId !== null ? 'Guardar cambios' : 'Agregar'}
            </Button>
            <Button type="button" variant="outline" onClick={closeForm}>
              Cancelar
            </Button>
          </div>
        </form>
      </Card>
    );
  }

  if (loading) return <p className="empty">Cargando configuración…</p>;

  const providers = Array.from(new Set(platforms.map((p) => p.provider).filter(Boolean))).sort();
  const filteredPlatforms =
    providerFilter === ALL_PROVIDERS ? platforms : platforms.filter((p) => p.provider === providerFilter);

  return (
    <div className="section-stack">
      <div className="config-header">
        <div>
          <p className="eyebrow">Administración</p>
          <h2 className="card-title section-title">Plataformas Moodle</h2>
          <p className="panel-description">
            Administra las conexiones, valida credenciales y mantén centralizada la
            configuración técnica y financiera de cada entorno Moodle.
          </p>
        </div>
        <div className="flex gap-2.5">
          <Button variant="outline" onClick={() => exportPlatformsToExcel(filteredPlatforms, hostingPlans)}>
            Exportar a Excel
          </Button>
          <Button onClick={openAdd}>+ Agregar plataforma</Button>
        </div>
      </div>

      {msg && (
        <Alert variant={msg.type === 'error' ? 'destructive' : 'success'}>
          <AlertDescription>{msg.text}</AlertDescription>
        </Alert>
      )}

      {showForm && editingId === null && renderPlatformForm()}

      {platforms.length > 0 && providers.length > 0 && (
        <div className="grid gap-1.5" style={{ maxWidth: 260 }}>
          <Label>Filtrar por proveedor</Label>
          <Select value={providerFilter} onValueChange={setProviderFilter}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_PROVIDERS}>Todos los proveedores</SelectItem>
              {providers.map((provider) => (
                <SelectItem key={provider} value={provider}>
                  {provider}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {platforms.length === 0 ? (
        <p className="empty">
          No hay plataformas configuradas. Agrega una para empezar.
        </p>
      ) : filteredPlatforms.length === 0 ? (
        <p className="empty">
          Ninguna plataforma coincide con el proveedor "{providerFilter}".
        </p>
      ) : (
        <div className="platform-grid">
          {filteredPlatforms.map((p) => (
            <div key={p.id} className="grid gap-3.5">
            <Card className="platform-card p-4">
              <div className="platform-info">
                <div className="platform-name" title={formatPlatformDisplayName(p.name)}>
                  {formatPlatformDisplayName(p.name)}
                  {p.provider && (
                    <span style={{ fontWeight: 400, opacity: 0.7, fontSize: '0.85em' }}> · {p.provider}</span>
                  )}
                </div>
                <div className="platform-url">{p.url}</div>
                <div className="platform-token">Token: {p.token}</div>
                {p.hasAttendanceToken && (
                  <div className="platform-token">Token Asistencia: {p.attendanceToken}</div>
                )}
                <div className="platform-toggle-row flex items-center gap-2.5">
                  <Switch
                    id={`platform-active-${p.id}`}
                    checked={!!p.isActive}
                    onCheckedChange={() => handleToggleActive(p)}
                    disabled={!!toggleLoading[p.id]}
                  />
                  <Label htmlFor={`platform-active-${p.id}`} className="platform-toggle-label cursor-pointer">
                    {p.isActive ? 'Activa en métricas' : 'Inactiva en métricas'}
                  </Label>
                </div>
                <div className="platform-last-sync">
                  {formatLastSync(p.lastSyncedAt)}
                </div>
                {(p.cif || p.clientName) && (
                  <div className="platform-financial">
                    <div className="platform-financial-grid">
                      {p.cif && (
                        <span>
                          CIF: <strong>{p.cif}</strong>
                        </span>
                      )}
                      {p.clientName && (
                        <span>
                          Cliente: <strong>{p.clientName}</strong>
                        </span>
                      )}
                    </div>
                  </div>
                )}
                {(() => {
                  // Si tiene plan de hosting asignado, muestra su precio (con/sin IPC);
                  // si no, cae al cálculo legado por cobro mensual fijo o costo por GB
                  const plan = hostingPlans.find((hp) => hp.key === p.hostingPlanKey);
                  if (plan) {
                    return (
                      <div className="platform-financial">
                        <div className="platform-financial-grid">
                          <span>
                            Plan: <strong>{plan.name} ({plan.diskGb} GB)</strong>
                          </span>
                          <span>
                            Precio sin IPC: <strong>{formatCurrencyPrecise(plan.priceWithoutIpc, 'EUR')}</strong>
                          </span>
                          <span>
                            Precio con IPC ({plan.currentYear}): <strong>{formatCurrencyPrecise(plan.priceWithIpc, 'EUR')}</strong>
                          </span>
                        </div>
                      </div>
                    );
                  }
                  return (
                    <div className="platform-financial">
                      <div className="platform-financial-grid">
                        <span>
                          Cobro mensual:{' '}
                          <strong>{formatCurrency(p.monthlyCharge, p.currency)}</strong>
                        </span>
                        <span>
                          Costo global por GB:{' '}
                          <strong>{formatCurrency(p.costPerGb, p.currency)}</strong>
                        </span>
                        <span>
                          Moneda: <strong>{p.currency || 'USD'}</strong>
                        </span>
                      </div>
                      {!p.hasFinancialConfig && (
                        <div className="platform-financial-pending">
                          Configuración financiera pendiente. Completa el monto mensual
                          o asigna un plan de hosting.
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
              <div className="platform-actions">
                <Button
                  size="sm"
                  onClick={() => handleTest(p)}
                  disabled={testResults[p.id]?.loading || !!toggleLoading[p.id]}
                >
                  {testResults[p.id]?.loading && <span className="spinner spinner-sm" />}
                  {testResults[p.id]?.loading ? 'Probando…' : 'Probar conexión con plataforma'}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleSyncOne(p)}
                  disabled={!!syncLoading[p.id] || !!toggleLoading[p.id]}
                >
                  {syncLoading[p.id] && <span className="spinner spinner-sm" />}
                  {syncLoading[p.id] ? 'Sincronizando…' : 'Sincronizar'}
                </Button>
                <Button
                  size="sm"
                  className="bg-[#3b6996] border-[#3b6996] text-white hover:bg-[#4e7ea5] hover:border-[#4e7ea5]"
                  onClick={() => openEdit(p)}
                  disabled={!!toggleLoading[p.id]}
                >
                  Editar
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleDelete(p)}
                  disabled={!!toggleLoading[p.id]}
                >
                  Eliminar
                </Button>
              </div>
              {syncLoading[p.id] && (
                <div className="platform-sync-progress">
                  <div className="platform-sync-progress-bar">
                    {typeof syncProgress[p.id]?.percent === 'number' ? (
                      <div
                        className="platform-sync-progress-bar-fill-determinate"
                        style={{ width: `${syncProgress[p.id].percent}%` }}
                      />
                    ) : (
                      <div className="platform-sync-progress-bar-fill" />
                    )}
                  </div>
                  <div className="platform-sync-progress-row">
                    <span className="platform-sync-progress-label">
                      Sincronizando "{formatPlatformDisplayName(p.name)}"
                      {typeof syncProgress[p.id]?.percent === 'number'
                        ? ` — ${syncProgress[p.id].percent}%`
                        : '…'}
                      {syncProgress[p.id]?.step ? ` · ${syncProgress[p.id].step}` : ''}
                      {' · '}
                      {formatElapsed(nowMs - (syncStartedAt[p.id] || nowMs))}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={handleCancelSync}
                      disabled={cancelingSync}
                    >
                      {cancelingSync && <span className="spinner spinner-sm" />}
                      {cancelingSync ? 'Cancelando…' : 'Cancelar'}
                    </Button>
                  </div>
                </div>
              )}
              {testResults[p.id] && !testResults[p.id].loading && (
                <div
                  className={`test-result ${
                    testResults[p.id].success ? 'test-ok' : 'test-fail'
                  }`}
                >
                  <div className="test-summary">
                    {testResults[p.id].success ? '✓ ' : '✗ '}
                    {testResults[p.id].summary || testResults[p.id].error}
                  </div>
                  {renderCheckList('Permisos requeridos', testResults[p.id].required_checks)}
                  {renderCheckList('Permisos opcionales', testResults[p.id].optional_checks)}
                </div>
              )}
            </Card>
            {showForm && editingId === p.id && renderPlatformForm()}
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Eliminar plataforma"
        message={
          deleteTarget
            ? `¿Eliminar "${formatPlatformDisplayName(deleteTarget.name)}"? Esta acción no se puede deshacer.`
            : ''
        }
        confirmLabel="Eliminar"
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
