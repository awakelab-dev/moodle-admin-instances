import { useMemo, useState } from 'react';
import { Bar } from 'react-chartjs-2';
import { formatPlatformDisplayName } from '@/lib/utils';
import { formatGigabytes, formatMonthLabel, formatCurrencyPrecise } from '@/lib/formatters';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { useGlobalStorageData } from './storage/useGlobalStorageData';
import { useAdminMonthData } from './storage/useAdminMonthData';
import { useStorageSearch } from './storage/useStorageSearch';
import { StorageSyncBanner } from './storage/StorageSyncBanner';
import { InfoHint } from './storage/InfoHint';
import {
  CHART_FONT_FAMILY,
  STORAGE_FILTER_OPTIONS,
  getChartThemeColors,
  computeSpendForGb,
  handleBarChartClick,
  handleBarChartHover,
} from './storage/sharedHelpers';

// Vista "Cuotas de Almacenamiento": solo el Gráfico 1 (contenido total en GB
// por plataforma del mes elegido). Antes era una de las 4 secciones que
// convivían en GlobalPanel.jsx junto con la tabla de Costos por plataforma,
// el Histórico global de consumos y Márgenes.
export default function CuotasAlmacenamientoPage({
  onSelectPlatform,
  onNavigateToConfig,
  refreshKey = 0,
  searchTerm = '',
  searchSubmitRef,
  lightTheme = false,
  userRole,
  awakelabOnly = false,
}) {
  const isConfigViewer = userRole === 'config_viewer';
  const [storageFilter, setStorageFilter] = useState('all');

  const { currentPlatforms, storageHistory, loading, error, lastSyncLabel } = useGlobalStorageData({
    refreshKey,
    awakelabOnly,
  });
  const { CURRENT_MONTH_KEY, selectedMonth, setSelectedMonth, hostingPlans, extraGbRate, adminMonthOptions, monthGbBySource } =
    useAdminMonthData(currentPlatforms, storageHistory);
  const { filteredPlatforms, selectPlatform } = useStorageSearch(
    currentPlatforms,
    searchTerm,
    searchSubmitRef,
    onSelectPlatform
  );

  const { chartTextColor, chartTooltipBg, chartTooltipText, chartGridColor } =
    getChartThemeColors(lightTheme);

  // Aplica el filtro "Top N"/"Todas" sobre las plataformas en vivo
  const storageChartPlatforms = useMemo(() => {
    if (storageFilter === 'all') return currentPlatforms;
    const limit = Number(storageFilter);
    if (!Number.isFinite(limit) || limit <= 0) return currentPlatforms;
    return currentPlatforms.slice(0, limit);
  }, [currentPlatforms, storageFilter]);

  // Mismas plataformas que storageChartPlatforms (el "Top N"/"Todas" se
  // sigue decidiendo por el storage EN VIVO, no cambia con el mes elegido),
  // pero reordenadas de mayor a menor según el GB del mes elegido.
  const monthSortedStorageChartPlatforms = useMemo(() => {
    return [...storageChartPlatforms].sort((a, b) => {
      const gbA = monthGbBySource.get(a.source) ?? -1;
      const gbB = monthGbBySource.get(b.source) ?? -1;
      return gbB - gbA;
    });
  }, [storageChartPlatforms, monthGbBySource]);

  // Construye el dataset del gráfico de barras (GB por plataforma, mes elegido)
  const currentComparisonData = useMemo(
    () => ({
      labels: monthSortedStorageChartPlatforms.map((platform) => formatPlatformDisplayName(platform.name)),
      datasets: [
        {
          label: `Contenido total (${formatMonthLabel(selectedMonth)})`,
          data: monthSortedStorageChartPlatforms.map((platform) => monthGbBySource.get(platform.source) ?? null),
          backgroundColor: monthSortedStorageChartPlatforms.map((platform) => platform.color),
          borderRadius: 10,
          maxBarThickness: 56,
        },
      ],
    }),
    [monthSortedStorageChartPlatforms, monthGbBySource, selectedMonth]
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
            <p className="eyebrow">Cuotas de Almacenamiento</p>
            <h3 className="card-title">
              Empresas vs. contenido total ({formatMonthLabel(selectedMonth)})
              <InfoHint text='Este GB solo cuenta lo que Moodle expone por Web Services: contenido de curso, copias de seguridad, entregas de tareas y adjuntos de foro — no incluye banco de preguntas, archivos privados de usuario, imágenes de curso/categoría, caché, logs ni el tamaño de la base de datos, por lo que puede ser menor que el "Tamaño total" del propio admin de Moodle o del panel de hosting.' />
            </h3>
            <p className="panel-description">
              Contenido total en GB por plataforma Moodle del mes elegido en "Mes" (arriba a la
              derecha), calculado desde el histórico real sincronizado de cada empresa.
            </p>
            <div className="chart-filter-row">
              <span className="chart-filter-label">Mostrar:</span>
              <ToggleGroup
                type="single"
                value={storageFilter}
                onValueChange={(value) => value && setStorageFilter(value)}
                aria-label="Filtro gráfico almacenamiento"
              >
                {STORAGE_FILTER_OPTIONS.map((option) => (
                  <ToggleGroupItem key={option.value} value={option.value}>
                    {option.label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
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
            <div className="global-panel-badge">
              <span className="global-panel-badge-label">Plataformas</span>
              <strong className="global-panel-badge-value">{storageChartPlatforms.length}</strong>
            </div>
          </div>
        </div>

        <div
          className="chart-container chart-container-global"
          style={{ minHeight: Math.max(360, storageChartPlatforms.length * 34) }}
        >
          <Bar
            data={currentComparisonData}
            options={{
              responsive: true,
              maintainAspectRatio: false,
              indexAxis: 'y',
              onClick: (event, activeElements, chart) =>
                handleBarChartClick(event, activeElements, chart, monthSortedStorageChartPlatforms, selectPlatform),
              onHover: handleBarChartHover,
              plugins: {
                legend: { display: false },
                tooltip: {
                  backgroundColor: chartTooltipBg,
                  titleColor: chartTooltipText,
                  bodyColor: chartTooltipText,
                  padding: 12,
                  callbacks: {
                    // Tooltip: GB del mes + gasto estimado (plan contratado + recargo por exceso)
                    label: (context) => {
                      const platform = monthSortedStorageChartPlatforms[context.dataIndex];
                      const monthGb = platform ? monthGbBySource.get(platform.source) ?? null : null;
                      const plan =
                        platform && hostingPlans.find((hp) => hp.key === platform.hostingPlanKey);
                      const spend =
                        plan && monthGb !== null ? computeSpendForGb(monthGb, plan, extraGbRate) : null;
                      const lines = [monthGb !== null ? formatGigabytes(monthGb) : 'Sin datos este mes'];
                      if (platform?.cif) lines.push(`CIF: ${platform.cif}`);
                      if (platform?.clientName) lines.push(`Cliente: ${platform.clientName}`);
                      if (spend) {
                        lines.push(`Plan contratado: ${spend.plan.name} (${spend.plan.diskGb} GB)`);
                        if (spend.overGb > 0) lines.push(`Supera el plan en ${formatGigabytes(spend.overGb)}`);
                        lines.push(`Gasto mensual: ${formatCurrencyPrecise(spend.withIpc, 'EUR')}`);
                      }
                      return lines;
                    },
                  },
                },
                datalabels: {
                  display: true,
                  color: chartTextColor,
                  anchor: 'end',
                  align: 'end',
                  font: { size: 11, family: CHART_FONT_FAMILY, weight: '600' },
                  formatter: (value) => (value === null || value === undefined ? 'Sin datos' : formatGigabytes(Number(value))),
                },
              },
              scales: {
                x: {
                  beginAtZero: true,
                  grace: '12%',
                  ticks: {
                    color: chartTextColor,
                    font: { size: 11, family: CHART_FONT_FAMILY },
                    callback: (value) => formatGigabytes(Number(value)),
                  },
                  grid: { color: chartGridColor },
                  border: { display: false },
                },
                y: {
                  ticks: {
                    color: chartTextColor,
                    font: { size: 11, family: CHART_FONT_FAMILY },
                    autoSkip: false,
                  },
                  grid: { display: false },
                  border: { display: false },
                },
              },
            }}
          />
        </div>
        <p className="chart-click-hint">
          Haz clic en una barra o en el nombre de la empresa para abrir su detalle.
        </p>
      </div>
    </div>
  );
}
