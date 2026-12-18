import { useEffect, useMemo, useState } from 'react';
import { Line } from 'react-chartjs-2';
import { formatPlatformDisplayName } from '@/lib/utils';
import { formatGigabytes } from '@/lib/formatters';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useGlobalStorageData } from './storage/useGlobalStorageData';
import { useStorageSearch } from './storage/useStorageSearch';
import { StorageSyncBanner } from './storage/StorageSyncBanner';
import {
  CHART_FONT_FAMILY,
  GLOBAL_HISTORY_GROUP_BY_OPTIONS,
  getChartThemeColors,
  getPlatformColor,
  getLineColor,
  buildGroupedGlobalStoragePoints,
  buildGroupedPlatformStoragePoints,
  getGlobalHistoryDescription,
} from './storage/sharedHelpers';

// Vista "Histórico global de consumos": solo el Gráfico 2 (línea de
// almacenamiento histórico por plataforma). Independiente de "Cuotas de
// Almacenamiento" (ya no comparte el filtro Top N/Todas, que antes vivía en
// esa otra sección y también afectaba a este gráfico) y de "Márgenes" (que
// ahora tiene su propio selector de rango, ya no "anclado" a este).
export default function HistoricoConsumosPage({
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
  const { currentPlatforms, storageHistory, loading, error, lastSyncLabel } = useGlobalStorageData({
    refreshKey,
    awakelabOnly,
  });
  const { filteredPlatforms, selectPlatform } = useStorageSearch(
    currentPlatforms,
    searchTerm,
    searchSubmitRef,
    onSelectPlatform
  );

  const { chartTextColor, chartTooltipBg, chartTooltipText, chartGridColor, chartLegendText, chartLegendDimmed } =
    getChartThemeColors(lightTheme);

  const [storageHistoryGroupBy, setStorageHistoryGroupBy] = useState('month');
  const [storageHistoryRangeStartKey, setStorageHistoryRangeStartKey] = useState('');
  const [storageHistoryRangeEndKey, setStorageHistoryRangeEndKey] = useState('');
  const [isolatedHistorySource, setIsolatedHistorySource] = useState(null);
  const [hoveredHistorySource, setHoveredHistorySource] = useState(null);

  // Agrupa los snapshots diarios en puntos de día/semana/mes según la vista elegida
  const globalStorageHistoryGroupedPoints = useMemo(() => {
    const points = Array.isArray(storageHistory?.points) ? storageHistory.points : [];
    return buildGroupedGlobalStoragePoints(points, storageHistoryGroupBy);
  }, [storageHistory, storageHistoryGroupBy]);

  const globalStorageHistoryPeriodOptions = useMemo(
    () =>
      globalStorageHistoryGroupedPoints.map((point) => ({
        value: point.key,
        label: point.label,
      })),
    [globalStorageHistoryGroupedPoints]
  );

  // Al cambiar la granularidad, resetea el rango "Desde/Hasta" a todo el histórico disponible
  useEffect(() => {
    if (!globalStorageHistoryGroupedPoints.length) {
      setStorageHistoryRangeStartKey('');
      setStorageHistoryRangeEndKey('');
      return;
    }

    setStorageHistoryRangeStartKey(globalStorageHistoryGroupedPoints[0].key);
    setStorageHistoryRangeEndKey(
      globalStorageHistoryGroupedPoints[globalStorageHistoryGroupedPoints.length - 1].key
    );
  }, [storageHistoryGroupBy, globalStorageHistoryGroupedPoints]);

  // Recorta los puntos agrupados al rango Desde/Hasta elegido (normaliza si están invertidos)
  const globalStorageHistoryPoints = useMemo(() => {
    if (!globalStorageHistoryGroupedPoints.length) return [];

    const startIndex = globalStorageHistoryGroupedPoints.findIndex(
      (point) => point.key === storageHistoryRangeStartKey
    );
    const endIndex = globalStorageHistoryGroupedPoints.findIndex(
      (point) => point.key === storageHistoryRangeEndKey
    );
    const safeStartIndex = startIndex >= 0 ? startIndex : 0;
    const safeEndIndex = endIndex >= 0 ? endIndex : globalStorageHistoryGroupedPoints.length - 1;
    const normalizedStartIndex = Math.min(safeStartIndex, safeEndIndex);
    const normalizedEndIndex = Math.max(safeStartIndex, safeEndIndex);

    return globalStorageHistoryGroupedPoints.slice(normalizedStartIndex, normalizedEndIndex + 1);
  }, [globalStorageHistoryGroupedPoints, storageHistoryRangeEndKey, storageHistoryRangeStartKey]);

  // Combina plataformas activas (con su color ya asignado) y plataformas solo
  // presentes en el histórico (p. ej. dadas de baja), preservando el orden actual
  const storageHistoryPlatforms = useMemo(() => {
    const historyPlatforms = Array.isArray(storageHistory?.platforms) ? storageHistory.platforms : [];
    if (!historyPlatforms.length) return [];

    const historyBySource = new Map(historyPlatforms.map((platform) => [platform.source, platform]));
    const orderedPlatforms = [];
    const usedSources = new Set();

    currentPlatforms.forEach((platform) => {
      const historyPlatform = historyBySource.get(platform.source);
      if (!historyPlatform) return;

      orderedPlatforms.push({ ...historyPlatform, color: platform.color });
      usedSources.add(platform.source);
    });

    historyPlatforms.forEach((platform, index) => {
      if (usedSources.has(platform.source)) return;
      // Si el checkbox "Solo plataformas administradas por Awakelab" está
      // marcado, currentPlatforms ya viene filtrado por provider === 'Awakelab'
      // — sin este mismo filtro aquí, una plataforma no-Awakelab sin fila en
      // currentPlatforms (p. ej. inactiva) se colaría igualmente por esta rama.
      if (awakelabOnly && platform.provider !== 'Awakelab') return;

      orderedPlatforms.push({ ...platform, color: getPlatformColor(orderedPlatforms.length + index) });
    });

    return orderedPlatforms;
  }, [storageHistory, currentPlatforms, awakelabOnly]);

  const isGlobalHistoryFullRangeSelected =
    globalStorageHistoryGroupedPoints.length > 0 &&
    storageHistoryRangeStartKey === globalStorageHistoryGroupedPoints[0]?.key &&
    storageHistoryRangeEndKey ===
      globalStorageHistoryGroupedPoints[globalStorageHistoryGroupedPoints.length - 1]?.key;

  const selectedGlobalHistoryLabel = !globalStorageHistoryPoints.length
    ? 'Sin datos'
    : isGlobalHistoryFullRangeSelected
      ? 'Todo el rango'
      : globalStorageHistoryPoints.length === 1
        ? globalStorageHistoryPoints[0].label
        : `${globalStorageHistoryPoints[0].label} → ${
            globalStorageHistoryPoints[globalStorageHistoryPoints.length - 1].label
          }`;

  const globalHistoryDescription = getGlobalHistoryDescription(storageHistoryGroupBy);

  const selectedGlobalHistoryKeys = useMemo(
    () => globalStorageHistoryPoints.map((point) => point.key),
    [globalStorageHistoryPoints]
  );

  // Arma un dataset de línea por plataforma; aplica estilos "atenuado/oculto"
  // cuando hay una plataforma aislada (clic) o resaltada (hover)
  const globalStorageHistoryDatasets = useMemo(() => {
    if (!selectedGlobalHistoryKeys.length) return [];

    let solidColorCounter = 0;
    let dashedColorCounter = 0;

    return storageHistoryPlatforms
      .map((platform, index) => {
        const groupedPoints = buildGroupedPlatformStoragePoints(
          Array.isArray(platform.points) ? platform.points : [],
          storageHistoryGroupBy
        );
        const groupedPointsByKey = new Map(groupedPoints.map((point) => [point.key, point]));
        const data = selectedGlobalHistoryKeys.map((key) => groupedPointsByKey.get(key)?.totalGb ?? null);

        if (data.every((value) => value === null)) return null;

        const isDashed = index % 2 === 1;
        const color = isDashed ? getLineColor(dashedColorCounter++) : getLineColor(solidColorCounter++);
        const isClickIsolated = Boolean(isolatedHistorySource);
        const isHoverFocused = !isClickIsolated && Boolean(hoveredHistorySource);
        const isFocused =
          (isClickIsolated && platform.source === isolatedHistorySource) ||
          (isHoverFocused && platform.source === hoveredHistorySource);
        const isDimmed = (isClickIsolated || isHoverFocused) && !isFocused;
        const isHidden = isClickIsolated && !isFocused;

        return {
          label: formatPlatformDisplayName(platform.name),
          source: platform.source,
          data,
          borderColor: isHidden ? 'transparent' : isDimmed ? 'rgba(201, 214, 234, 0.15)' : color,
          backgroundColor: color,
          borderDash: isDashed ? [6, 4] : [],
          pointBackgroundColor: isHidden ? 'transparent' : isDimmed ? 'rgba(201, 214, 234, 0.15)' : color,
          pointBorderColor: isHidden ? 'transparent' : '#FFFFFF',
          pointBorderWidth: 1.5,
          pointHoverRadius: 6,
          pointHitRadius: 12,
          pointRadius: isHidden ? 0 : 3,
          borderWidth: isHidden ? 0 : isFocused ? 3 : isDimmed ? 1 : 2,
          tension: 0.28,
          fill: false,
          spanGaps: true,
        };
      })
      .filter(Boolean);
  }, [selectedGlobalHistoryKeys, storageHistoryPlatforms, storageHistoryGroupBy, isolatedHistorySource, hoveredHistorySource]);

  const globalStorageHistoryData = useMemo(
    () => ({
      labels: globalStorageHistoryPoints.map((point) => point.label),
      datasets: globalStorageHistoryDatasets,
    }),
    [globalStorageHistoryDatasets, globalStorageHistoryPoints]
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
            <p className="eyebrow">Histórico global de consumos</p>
            <h3 className="card-title">Historial global de almacenamiento</h3>
            <p className="panel-description">{globalHistoryDescription}</p>
          </div>
          <div className="history-filter-panel">
            <div className="history-filter-group">
              <span className="chart-filter-label">Vista</span>
              <ToggleGroup
                type="single"
                value={storageHistoryGroupBy}
                onValueChange={(value) => value && setStorageHistoryGroupBy(value)}
                aria-label="Granularidad histórico global"
              >
                {GLOBAL_HISTORY_GROUP_BY_OPTIONS.map((option) => (
                  <ToggleGroupItem key={option.value} value={option.value}>
                    {option.label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
            <label className="history-filter-select-group">
              <span className="chart-filter-label">Desde</span>
              <Select
                value={storageHistoryRangeStartKey}
                onValueChange={setStorageHistoryRangeStartKey}
                disabled={!globalStorageHistoryPeriodOptions.length}
              >
                <SelectTrigger className="history-filter-select">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {globalStorageHistoryPeriodOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            <label className="history-filter-select-group">
              <span className="chart-filter-label">Hasta</span>
              <Select
                value={storageHistoryRangeEndKey}
                onValueChange={setStorageHistoryRangeEndKey}
                disabled={!globalStorageHistoryPeriodOptions.length}
              >
                <SelectTrigger className="history-filter-select">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {globalStorageHistoryPeriodOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            <div className="history-filter-group history-filter-action">
              <span className="chart-filter-label">Rango</span>
              <ToggleGroup
                type="single"
                value={isGlobalHistoryFullRangeSelected ? 'full' : ''}
                onValueChange={() => {
                  if (!globalStorageHistoryGroupedPoints.length) return;
                  setStorageHistoryRangeStartKey(globalStorageHistoryGroupedPoints[0].key);
                  setStorageHistoryRangeEndKey(
                    globalStorageHistoryGroupedPoints[globalStorageHistoryGroupedPoints.length - 1].key
                  );
                }}
              >
                <ToggleGroupItem value="full" disabled={!globalStorageHistoryGroupedPoints.length}>
                  Todo
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
          </div>
        </div>
        <p className="history-filter-summary">
          Vista actual:{' '}
          <strong>
            {GLOBAL_HISTORY_GROUP_BY_OPTIONS.find((option) => option.value === storageHistoryGroupBy)?.label}
          </strong>
          {' · '}
          Rango: <strong>{selectedGlobalHistoryLabel}</strong>
        </p>

        {!globalStorageHistoryPoints.length || !globalStorageHistoryDatasets.length ? (
          <p className="empty">
            Aún no hay snapshots globales suficientes para mostrar el historial de almacenamiento.
          </p>
        ) : (
          <div
            className="chart-container chart-container-line-xl"
            onMouseLeave={() => setHoveredHistorySource(null)}
          >
            {isolatedHistorySource && (
              <button
                type="button"
                className="chart-isolate-clear"
                onClick={() => setIsolatedHistorySource(null)}
              >
                Mostrar todas las plataformas
              </button>
            )}
            <Line
              data={globalStorageHistoryData}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                interaction: { mode: 'nearest', axis: 'xy', intersect: true },
                onClick: (event, activeElements, chart) => {
                  if (!activeElements.length) {
                    setIsolatedHistorySource(null);
                    return;
                  }
                  const dataset = chart.data.datasets[activeElements[0].datasetIndex];
                  if (!dataset?.source) return;
                  setIsolatedHistorySource((prev) => (prev === dataset.source ? null : dataset.source));
                },
                onHover: (event, activeElements, chart) => {
                  if (event?.native && chart?.canvas) {
                    chart.canvas.style.cursor = activeElements.length ? 'pointer' : 'default';
                  }
                  if (isolatedHistorySource) return;
                  if (!activeElements.length) {
                    setHoveredHistorySource((prev) => (prev === null ? prev : null));
                    return;
                  }
                  const dataset = chart.data.datasets[activeElements[0].datasetIndex];
                  setHoveredHistorySource((prev) => (prev === dataset?.source ? prev : dataset?.source || null));
                },
                plugins: {
                  legend: {
                    display: true,
                    position: 'bottom',
                    labels: {
                      usePointStyle: true,
                      boxWidth: 8,
                      boxHeight: 8,
                      padding: 14,
                      color: chartLegendText,
                      font: { size: 11, family: CHART_FONT_FAMILY },
                      generateLabels: (chart) => {
                        const focusedSource = isolatedHistorySource || hoveredHistorySource;
                        return chart.data.datasets.map((dataset, index) => {
                          const isFocused = !focusedSource || dataset.source === focusedSource;
                          const color = isFocused ? dataset.backgroundColor : chartLegendDimmed;
                          return {
                            text: dataset.label,
                            fillStyle: color,
                            strokeStyle: color,
                            fontColor: chartLegendText,
                            lineWidth: 0,
                            pointStyle: 'circle',
                            hidden: false,
                            datasetIndex: index,
                          };
                        });
                      },
                    },
                    onClick: (_event, legendItem, legend) => {
                      const dataset = legend.chart.data.datasets[legendItem.datasetIndex];
                      if (!dataset?.source) return;
                      setIsolatedHistorySource((prev) => (prev === dataset.source ? null : dataset.source));
                    },
                  },
                  tooltip: {
                    backgroundColor: chartTooltipBg,
                    titleColor: chartTooltipText,
                    bodyColor: chartTooltipText,
                    padding: 12,
                    callbacks: {
                      label: (context) => `${context.dataset.label}: ${formatGigabytes(context.raw)}`,
                    },
                  },
                },
                scales: {
                  x: {
                    ticks: { color: chartTextColor, font: { size: 11, family: CHART_FONT_FAMILY } },
                    grid: { display: false },
                    border: { display: false },
                  },
                  y: {
                    beginAtZero: true,
                    ticks: {
                      color: chartTextColor,
                      font: { size: 11, family: CHART_FONT_FAMILY },
                      callback: (value) => formatGigabytes(Number(value)),
                    },
                    grid: { color: chartGridColor },
                    border: { display: false },
                  },
                },
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
