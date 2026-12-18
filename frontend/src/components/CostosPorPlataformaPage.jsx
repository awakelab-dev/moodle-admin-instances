import { useMemo, useState } from 'react';
import { formatPlatformDisplayName, formatClientDisplayName } from '@/lib/utils';
import { formatGigabytes, formatMonthLabel, formatCurrencyPrecise } from '@/lib/formatters';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useGlobalStorageData } from './storage/useGlobalStorageData';
import { useAdminMonthData } from './storage/useAdminMonthData';
import { useStorageSearch } from './storage/useStorageSearch';
import { StorageSyncBanner } from './storage/StorageSyncBanner';
import { InfoHint } from './storage/InfoHint';
import { exportStorageChartToExcel, exportAdminCostsMultiPeriodToExcel } from './storage/sharedHelpers';

const MONTH_NAMES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];
const ALL_MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

const EXPORT_SCOPE_OPTIONS = [
  { value: 'actual', label: 'Mes actual' },
  { value: 'year', label: 'Un año' },
  { value: 'compare', label: 'Comparar 2 años' },
];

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
  const { CURRENT_MONTH_KEY, selectedMonth, setSelectedMonth, adminMonthOptions, historyPointsBySource, adminTableRows } =
    useAdminMonthData(currentPlatforms, storageHistory);
  const { filteredPlatforms, selectPlatform } = useStorageSearch(
    currentPlatforms,
    searchTerm,
    searchSubmitRef,
    onSelectPlatform
  );

  // Años con al menos un mes disponible, para los selectores de exportación
  const availableYears = useMemo(() => {
    const years = new Set(adminMonthOptions.map((month) => Number(month.slice(0, 4))));
    return Array.from(years).sort((a, b) => b - a);
  }, [adminMonthOptions]);

  // Año B de la comparativa puede necesitar un año anterior al más antiguo
  // con datos (p. ej. comparar 2026 contra 2025 cuando 2025 aún no tiene
  // ningún snapshot sincronizado) — se añade esa opción extra solo en ese selector.
  const compareYearBOptions = useMemo(() => {
    const earliest = availableYears[availableYears.length - 1] ?? currentYear;
    return Array.from(new Set([...availableYears, earliest - 1])).sort((a, b) => b - a);
  }, [availableYears, currentYear]);

  const currentYear = Number(selectedMonth?.slice(0, 4)) || new Date().getFullYear();

  const [exportScope, setExportScope] = useState('actual');
  const [exportYear, setExportYear] = useState(currentYear);
  const [exportMonthsMode, setExportMonthsMode] = useState('all');
  const [exportMonths, setExportMonths] = useState(ALL_MONTHS);
  const [compareYearA, setCompareYearA] = useState(currentYear);
  const [compareYearB, setCompareYearB] = useState(currentYear - 1);
  const [exporting, setExporting] = useState(false);

  // Exporta a Excel: mes actual (tabla tal cual), un año completo, o 2 años
  // en paralelo para comparar — arma la lista de periodos (año, mes) a pedir
  const handleExport = async () => {
    setExporting(true);
    try {
      if (exportScope === 'actual') {
        await exportStorageChartToExcel(adminTableRows, selectedMonth);
        return;
      }

      const months = exportMonthsMode === 'all' ? ALL_MONTHS : exportMonths;
      const sortedMonths = [...months].sort((a, b) => a - b);
      const periods =
        exportScope === 'year'
          ? sortedMonths.map((month) => ({ year: Number(exportYear), month }))
          : [
              ...sortedMonths.map((month) => ({ year: Number(compareYearA), month })),
              ...sortedMonths.map((month) => ({ year: Number(compareYearB), month })),
            ];

      await exportAdminCostsMultiPeriodToExcel({
        currentPlatforms,
        historyPointsBySource,
        periods,
      });
    } finally {
      setExporting(false);
    }
  };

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
        </div>

        <div className="cs-export-panel">
          <div className="cs-export-row">
            <span className="chart-filter-label">Exportar:</span>
            <ToggleGroup
              type="single"
              value={exportScope}
              onValueChange={(value) => value && setExportScope(value)}
              aria-label="Alcance de la exportación"
            >
              {EXPORT_SCOPE_OPTIONS.map((option) => (
                <ToggleGroupItem key={option.value} value={option.value}>
                  {option.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>

            {exportScope === 'year' && (
              <label className="history-filter-select-group">
                <span className="chart-filter-label">Año</span>
                <Select value={String(exportYear)} onValueChange={(v) => setExportYear(Number(v))}>
                  <SelectTrigger className="history-filter-select">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {availableYears.map((year) => (
                      <SelectItem key={year} value={String(year)}>
                        {year}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
            )}

            {exportScope === 'compare' && (
              <>
                <label className="history-filter-select-group">
                  <span className="chart-filter-label">Año A</span>
                  <Select value={String(compareYearA)} onValueChange={(v) => setCompareYearA(Number(v))}>
                    <SelectTrigger className="history-filter-select">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {availableYears.map((year) => (
                        <SelectItem key={year} value={String(year)}>
                          {year}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </label>
                <label className="history-filter-select-group">
                  <span className="chart-filter-label">Año B</span>
                  <Select value={String(compareYearB)} onValueChange={(v) => setCompareYearB(Number(v))}>
                    <SelectTrigger className="history-filter-select">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {compareYearBOptions.map((year) => (
                        <SelectItem key={year} value={String(year)}>
                          {year}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </label>
              </>
            )}

            <Button variant="outline" size="sm" onClick={handleExport} disabled={exporting}>
              {exporting ? 'Exportando…' : 'Exportar a Excel'}
            </Button>
          </div>

          {(exportScope === 'year' || exportScope === 'compare') && (
            <div className="cs-export-row">
              <span className="chart-filter-label">Meses:</span>
              <ToggleGroup
                type="single"
                value={exportMonthsMode}
                onValueChange={(value) => value && setExportMonthsMode(value)}
                aria-label="Todos los meses o meses concretos"
              >
                <ToggleGroupItem value="all">Todos</ToggleGroupItem>
                <ToggleGroupItem value="custom">Elegir meses</ToggleGroupItem>
              </ToggleGroup>

              {exportMonthsMode === 'custom' && (
                <ToggleGroup
                  type="multiple"
                  value={exportMonths.map(String)}
                  onValueChange={(values) => setExportMonths(values.map(Number).sort((a, b) => a - b))}
                  aria-label="Meses a exportar"
                  className="cs-export-months"
                >
                  {MONTH_NAMES.map((name, idx) => (
                    <ToggleGroupItem key={idx + 1} value={String(idx + 1)}>
                      {name.slice(0, 3)}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              )}
            </div>
          )}
        </div>

        <div className="cs-rows">
          {adminTableRows.map(({ platform: p, monthGb, plan, spend, ytd, projection }) => {
            // Saldo = GB contratados - GB ocupados; negativo significa plan excedido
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
