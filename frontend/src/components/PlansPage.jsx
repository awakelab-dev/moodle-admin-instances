// Página "Planes" (Configuración → Planes, exclusiva de superadmin): aquí
// viven de verdad los datos de hosting que el instructor creía "código duro"
// — catálogo de planes (BASIC/PROFESSIONAL/EXPERT), tasas de IPC por año y
// el precio de "pago por uso extra" (todo ya en Postgres desde la migración
// `3bd7569`/`beea58d`, solo faltaba esta pantalla para editarlo sin SQL).
// El precio con/sin IPC de cada año se sigue derivando en el backend
// (HostingPlansService.listPlans/getExtraGbRate) encadenando las tasas de
// HostingIpcRate — aquí solo se edita el dato base, no el resultado.
import { useState, useEffect } from 'react';
import {
  getHostingPlans,
  getHostingIpcRates,
  getHostingExtraGbRate,
  createHostingPlan,
  updateHostingPlan,
  deleteHostingPlan,
  upsertHostingIpcRate,
  upsertHostingExtraGbRate,
  getInfraCostRate,
  upsertInfraCostRate,
} from '../api';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table';
import { formatCurrencyPrecise } from '@/lib/formatters';
import ConfirmDialog from './ConfirmDialog';

// Mismo rango que mandó el cliente en la tabla de referencia — se usa solo
// para la vista calculada de evolución de precios, no limita qué año se
// puede consultar desde Cuotas de Almacenamiento/Costos por plataforma (ese
// selector usa el mes elegido).
const SUMMARY_YEARS = [2025, 2026, 2027, 2028];

// Plantilla de formulario vacío para crear/resetear un plan
const EMPTY_PLAN_FORM = { key: '', name: '', diskGb: '', basePriceEur: '', baseYear: new Date().getFullYear() };

// Precio por GB de infraestructura: 2 decimales redondea 0,023 a "0,02 €",
// perdiendo justo el dígito que distingue almacenamiento de base de datos —
// aquí se muestran hasta 4 decimales, sin ceros de más (0.023 -> "0,023 €").
function formatRatePerGb(value) {
  if (!Number.isFinite(Number(value))) return '—';
  return new Intl.NumberFormat('es-CL', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format(Number(value));
}

// Componente principal: gestiona planes de hosting, tasas de IPC y precio de uso extra
export default function PlansPage() {
  const [plans, setPlans] = useState([]);
  const [ipcRates, setIpcRates] = useState([]);
  const [extraGbRate, setExtraGbRate] = useState(null);
  const [summaryByYear, setSummaryByYear] = useState({});
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState(null);

  const [showPlanForm, setShowPlanForm] = useState(false);
  const [editingPlanKey, setEditingPlanKey] = useState(null);
  const [planForm, setPlanForm] = useState(EMPTY_PLAN_FORM);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const [ipcYearInput, setIpcYearInput] = useState(new Date().getFullYear());
  const [ipcRateInput, setIpcRateInput] = useState('');

  const [extraGbForm, setExtraGbForm] = useState({ basePriceEur: '', baseYear: new Date().getFullYear() });

  // Coste real de infraestructura (para Márgenes) — valores de prueba hasta
  // tener la cifra real de AWS.
  const [infraCostRate, setInfraCostRate] = useState(null);
  const [infraCostForm, setInfraCostForm] = useState({ storageCostPerGbEur: '', databaseCostPerGbEur: '' });

  useEffect(() => {
    load();
  }, []);

  // Muestra un mensaje temporal (éxito/error) y lo oculta solo tras 4s
  function flash(text, type = 'success') {
    setMsg({ text, type });
    setTimeout(() => setMsg(null), 4000);
  }

  // Carga planes, tasas de IPC, precio de uso extra y el resumen por año (para la tabla de evolución)
  async function load() {
    setLoading(true);
    try {
      const [plansData, ratesData, extraRate, infraRate] = await Promise.all([
        getHostingPlans(),
        getHostingIpcRates(),
        getHostingExtraGbRate(),
        getInfraCostRate(),
      ]);
      setPlans(plansData);
      setIpcRates(ratesData);
      setExtraGbRate(extraRate);
      // Precarga el form de uso extra con el valor actual (o vacío si no existe aún)
      setExtraGbForm({
        basePriceEur: extraRate ? String(extraRate.basePriceEur) : '',
        baseYear: extraRate ? extraRate.baseYear : new Date().getFullYear(),
      });
      setInfraCostRate(infraRate);
      setInfraCostForm({
        storageCostPerGbEur: infraRate ? String(infraRate.storageCostPerGbEur) : '',
        databaseCostPerGbEur: infraRate ? String(infraRate.databaseCostPerGbEur) : '',
      });

      // Pide los planes ya calculados con IPC para cada año de referencia
      const summaries = await Promise.all(SUMMARY_YEARS.map((year) => getHostingPlans(year)));
      const byYear = {};
      SUMMARY_YEARS.forEach((year, i) => {
        byYear[year] = summaries[i];
      });
      setSummaryByYear(byYear);
    } catch (err) {
      flash(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  // Abre el formulario en modo "nuevo plan"
  function openAddPlan() {
    setPlanForm(EMPTY_PLAN_FORM);
    setEditingPlanKey(null);
    setShowPlanForm(true);
  }

  // Abre el formulario precargado con los datos del plan a editar
  function openEditPlan(plan) {
    setPlanForm({
      key: plan.key,
      name: plan.name,
      diskGb: String(plan.diskGb),
      basePriceEur: String(plan.basePriceEur),
      baseYear: plan.baseYear,
    });
    setEditingPlanKey(plan.key);
    setShowPlanForm(true);
  }

  // Cierra y resetea el formulario de plan
  function closePlanForm() {
    setShowPlanForm(false);
    setEditingPlanKey(null);
    setPlanForm(EMPTY_PLAN_FORM);
  }

  // Crea o actualiza el plan según si hay una clave en edición
  async function handlePlanSubmit(e) {
    e.preventDefault();
    try {
      const payload = {
        // La clave siempre en mayúsculas para mantener consistencia con el backend
        key: planForm.key.trim().toUpperCase(),
        name: planForm.name.trim(),
        diskGb: Number(planForm.diskGb),
        basePriceEur: Number(planForm.basePriceEur),
        baseYear: Number(planForm.baseYear),
      };
      if (editingPlanKey !== null) {
        await updateHostingPlan(editingPlanKey, payload);
        flash('Plan actualizado.');
      } else {
        await createHostingPlan(payload);
        flash('Plan creado.');
      }
      closePlanForm();
      await load();
    } catch (err) {
      flash(err.message, 'error');
    }
  }

  // Elimina el plan objetivo; el backend falla si alguna plataforma aún lo usa
  async function handleDeletePlan() {
    if (!deleteTarget) return;
    try {
      await deleteHostingPlan(deleteTarget.key);
      flash(`Plan "${deleteTarget.name}" eliminado.`);
    } catch (err) {
      flash(err.message, 'error');
    } finally {
      setDeleteTarget(null);
      await load();
    }
  }

  // Crea o actualiza (upsert) la tasa de IPC de un año concreto
  async function handleIpcSubmit(e) {
    e.preventDefault();
    try {
      await upsertHostingIpcRate(Number(ipcYearInput), Number(ipcRateInput));
      flash(`Tasa de IPC ${ipcYearInput} guardada.`);
      setIpcRateInput('');
      await load();
    } catch (err) {
      flash(err.message, 'error');
    }
  }

  // Actualiza el precio base por GB del "pago por uso extra"
  async function handleExtraGbSubmit(e) {
    e.preventDefault();
    try {
      await upsertHostingExtraGbRate({
        basePriceEur: Number(extraGbForm.basePriceEur),
        baseYear: Number(extraGbForm.baseYear),
      });
      flash('Precio de uso extra actualizado.');
      await load();
    } catch (err) {
      flash(err.message, 'error');
    }
  }

  // Actualiza el coste real de infraestructura usado en Márgenes
  async function handleInfraCostSubmit(e) {
    e.preventDefault();
    try {
      await upsertInfraCostRate({
        storageCostPerGbEur: Number(infraCostForm.storageCostPerGbEur),
        databaseCostPerGbEur: Number(infraCostForm.databaseCostPerGbEur),
      });
      flash('Coste de infraestructura actualizado.');
      await load();
    } catch (err) {
      flash(err.message, 'error');
    }
  }

  if (loading) return <p className="empty">Cargando planes…</p>;

  return (
    <div className="section-stack">
      {/* Cabecera con título y botón para agregar un plan nuevo */}
      <div className="config-header">
        <div>
          <p className="eyebrow">Storage</p>
          <h2 className="card-title section-title">Planes</h2>
          <p className="panel-description">
            Catálogo de planes de hosting, tasas de IPC interanual y precio de "pago por uso
            extra" — son estos datos los que calculan el gasto de cada plataforma en Cuotas de
            Almacenamiento y Costos por plataforma, no hace falta tocar código para actualizarlos.
          </p>
        </div>
        <Button onClick={openAddPlan}>+ Agregar plan</Button>
      </div>

      {/* Mensaje flash de éxito/error, se autooculta */}
      {msg && (
        <Alert variant={msg.type === 'error' ? 'destructive' : 'success'}>
          <AlertDescription>{msg.text}</AlertDescription>
        </Alert>
      )}

      {/* Formulario de alta/edición de plan, solo visible si showPlanForm está activo */}
      {showPlanForm && (
        <Card className="p-4 pt-4">
          <div className="panel-header panel-header-compact">
            <div>
              <p className="eyebrow">{editingPlanKey !== null ? 'Edición' : 'Nuevo plan'}</p>
              <h3 className="card-title">{editingPlanKey !== null ? 'Editar plan' : 'Nuevo plan'}</h3>
            </div>
          </div>
          <form onSubmit={handlePlanSubmit} className="grid gap-3.5">
            <div className="grid grid-cols-2 gap-3.5 max-[720px]:grid-cols-1">
              <div className="grid gap-1.5">
                <Label>Clave {editingPlanKey !== null && <span className="form-hint">(no editable)</span>}</Label>
                <Input
                  type="text"
                  placeholder="Ej: BASIC"
                  value={planForm.key}
                  onChange={(e) => setPlanForm({ ...planForm, key: e.target.value })}
                  disabled={editingPlanKey !== null}
                  required
                />
              </div>
              <div className="grid gap-1.5">
                <Label>Nombre</Label>
                <Input
                  type="text"
                  placeholder="Ej: Basic"
                  value={planForm.name}
                  onChange={(e) => setPlanForm({ ...planForm, name: e.target.value })}
                  required
                />
              </div>
              <div className="grid gap-1.5">
                <Label>GB incluidos</Label>
                <Input
                  type="number"
                  min="1"
                  value={planForm.diskGb}
                  onChange={(e) => setPlanForm({ ...planForm, diskGb: e.target.value })}
                  required
                />
              </div>
              <div className="grid gap-1.5">
                <Label>Precio base (€)</Label>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={planForm.basePriceEur}
                  onChange={(e) => setPlanForm({ ...planForm, basePriceEur: e.target.value })}
                  required
                />
              </div>
              <div className="grid gap-1.5">
                <Label>Año base</Label>
                <Input
                  type="number"
                  min="2000"
                  value={planForm.baseYear}
                  onChange={(e) => setPlanForm({ ...planForm, baseYear: e.target.value })}
                  required
                />
              </div>
            </div>
            <div className="flex flex-wrap justify-end gap-2.5">
              <Button type="submit">{editingPlanKey !== null ? 'Guardar cambios' : 'Agregar'}</Button>
              <Button type="button" variant="outline" onClick={closePlanForm}>
                Cancelar
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* Listado de planes existentes como tarjetas, con edición y borrado */}
      {!plans.length ? (
        <p className="empty">No hay planes configurados todavía.</p>
      ) : (
        <div className="platform-list">
          {plans.map((plan) => (
            <Card key={plan.key} className="platform-card p-4">
              <div className="platform-info">
                <div className="platform-name" title={plan.name}>{plan.name} ({plan.diskGb} GB)</div>
                <div className="platform-url">Clave: {plan.key}</div>
                <div className="platform-financial">
                  <div className="platform-financial-grid">
                    <span>Precio base {plan.baseYear}: <strong>{formatCurrencyPrecise(plan.basePriceEur, 'EUR')}</strong></span>
                    <span>Con IPC {plan.currentYear}: <strong>{formatCurrencyPrecise(plan.priceWithIpc, 'EUR')}</strong></span>
                  </div>
                </div>
              </div>
              <div className="platform-actions">
                <Button type="button" variant="outline" onClick={() => openEditPlan(plan)}>
                  Editar
                </Button>
                <Button type="button" variant="destructive" onClick={() => setDeleteTarget(plan)}>
                  Eliminar
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Tabla de tasas de IPC por año + formulario para añadir/actualizar una */}
      <Card className="p-4 pt-4">
        <div className="panel-header panel-header-compact">
          <div>
            <p className="eyebrow">IPC</p>
            <h3 className="card-title">Tasas de IPC interanual</h3>
            <p className="panel-description">
              % aplicado de un año al siguiente — el precio con IPC de cada plan se calcula
              encadenando estas tasas desde su año base.
            </p>
          </div>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Año</TableHead>
              <TableHead>% aplicable</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {ipcRates.map((rate) => (
              <TableRow key={rate.year}>
                <TableCell>{rate.year}</TableCell>
                <TableCell>{rate.ratePercent}%</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <form onSubmit={handleIpcSubmit} className="flex flex-wrap items-end gap-2.5" style={{ marginTop: '1rem' }}>
          <div className="grid gap-1.5">
            <Label>Año</Label>
            <Input
              type="number"
              min="2000"
              style={{ width: '8rem' }}
              value={ipcYearInput}
              onChange={(e) => setIpcYearInput(e.target.value)}
              required
            />
          </div>
          <div className="grid gap-1.5">
            <Label>% aplicable</Label>
            <Input
              type="number"
              step="0.01"
              min="0"
              style={{ width: '8rem' }}
              value={ipcRateInput}
              onChange={(e) => setIpcRateInput(e.target.value)}
              required
            />
          </div>
          <Button type="submit">Guardar tasa</Button>
        </form>
      </Card>

      {/* Formulario del precio por GB de uso extra, con su valor ya actualizado a IPC */}
      <Card className="p-4 pt-4">
        <div className="panel-header panel-header-compact">
          <div>
            <p className="eyebrow">Uso extra</p>
            <h3 className="card-title">Pago por uso extra</h3>
            <p className="panel-description">
              Precio por GB que se cobra cuando una plataforma supera el límite de su plan
              contratado.
            </p>
          </div>
        </div>
        <form onSubmit={handleExtraGbSubmit} className="flex flex-wrap items-end gap-2.5">
          <div className="grid gap-1.5">
            <Label>Precio base (€/GB)</Label>
            <Input
              type="number"
              min="0"
              step="0.0001"
              style={{ width: '10rem' }}
              value={extraGbForm.basePriceEur}
              onChange={(e) => setExtraGbForm({ ...extraGbForm, basePriceEur: e.target.value })}
              required
            />
          </div>
          <div className="grid gap-1.5">
            <Label>Año base</Label>
            <Input
              type="number"
              min="2000"
              style={{ width: '8rem' }}
              value={extraGbForm.baseYear}
              onChange={(e) => setExtraGbForm({ ...extraGbForm, baseYear: e.target.value })}
              required
            />
          </div>
          <Button type="submit">Guardar</Button>
          {extraGbRate && (
            <span className="history-note">
              Con IPC {extraGbRate.currentYear}: {formatCurrencyPrecise(extraGbRate.priceWithIpc, 'EUR')}/GB
            </span>
          )}
        </form>
      </Card>

      {/* Coste real de infraestructura (lo que nos cuesta, no lo que se cobra) — solo para Márgenes */}
      <Card className="p-4 pt-4">
        <div className="panel-header panel-header-compact">
          <div>
            <p className="eyebrow">Márgenes</p>
            <h3 className="card-title">Coste real de infraestructura</h3>
            <p className="panel-description">
              Lo que nos cuesta de verdad tener cada plataforma (no lo que se le cobra al
              cliente) — se usa solo en Márgenes de ganancia y pérdida para calcular el coste
              real. <strong>Valores de prueba/provisionales</strong> mientras no se tenga la
              cifra real de facturación de AWS: el GB de almacenamiento ya viene de la
              sincronización real con Moodle, pero el GB de base de datos (Aurora) hoy es un
              valor estimado a mano por plataforma (Configuración → Plataformas), porque Moodle
              Web Services no puede reportar el tamaño de su propia base de datos.
            </p>
          </div>
        </div>
        <form onSubmit={handleInfraCostSubmit} className="flex flex-wrap items-end gap-2.5">
          <div className="grid gap-1.5">
            <Label>Coste por GB de almacenamiento (€/GB/mes)</Label>
            <Input
              type="number"
              min="0"
              step="0.0001"
              style={{ width: '12rem' }}
              value={infraCostForm.storageCostPerGbEur}
              onChange={(e) =>
                setInfraCostForm({ ...infraCostForm, storageCostPerGbEur: e.target.value })
              }
              required
            />
          </div>
          <div className="grid gap-1.5">
            <Label>Coste por GB de base de datos (€/GB/mes)</Label>
            <Input
              type="number"
              min="0"
              step="0.0001"
              style={{ width: '12rem' }}
              value={infraCostForm.databaseCostPerGbEur}
              onChange={(e) =>
                setInfraCostForm({ ...infraCostForm, databaseCostPerGbEur: e.target.value })
              }
              required
            />
          </div>
          <Button type="submit">Guardar</Button>
          {infraCostRate && (
            <span className="history-note">
              {/* formatCurrencyPrecise redondea a 2 decimales (0,023 -> "0,02 €"),
                  demasiado poco para un precio por GB — aquí se necesitan hasta 4. */}
              Actual: {formatRatePerGb(infraCostRate.storageCostPerGbEur)}/GB almacenamiento
              {' · '}
              {formatRatePerGb(infraCostRate.databaseCostPerGbEur)}/GB base de datos
            </span>
          )}
        </form>
      </Card>

      {/* Tabla comparativa: precio con IPC de cada plan a través de los años de referencia */}
      <Card className="p-4 pt-4">
        <div className="panel-header panel-header-compact">
          <div>
            <p className="eyebrow">Evolución</p>
            <h3 className="card-title">Precios con IPC por año</h3>
          </div>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Plan</TableHead>
                {SUMMARY_YEARS.map((year) => (
                  <TableHead key={year}>{year}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {plans.map((plan) => (
                <TableRow key={plan.key}>
                  <TableCell>{plan.name} ({plan.diskGb} GB)</TableCell>
                  {SUMMARY_YEARS.map((year) => {
                    // Busca el precio calculado de este plan para el año; '—' si aún no existía
                    const yearPlan = (summaryByYear[year] || []).find((p) => p.key === plan.key);
                    return (
                      <TableCell key={year}>
                        {yearPlan ? formatCurrencyPrecise(yearPlan.priceWithIpc, 'EUR') : '—'}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Card>

      {/* Confirmación antes de eliminar un plan */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Eliminar plan"
        message={
          deleteTarget
            ? `¿Eliminar el plan "${deleteTarget.name}"? Falla si alguna plataforma todavía lo tiene asignado.`
            : ''
        }
        confirmLabel="Eliminar"
        onConfirm={handleDeletePlan}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
