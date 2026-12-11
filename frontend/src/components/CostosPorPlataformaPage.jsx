import { formatPlatformDisplayName, formatClientDisplayName } from '@/lib/utils';
import { formatGigabytes, formatMonthLabel, formatCurrencyPrecise } from '@/lib/formatters';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { useGlobalStorageData } from './storage/useGlobalStorageData';
import { useAdminMonthData } from './storage/useAdminMonthData';
import { useStorageSearch } from './storage/useStorageSearch';
import { StorageSyncBanner } from './storage/StorageSyncBanner';
import { InfoHint } from './storage/InfoHint';
import { exportStorageChartToExcel } from './storage/sharedHelpers';

const USED_GB_HINT =
  'Suma de contenido de curso, backups, entregas de tareas y adjuntos de foro vía Web Services de Moodle. No incluye banco de preguntas, archivos privados, imágenes, caché, logs ni base de datos — por eso puede ser menor que el "Tamaño total" del admin de Moodle o del panel de hosting.';
const BALANCE_HINT =
  'GB del plan contratado menos los GB ocupados este mes (positivo = margen libre, negativo = excedido).';
const MONTHLY_SPEND_HINT =
  'Precio anual del plan contratado (tabla de precios de hosting + IPC) dividido entre 12 meses.';
const SURCHARGE_HINT =
  'GB que superan el límite del plan este mes × precio de "pago por uso extra" de ese año (ya expresado por GB al mes, no se divide entre 12).';
const YTD_HINT = 'Suma del gasto mensual (plan + recargo) de enero al mes elegido, solo con los meses que tienen snapshot.';
const PROJECTION_HINT = 'Estimación lineal sobre los últimos meses del año, no un dato real.';

// Vista "Costos por plataforma": la tabla (CIF/Cliente/Plataforma/Plan/GB/
// Saldo/Gasto/Recargo/Acumulado/Proyección) que antes vivía en el mismo card
// que el Gráfico 1 dentro de GlobalPanel.jsx — ahora es su propia página,
// compartiendo el mismo selector de Mes y los mismos cálculos de plan/IPC que
// "Cuotas de Almacenamiento" (vía useAdminMonthData).
export default function CostosPorPlataformaPage({
  onSelectPlatform,
  onNavigateToConfig,
  refreshKey = 0,
  searchTerm = '',
  searchSubmitRef,
  userRole,
  awakelabOnly = false,
}) {
  const isConfigViewer = userRole === 'config_viewer';

  const { currentPlatforms, storageHistory, loading, error, lastSyncLabel } = useGlobalStorageData({
    refreshKey,
    awakelabOnly,
  });
  const { CURRENT_MONTH_KEY, selectedMonth, setSelectedMonth, adminMonthOptions, adminTableRows } =
    useAdminMonthData(currentPlatforms, storageHistory);
  const { filteredPlatforms, selectPlatform } = useStorageSearch(
    currentPlatforms,
    searchTerm,
    searchSubmitRef,
    onSelectPlatform
  );

  if (loading) return <p className="empty">Cargando panel global…</p>;
  if (error) return <p className="empty error">{error}</p>;
  if (!currentPlatforms.length) {
    return (
      <p className="empty">
        No hay plataformas configuradas todavía. Agrega una conexión y sincroniza
        para empezar a ver métricas.
      </p>
    );
  }

  return (
    <div className="section-stack">
      <StorageSyncBanner
        lastSyncLabel={lastSyncLabel}
        onNavigateToConfig={onNavigateToConfig}
        isConfigViewer={isConfigViewer}
        searchTerm={searchTerm}
        filteredPlatforms={filteredPlatforms}
        onSelectPlatform={selectPlatform}
      />

      <div className="card">
        <div className="panel-header panel-header-compact panel-header-split">
          <div>
            <p className="eyebrow">Costos por plataforma</p>
            <h3 className="card-title">Saldo, gasto y proyección ({formatMonthLabel(selectedMonth)})</h3>
            <p className="panel-description">
              Plan contratado, GB ocupados, saldo frente al plan, recargo por excedente,
              acumulado del año y proyección a fin de año, mes a mes, por plataforma. Pasa el
              ratón sobre el icono de cada columna para ver cómo se calcula.
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <div className="grid gap-1.5">
              <Label style={{ fontSize: '0.7rem' }}>Mes</Label>
              <Select value={selectedMonth} onValueChange={setSelectedMonth}>
                <SelectTrigger style={{ width: 'auto', minWidth: '9rem' }}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {adminMonthOptions.map((month) => (
                    <SelectItem key={month} value={month}>
                      {formatMonthLabel(month)}
                      {month === CURRENT_MONTH_KEY ? ' (actual)' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => exportStorageChartToExcel(adminTableRows, selectedMonth)}
            >
              Exportar a Excel
            </Button>
          </div>
        </div>

        <div className="cs-rows">
          {adminTableRows.map(({ platform: p, monthGb, plan, spend, ytd, projection }) => {
            const balance = spend ? spend.plan.diskGb - monthGb : null;
            const urlLabel = (p.source || '').replace(/^https?:\/\//, '').replace(/^www\./, '');
            return (
              <div className="cs-row" key={p.id}>
                <div className="cs-row-head">
                  <div>
                    <strong>{formatPlatformDisplayName(p.name)}</strong>
                    <span className="cs-row-subtitle">
                      {p.clientName ? formatClientDisplayName(p.clientName) : '—'}
                      {p.cif ? ` · CIF ${p.cif}` : ''}
                    </span>
                  </div>
                  <a href={p.source} target="_blank" rel="noreferrer" className="cs-row-url">
                    {urlLabel}
                  </a>
                </div>

                <div className="cs-row-metrics">
                  <div className="cs-metric">
                    <span className="cs-metric-label">Plan</span>
                    <span className="cs-metric-value">{plan ? `${plan.name} (${plan.diskGb} GB)` : '—'}</span>
                  </div>
                  <div className="cs-metric">
                    <span className="cs-metric-label">
                      GB ocupados
                      <InfoHint text={USED_GB_HINT} />
                    </span>
                    <span className="cs-metric-value">{monthGb !== null ? formatGigabytes(monthGb) : '—'}</span>
                  </div>
                  <div className="cs-metric">
                    <span className="cs-metric-label">
                      Saldo
                      <InfoHint text={BALANCE_HINT} />
                    </span>
                    <span className="cs-metric-value">
                      {balance !== null ? (
                        <span style={{ color: balance < 0 ? 'var(--color-danger)' : 'var(--color-accent)' }}>
                          {balance >= 0 ? '+' : ''}
                          {formatGigabytes(balance)}
                        </span>
                      ) : (
                        '—'
                      )}
                    </span>
                  </div>
                  <div className="cs-metric">
                    <span className="cs-metric-label">
                      Gasto mensual
                      <InfoHint text={MONTHLY_SPEND_HINT} />
                    </span>
                    <span className="cs-metric-value">{spend ? formatCurrencyPrecise(spend.withIpc, 'EUR') : '—'}</span>
                  </div>
                  <div className="cs-metric">
                    <span className="cs-metric-label">
                      Recargo por excedente
                      <InfoHint text={SURCHARGE_HINT} />
                    </span>
                    <span className="cs-metric-value">
                      {spend && spend.overGb > 0 ? formatCurrencyPrecise(spend.extraWithIpc, 'EUR') : '—'}
                    </span>
                  </div>
                  <div className="cs-metric">
                    <span className="cs-metric-label">
                      Acumulado año
                      <InfoHint text={YTD_HINT} />
                    </span>
                    <span className="cs-metric-value">{ytd && ytd.monthsCounted > 0 ? formatCurrencyPrecise(ytd.total, 'EUR') : '—'}</span>
                  </div>
                  <div className="cs-metric">
                    <span className="cs-metric-label">
                      Proyección fin de año
                      <InfoHint text={PROJECTION_HINT} />
                    </span>
                    <span className="cs-metric-value">
                      {projection
                        ? `${formatGigabytes(projection.projectedGb)} · ${formatCurrencyPrecise(projection.withIpc, 'EUR')}/mes`
                        : '—'}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
