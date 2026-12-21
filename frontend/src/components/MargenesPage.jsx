import { useEffect, useMemo, useState } from 'react';
import { Bar } from 'react-chartjs-2';
import { formatPlatformDisplayName } from '@/lib/utils';
import { formatCurrency, formatCurrencyCompact, hasMarginData } from '@/lib/formatters';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useGlobalStorageData } from './storage/useGlobalStorageData';
import { useStorageSearch } from './storage/useStorageSearch';
import { useMarginPricingByYear } from './storage/useMarginPricingByYear';
import { StorageSyncBanner } from './storage/StorageSyncBanner';
import {
  CHART_FONT_FAMILY,
  MARGIN_FILTER_OPTIONS,
  GLOBAL_HISTORY_GROUP_BY_OPTIONS,
  getChartThemeColors,
  getPlatformColor,
  getMarginColor,
  buildGroupedGlobalStoragePoints,
  buildGroupedPlatformFinancialPoints,
  computeGbBasedMarginPoints,
  getGlobalMarginDescription,
  handleBarChartClick,
  handleBarChartHover,
} from './storage/sharedHelpers';

// Vista "Márgenes de ganancia y pérdida": solo el Gráfico 3. Antes compartía
// el rango/agrupación con "Histórico global de consumos" ("anclado al
// histórico global") porque vivían en la misma página; ahora que son páginas
// separadas, tiene su PROPIO selector de rango/agrupación independiente.
export default function MargenesPage({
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

  const { chartTextColor, chartTooltipBg, chartTooltipText, chartGridColor } =
    getChartThemeColors(lightTheme);

  const { infraCostRate } = useMarginPricingByYear(storageHistory);
  // GB de base de datos por plataforma, usado junto con infraCostRate para el
  // coste real: realDbGb (lectura real del reader de Aurora) tiene prioridad
  // sobre estimatedDbGb (placeholder/provisional) en cuanto existe.
  const estimatedDbGbBySource = useMemo(
    () =>
      new Map(
        currentPlatforms.map((platform) => [
          platform.source,
          platform.realDbGb ?? platform.estimatedDbGb,
        ])
      ),
    [currentPlatforms]
  );

  const [storageHistoryGroupBy, setStorageHistoryGroupBy] = useState('month');
  const [storageHistoryRangeStartKey, setStorageHistoryRangeStartKey] = useState('');
  const [storageHistoryRangeEndKey, setStorageHistoryRangeEndKey] = useState('');
  const [marginFilter, setMarginFilter] = useState('all');

  // Combina plataformas activas con su histórico, preservando el orden/color de currentPlatforms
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
      // Mismo motivo que en HistoricoConsumosPage: sin este filtro, una
      // plataforma no-Awakelab sin fila en currentPlatforms se colaría
      // igualmente por esta rama pese al checkbox marcado.
      if (awakelabOnly && platform.provider !== 'Awakelab') return;

      orderedPlatforms.push({ ...platform, color: getPlatformColor(orderedPlatforms.length + index) });
    });

    return orderedPlatforms;
  }, [storageHistory, currentPlatforms, awakelabOnly]);

  // Agrupa los puntos del histórico global según la granularidad elegida (mes/trimestre/etc.)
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

  // Reinicia el rango seleccionado a "todo" cada vez que cambia la granularidad o los puntos disponibles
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

  // Recorta los puntos agrupados al rango Desde/Hasta elegido (normalizando si están invertidos)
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

  const globalMarginDescription = getGlobalMarginDescription(storageHistoryGroupBy);

  const selectedGlobalHistoryKeySet = useMemo(
    () => new Set(globalStorageHistoryPoints.map((point) => point.key)),
    [globalStorageHistoryPoints]
  );

  // Calcula ingreso/costo/margen por plataforma en el rango seleccionado, basado en GB consumidos y plan de hosting
  const marginPlatforms = useMemo(() => {
    if (!selectedGlobalHistoryKeySet.size) return [];

    return storageHistoryPlatforms
      .map((platform, index) => {
        const gbBasedPoints = computeGbBasedMarginPoints(
          Array.isArray(platform.points) ? platform.points : [],
          estimatedDbGbBySource.get(platform.source),
          infraCostRate
        );
        const groupedPoints = buildGroupedPlatformFinancialPoints(gbBasedPoints, storageHistoryGroupBy);
        const filteredPoints = groupedPoints.filter((point) => selectedGlobalHistoryKeySet.has(point.key));

        if (!filteredPoints.length) return null;

        const financialPoints = filteredPoints.filter(hasMarginData);
        const hasFinancialData = financialPoints.length > 0;
        const latestPoint = filteredPoints[filteredPoints.length - 1];

        return {
          id: platform.source || `margin-platform-${index}`,
          source: platform.source,
          name: platform.name,
          color: platform.color || getPlatformColor(index),
          currency: latestPoint?.currency || financialPoints[0]?.currency || 'USD',
          income: hasFinancialData
            ? financialPoints.reduce((sum, point) => sum + Number(point.income || 0), 0)
            : null,
          cost: hasFinancialData
            ? financialPoints.reduce((sum, point) => sum + Number(point.cost || 0), 0)
            : null,
          margin: hasFinancialData
            ? financialPoints.reduce((sum, point) => sum + Number(point.margin || 0), 0)
            : null,
          hasFinancialConfig: filteredPoints.length > 0 && filteredPoints.every((point) => point.hasFinancialConfig),
          hasPartialFinancialConfig:
            filteredPoints.some((point) => point.hasPartialFinancialConfig) ||
            (hasFinancialData && filteredPoints.some((point) => !point.hasFinancialConfig)),
        };
      })
      .filter(Boolean)
      // Bug preexistente (de antes de dividir Administración en 4 páginas):
      // Number.isFinite(Number(platform.margin)) NO excluye margin: null,
      // porque Number(null) da 0 y 0 sí es finito — así que una plataforma
      // sin margen calculable se colaba igual con una barra en 0. Con
      // Number.isFinite(platform.margin) (sin el Number() de en medio),
      // null correctamente no pasa el filtro.
      .filter((platform) => Number.isFinite(platform.margin))
      .sort((a, b) => {
        if ((b.margin || 0) !== (a.margin || 0)) {
          return (b.margin || 0) - (a.margin || 0);
        }
        return a.name.localeCompare(b.name);
      });
  }, [
    selectedGlobalHistoryKeySet,
    storageHistoryPlatforms,
    storageHistoryGroupBy,
    estimatedDbGbBySource,
    infraCostRate,
  ]);

  // "Pendiente" ahora significa "no se pudo calcular margen en el rango
  // elegido" — por falta de plan asignado, de ingreso configurado, o porque
  // el ingreso está en una moneda distinta a EUR (el plan de hosting siempre
  // cobra en EUR, y no se mezclan monedas sin convertir) — no solo "sin
  // monto mensual cobrado" como antes.
  const pendingFinancialPlatforms = useMemo(() => {
    const platformsWithMargin = new Set(marginPlatforms.map((platform) => platform.source));
    return currentPlatforms.filter((platform) => !platformsWithMargin.has(platform.source));
  }, [currentPlatforms, marginPlatforms]);

  // Filtra el set de plataformas con margen según el toggle "todas/positivo/negativo"
  const marginChartPlatforms = useMemo(() => {
    if (marginFilter === 'positive') {
      return marginPlatforms.filter((platform) => Number(platform.margin || 0) >= 0);
    }
    if (marginFilter === 'negative') {
      return marginPlatforms.filter((platform) => Number(platform.margin || 0) < 0);
    }
    return marginPlatforms;
  }, [marginPlatforms, marginFilter]);

  // Monedas distintas presentes en el set filtrado; si hay más de una, el gráfico no se muestra (no se mezclan monedas)
  const marginCurrencies = useMemo(
    () => Array.from(new Set(marginChartPlatforms.map((platform) => platform.currency).filter(Boolean))),
    [marginChartPlatforms]
  );

  // Dataset del gráfico de barras, con color por margen positivo/negativo
  const marginComparisonData = useMemo(
    () => ({
      labels: marginChartPlatforms.map((platform) => formatPlatformDisplayName(platform.name)),
      datasets: [
        {
          label: 'Margen del rango seleccionado',
          data: marginChartPlatforms.map((platform) => platform.margin || 0),
          backgroundColor: marginChartPlatforms.map((platform) => getMarginColor(platform.margin || 0)),
          borderColor: marginChartPlatforms.map((platform) => getMarginColor(platform.margin || 0)),
          borderRadius: 10,
          maxBarThickness: 56,
        },
      ],
    }),
    [marginChartPlatforms]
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

  const sharedMarginCurrency = marginCurrencies[0] || 'CLP';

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
            <p className="eyebrow">Márgenes de ganancia y pérdida</p>
            <h3 className="card-title">Empresas vs. margen del rango seleccionado</h3>
            <p className="panel-description">{globalMarginDescription}</p>
            <div className="chart-filter-row">
              <span className="chart-filter-label">Ver:</span>
              <ToggleGroup
                type="single"
                value={marginFilter}
                onValueChange={(value) => value && setMarginFilter(value)}
                aria-label="Filtro gráfico margen"
              >
                {MARGIN_FILTER_OPTIONS.map((option) => (
                  <ToggleGroupItem key={option.value} value={option.value}>
                    {option.label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          </div>
          <div className="history-filter-panel">
            <div className="history-filter-group">
              <span className="chart-filter-label">Vista</span>
              <ToggleGroup
                type="single"
                value={storageHistoryGroupBy}
                onValueChange={(value) => value && setStorageHistoryGroupBy(value)}
                aria-label="Granularidad margen"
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
          </div>
        </div>
        <p className="history-filter-summary">
          Vista:{' '}
          <strong>
            {GLOBAL_HISTORY_GROUP_BY_OPTIONS.find((option) => option.value === storageHistoryGroupBy)?.label}
          </strong>
          {' · '}
          Rango: <strong>{selectedGlobalHistoryLabel}</strong>
        </p>

        {pendingFinancialPlatforms.length > 0 && (
          <div className="history-note history-note-warning">
            Configuración financiera pendiente en:{' '}
            <strong>{pendingFinancialPlatforms.map((platform) => formatPlatformDisplayName(platform.name)).join(', ')}</strong>.
          </div>
        )}

        {!marginPlatforms.length ? (
          <p className="empty">
            Todavía no hay plataformas con monto mensual configurado para mostrar
            el margen del rango seleccionado.
          </p>
        ) : !marginChartPlatforms.length ? (
          <p className="empty">
            No hay plataformas que coincidan con el filtro actual del gráfico de margen
            para el rango seleccionado.
          </p>
        ) : marginCurrencies.length > 1 ? (
          <p className="empty">
            El gráfico global de margen sólo se muestra cuando todas las plataformas
            comparadas en el rango seleccionado usan la misma moneda. Monedas detectadas:{' '}
            {marginCurrencies.join(', ')}.
          </p>
        ) : (
          <>
            <div
              className="chart-container chart-container-global"
              style={{ minHeight: Math.max(360, marginChartPlatforms.length * 34) }}
            >
              <Bar
                data={marginComparisonData}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  indexAxis: 'y',
                  onClick: (event, activeElements, chart) =>
                    handleBarChartClick(event, activeElements, chart, marginChartPlatforms, selectPlatform),
                  onHover: handleBarChartHover,
                  plugins: {
                    legend: { display: false },
                    tooltip: {
                      backgroundColor: chartTooltipBg,
                      titleColor: chartTooltipText,
                      bodyColor: chartTooltipText,
                      padding: 12,
                      callbacks: {
                        label: (context) => {
                          const platform = marginChartPlatforms[context.dataIndex];
                          return `Margen: ${formatCurrency(platform.margin, platform.currency)}`;
                        },
                        afterLabel: (context) => {
                          const platform = marginChartPlatforms[context.dataIndex];
                          return [
                            `Ingreso: ${formatCurrency(platform.income, platform.currency)}`,
                            `Costo: ${formatCurrency(platform.cost, platform.currency)}`,
                          ];
                        },
                      },
                    },
                  },
                  scales: {
                    x: {
                      beginAtZero: true,
                      ticks: {
                        color: chartTextColor,
                        font: { size: 11, family: CHART_FONT_FAMILY },
                        callback: (value) => formatCurrencyCompact(value, sharedMarginCurrency),
                      },
                      grid: { color: chartGridColor },
                      border: { display: false },
                    },
                    y: {
                      ticks: { color: chartTextColor, font: { size: 11, family: CHART_FONT_FAMILY }, autoSkip: false },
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
          </>
        )}
      </div>
    </div>
  );
}
