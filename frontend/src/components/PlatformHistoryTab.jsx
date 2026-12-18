import { useEffect, useMemo, useState } from 'react';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  Title,
  Tooltip,
  Legend,
} from 'chart.js';
import { Bar, Line } from 'react-chartjs-2';
import { getPlatformHistory, getPlatformStorageSummary } from '../api';
import { formatPlatformDisplayName } from '@/lib/utils';
import {
  formatGigabytes,
  formatCurrency,
  formatCurrencyCompact,
  formatMonthLabel,
  getQuarterKey,
  getYearKey,
  formatPeriodLabel,
  hasMarginData,
} from '@/lib/formatters';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

// Registra los elementos de Chart.js que usan los gráficos de línea y barras
ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  Title,
  Tooltip,
  Legend
);

// Pestaña de detalle de una plataforma: histórico mensual/trimestral/anual de
// almacenamiento y margen (basado en los snapshots guardados), con selector de rango
// y de granularidad. Vive dentro del detalle de plataforma, junto a Insights y Top Users.
const CHART_FONT_FAMILY = "'Poppins', sans-serif";
const GROUP_BY_OPTIONS = [
  { value: 'month', label: 'Mes' },
  { value: 'quarter', label: 'Trimestre' },
  { value: 'year', label: 'Año' },
];

// Color de barra según si el margen del período es negativo o positivo
function getMarginColor(value) {
  return value < 0 ? '#34547A' : '#4E7EA5';
}

// Agrupa los snapshots mensuales en trimestres o años cuando groupBy no es 'month'.
// Cada grupo se queda con el último snapshot de almacenamiento del período (totalGb)
// y suma los valores financieros (income/cost/margin) solo de los meses que tenían
// configuración financiera completa, para no falsear el margen con meses sin cobro.
function buildGroupedPoints(points, groupBy) {
  if (groupBy === 'month') {
    // Sin agrupar: cada snapshot mensual pasa casi tal cual, solo normalizado
    return points.map((point) => ({
      ...point,
      key: point.month,
      label: formatMonthLabel(point.month),
      totalGb: Number(point.totalGb || 0),
      income: point.hasFinancialConfig ? Number(point.income || 0) : null,
      cost: point.hasFinancialConfig ? Number(point.cost || 0) : null,
      margin: point.hasFinancialConfig ? Number(point.margin || 0) : null,
      monthsCount: 1,
      financialMonthsCount: point.hasFinancialConfig ? 1 : 0,
      hasPartialFinancialConfig: false,
    }));
  }

  // Acumulador por clave de período (trimestre o año)
  const groups = new Map();

  points.forEach((point) => {
    const key = groupBy === 'quarter' ? getQuarterKey(point.month) : getYearKey(point.month);
    const pointHasFinancialConfig = Boolean(point.hasFinancialConfig);
    const existing = groups.get(key);

    // Primer mes del período: se crea el grupo con sus valores iniciales
    if (!existing) {
      groups.set(key, {
        ...point,
        key,
        label: formatPeriodLabel(key, groupBy),
        totalGb: Number(point.totalGb || 0),
        income: pointHasFinancialConfig ? Number(point.income || 0) : 0,
        cost: pointHasFinancialConfig ? Number(point.cost || 0) : 0,
        margin: pointHasFinancialConfig ? Number(point.margin || 0) : 0,
        monthsCount: 1,
        financialMonthsCount: pointHasFinancialConfig ? 1 : 0,
        hasFinancialConfig: pointHasFinancialConfig,
        hasPartialFinancialConfig: false,
      });
      return;
    }

    // Mes siguiente del mismo período: se actualiza con el snapshot más reciente
    // (totalGb queda con el último valor, no se suma) y se acumulan montos financieros
    existing.totalGb = Number(point.totalGb || 0);
    existing.month = point.month;
    existing.currency = point.currency || existing.currency;
    existing.monthlyCharge = point.monthlyCharge ?? existing.monthlyCharge;
    existing.monthsCount += 1;

    if (pointHasFinancialConfig) {
      existing.financialMonthsCount += 1;
      existing.income += Number(point.income || 0);
      existing.cost += Number(point.cost || 0);
      existing.margin += Number(point.margin || 0);
    }
  });

  // hasPartialFinancialConfig marca períodos donde solo algunos meses tenían
  // configuración financiera, para avisar que el margen mostrado es incompleto
  return Array.from(groups.values()).map((group) => ({
    ...group,
    income: group.financialMonthsCount > 0 ? group.income : null,
    cost: group.financialMonthsCount > 0 ? group.cost : null,
    margin: group.financialMonthsCount > 0 ? group.margin : null,
    hasFinancialConfig:
      group.monthsCount > 0 && group.financialMonthsCount === group.monthsCount,
    hasPartialFinancialConfig:
      group.financialMonthsCount > 0 && group.financialMonthsCount < group.monthsCount,
  }));
}

// Texto del encabezado según la granularidad elegida
function getViewDescription(groupBy) {
  if (groupBy === 'quarter') return 'Evolución trimestral';
  if (groupBy === 'year') return 'Evolución anual';
  return 'Evolución mensual';
}

// Descripción del gráfico de almacenamiento según granularidad
function getStorageDescription(groupBy) {
  if (groupBy === 'quarter') {
    return 'Evolución del contenido total almacenado al cierre de cada trimestre.';
  }

  if (groupBy === 'year') {
    return 'Evolución del contenido total almacenado al cierre de cada año.';
  }

  return 'Evolución del contenido total almacenado por mes.';
}

// Descripción del gráfico de margen; aclara el supuesto de costo fijo de USD 1/GB
function getMarginDescription(groupBy) {
  if (groupBy === 'quarter') {
    return 'Margen acumulado por trimestre calculado a partir del cobro fijo y un costo global de USD 1 por GB.';
  }

  if (groupBy === 'year') {
    return 'Margen acumulado por año calculado a partir del cobro fijo y un costo global de USD 1 por GB.';
  }

  return 'Margen mensual calculado a partir del cobro fijo y un costo global de USD 1 por GB.';
}

export default function PlatformHistoryTab({ moodleSource, platformName, userRole, lightTheme = false }) {
  // Paleta de los gráficos: se adapta si la pestaña se muestra en tema claro
  const chartTextColor = lightTheme ? '#011932' : '#C9D6EA';
  const chartTooltipBg = lightTheme ? '#FFFFFF' : '#01264C';
  const chartTooltipText = lightTheme ? '#011932' : '#FFFFFF';

  // Granularidad de la vista (mes/trimestre/año) y rango de períodos seleccionado
  const [groupBy, setGroupBy] = useState('month');
  const [rangeStartKey, setRangeStartKey] = useState('');
  const [rangeEndKey, setRangeEndKey] = useState('');
  const [summary, setSummary] = useState(null);
  const [history, setHistory] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Carga resumen actual + histórico al cambiar de plataforma; isMounted evita
  // actualizar el estado si el componente se desmontó antes de que responda la API
  useEffect(() => {
    let isMounted = true;

    if (!moodleSource) {
      setSummary(null);
      setHistory(null);
      setError(null);
      setLoading(false);
      return undefined;
    }

    setLoading(true);
    setError(null);

    Promise.all([
      getPlatformStorageSummary({ moodleSource }),
      getPlatformHistory({ moodleSource }),
    ])
      .then(([summaryResponse, historyResponse]) => {
        if (!isMounted) return;

        setSummary(
          Array.isArray(summaryResponse) ? summaryResponse[0] || null : null
        );
        setHistory(historyResponse || null);
      })
      .catch((err) => {
        if (!isMounted) return;
        setSummary(null);
        setHistory(null);
        setError(
          err?.message ||
            'No se pudo cargar el histórico de la plataforma seleccionada.'
        );
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [moodleSource]);


  // Snapshots mensuales ordenados cronológicamente (la API no garantiza el orden)
  const allPoints = useMemo(
    () =>
      [...(history?.points || [])].sort((a, b) =>
        String(a.month || '').localeCompare(String(b.month || ''))
      ),
    [history]
  );

  // Puntos agrupados según la granularidad elegida (mes/trimestre/año)
  const groupedPoints = useMemo(
    () => buildGroupedPoints(allPoints, groupBy),
    [allPoints, groupBy]
  );

  // Opciones para los selectores "Desde"/"Hasta"
  const periodOptions = useMemo(
    () =>
      groupedPoints.map((point) => ({
        value: point.key,
        label: point.label,
      })),
    [groupedPoints]
  );

  // Al cambiar granularidad o plataforma, resetea el rango para cubrir todo el histórico
  useEffect(() => {
    if (!groupedPoints.length) {
      setRangeStartKey('');
      setRangeEndKey('');
      return;
    }

    setRangeStartKey(groupedPoints[0].key);
    setRangeEndKey(groupedPoints[groupedPoints.length - 1].key);
  }, [groupBy, moodleSource, groupedPoints]);

  // Recorta groupedPoints al rango seleccionado; normaliza índices por si el usuario
  // elige "Desde" posterior a "Hasta" o alguna clave ya no existe en la lista
  const filteredPoints = useMemo(
    () => {
      if (!groupedPoints.length) return [];

      const startIndex = groupedPoints.findIndex((point) => point.key === rangeStartKey);
      const endIndex = groupedPoints.findIndex((point) => point.key === rangeEndKey);
      const safeStartIndex = startIndex >= 0 ? startIndex : 0;
      const safeEndIndex = endIndex >= 0 ? endIndex : groupedPoints.length - 1;
      const normalizedStartIndex = Math.min(safeStartIndex, safeEndIndex);
      const normalizedEndIndex = Math.max(safeStartIndex, safeEndIndex);

      return groupedPoints.slice(normalizedStartIndex, normalizedEndIndex + 1);
    },
    [groupedPoints, rangeEndKey, rangeStartKey]
  );

  // Las stat cards priorizan el summary en vivo y caen al último snapshot como respaldo
  const effectiveCurrency = summary?.currency || history?.currency || 'CLP';
  const latestPoint = allPoints.length ? allPoints[allPoints.length - 1] : null;
  const currentStorageGb = summary?.totalGb ?? latestPoint?.totalGb ?? 0;
  const currentCharge = summary?.monthlyCharge ?? latestPoint?.monthlyCharge ?? null;
  const currentCost = summary?.cost ?? latestPoint?.cost ?? null;
  const currentMargin = summary?.margin ?? latestPoint?.margin ?? null;
  const snapshotsCount = allPoints.length;
  const canViewSnapshots = userRole === 'admin';
  const isFullRangeSelected =
    groupedPoints.length > 0 &&
    rangeStartKey === groupedPoints[0]?.key &&
    rangeEndKey === groupedPoints[groupedPoints.length - 1]?.key;
  const selectedPeriodLabel = !filteredPoints.length
    ? 'Sin datos'
    : isFullRangeSelected
      ? 'Todo el rango'
      : filteredPoints.length === 1
        ? filteredPoints[0].label
        : `${filteredPoints[0].label} → ${filteredPoints[filteredPoints.length - 1].label}`;
  // marginReady: hay al menos un período con datos financieros para graficar
  // marginHasGaps: algunos períodos del rango no tienen margen completo (se avisa al usuario)
  const marginReady = filteredPoints.some((point) => hasMarginData(point));
  const marginHasGaps = filteredPoints.some(
    (point) => !point.hasFinancialConfig || point.hasPartialFinancialConfig
  );
  const historyDescription = getViewDescription(groupBy);
  const storageChartDescription = getStorageDescription(groupBy);
  const marginChartDescription = getMarginDescription(groupBy);
  const marginDatasetLabel =
    groupBy === 'quarter'
      ? 'Margen trimestral'
      : groupBy === 'year'
        ? 'Margen anual'
        : 'Margen mensual';

  // Dataset del gráfico de línea (Chart.js) con el almacenamiento histórico
  const storageHistoryData = useMemo(
    () => ({
      labels: filteredPoints.map((point) => point.label),
      datasets: [
        {
          label: 'Almacenamiento total',
          data: filteredPoints.map((point) => point.totalGb),
          borderColor: '#19F7F1',
          backgroundColor: '#19F7F1',
          pointBackgroundColor: '#19F7F1',
          pointBorderColor: '#FFFFFF',
          pointBorderWidth: 2,
          pointHoverRadius: 6,
          pointRadius: 4,
          borderWidth: 3,
          tension: 0.28,
        },
      ],
    }),
    [filteredPoints]
  );

  // Dataset del gráfico de barras de margen; usa null (no 0) cuando falta
  // configuración financiera para que Chart.js deje el hueco visualmente
  const marginHistoryData = useMemo(
    () => ({
      labels: filteredPoints.map((point) => point.label),
      datasets: [
        {
          label: marginDatasetLabel,
          data: filteredPoints.map((point) =>
            hasMarginData(point) ? point.margin : null
          ),
          backgroundColor: filteredPoints.map((point) =>
            hasMarginData(point) ? getMarginColor(point.margin) : '#D5D9D9'
          ),
          borderColor: filteredPoints.map((point) =>
            hasMarginData(point) ? getMarginColor(point.margin) : '#D5D9D9'
          ),
          borderRadius: 8,
          maxBarThickness: 44,
        },
      ],
    }),
    [filteredPoints, marginDatasetLabel]
  );

  // Nombre formateado; si el histórico aún no trae platformName, usa el prop recibido
  const displayPlatformName =
    formatPlatformDisplayName(history?.platformName) || platformName;

  // Estados tempranos de carga/error antes de renderizar el contenido completo
  if (loading) return <p className="empty">Cargando histórico…</p>;
  if (error) return <p className="empty error">{error}</p>;

  return (
    <div className="section-stack detail-tab-content">
      <div className="card detail-chart-card">
        <div className="panel-header panel-header-compact panel-header-split">
          <div>
            <p className="eyebrow">Histórico</p>
            <h3 className="card-title">Almacenamiento y margen por período</h3>
            <p className="panel-description">
              {historyDescription} de la plataforma{' '}
              {displayPlatformName || 'seleccionada'}.
            </p>
          </div>
          {/* Controles de granularidad, rango Desde/Hasta y atajo "Todo" */}
          <div className="history-filter-panel">
            <div className="history-filter-group">
              <span className="chart-filter-label">Vista</span>
              <ToggleGroup
                type="single"
                value={groupBy}
                onValueChange={(value) => value && setGroupBy(value)}
                aria-label="Granularidad histórica"
              >
                {GROUP_BY_OPTIONS.map((option) => (
                  <ToggleGroupItem key={option.value} value={option.value}>
                    {option.label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
            <label className="history-filter-select-group">
              <span className="chart-filter-label">Desde</span>
              <Select
                value={rangeStartKey}
                onValueChange={setRangeStartKey}
                disabled={!periodOptions.length}
              >
                <SelectTrigger className="history-filter-select">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {periodOptions.map((option) => (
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
                value={rangeEndKey}
                onValueChange={setRangeEndKey}
                disabled={!periodOptions.length}
              >
                <SelectTrigger className="history-filter-select">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {periodOptions.map((option) => (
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
                value={isFullRangeSelected ? 'full' : ''}
                onValueChange={() => {
                  if (!groupedPoints.length) return;
                  setRangeStartKey(groupedPoints[0].key);
                  setRangeEndKey(groupedPoints[groupedPoints.length - 1].key);
                }}
              >
                <ToggleGroupItem value="full" disabled={!groupedPoints.length}>
                  Todo
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
          </div>
        </div>
        <p className="history-filter-summary">
          Vista actual:{' '}
          <strong>
            {GROUP_BY_OPTIONS.find((option) => option.value === groupBy)?.label}
          </strong>
          {' · '}
          Rango: <strong>{selectedPeriodLabel}</strong>
        </p>

        {/* Tarjetas con los valores actuales (no filtrados por el rango elegido) */}
        <div className="stats-grid">
          <div className="stat-box stat-box-total">
            <div className="stat-label">Almacenamiento actual</div>
            <div className="stat-value">{formatGigabytes(currentStorageGb)}</div>
          </div>
          <div className="stat-box stat-box-secondary">
            <div className="stat-label">Cobro mensual</div>
            <div className="stat-value">
              {formatCurrency(currentCharge, effectiveCurrency)}
            </div>
          </div>
          <div className="stat-box stat-box-secondary">
            <div className="stat-label">Costo actual</div>
            <div className="stat-value">
              {formatCurrency(currentCost, effectiveCurrency)}
            </div>
          </div>
          <div className="stat-box stat-box-secondary">
            <div className="stat-label">Margen actual</div>
            <div
              className={`stat-value ${
                Number.isFinite(currentMargin)
                  ? currentMargin < 0
                    ? 'stat-value-money-negative'
                    : 'stat-value-money-positive'
                  : ''
              }`}
            >
              {formatCurrency(currentMargin, effectiveCurrency)}
            </div>
          </div>
          {canViewSnapshots && (
            <div className="stat-box stat-box-secondary">
              <div className="stat-label">Snapshots</div>
              <div className="stat-value">{snapshotsCount}</div>
            </div>
          )}
        </div>

        {/* Aviso cuando la plataforma aún no tiene cobro mensual configurado */}
        {!summary?.hasFinancialConfig && (
          <div className="history-note history-note-warning">
            Configura el monto mensual para habilitar el cálculo de margen actual y
            futuro en esta plataforma.
          </div>
        )}
      </div>

      {/* Sin snapshots aún no hay nada que graficar */}
      {allPoints.length === 0 ? (
        <p className="empty">
          Aún no hay snapshots mensuales para{' '}
          {displayPlatformName || 'la plataforma seleccionada'}.
          Ejecuta una sincronización para generar el primer histórico.
        </p>
      ) : (
        <>
          <div className="card detail-chart-card">
            <div className="panel-header panel-header-compact">
              <div>
                <p className="eyebrow">Gráfico 1</p>
                <h3 className="card-title">Historial de almacenamiento</h3>
                <p className="panel-description">{storageChartDescription}</p>
              </div>
            </div>
            {/* Gráfico 1: evolución del almacenamiento */}
            <div className="chart-container">
              <Line
                data={storageHistoryData}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  interaction: {
                    mode: 'index',
                    intersect: false,
                  },
                  plugins: {
                    legend: { display: false },
                    tooltip: {
                      backgroundColor: chartTooltipBg,
                      titleColor: chartTooltipText,
                      bodyColor: chartTooltipText,
                      padding: 12,
                      callbacks: {
                        label: (context) => formatGigabytes(context.raw),
                      },
                    },
                  },
                  scales: {
                    x: {
                      ticks: {
                        color: chartTextColor,
                        font: { size: 11, family: CHART_FONT_FAMILY },
                      },
                      grid: {
                        display: false,
                      },
                      border: {
                        display: false,
                      },
                    },
                    y: {
                      beginAtZero: true,
                      ticks: {
                        color: chartTextColor,
                        font: { size: 11, family: CHART_FONT_FAMILY },
                        callback: (value) => formatGigabytes(Number(value)),
                      },
                      grid: {
                        color: 'rgba(240, 243, 252, 0.10)',
                      },
                      border: {
                        display: false,
                      },
                    },
                  },
                }}
              />
            </div>
          </div>

          <div className="card detail-chart-card">
            <div className="panel-header panel-header-compact">
              <div>
                <p className="eyebrow">Gráfico 2</p>
                <h3 className="card-title">Historial de margen</h3>
                <p className="panel-description">{marginChartDescription}</p>
              </div>
            </div>

            {/* Gráfico 2: margen por período; solo se muestra si hay datos financieros */}
            {marginReady ? (
              <div className="chart-container">
                <Bar
                  data={marginHistoryData}
                  options={{
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: {
                      legend: { display: false },
                      tooltip: {
                        backgroundColor: chartTooltipBg,
                        titleColor: chartTooltipText,
                        bodyColor: chartTooltipText,
                        padding: 12,
                        callbacks: {
                          // Tooltip de la barra: distingue margen completo vs. parcial vs. sin datos
                          label: (context) => {
                            const point = filteredPoints[context.dataIndex];
                            if (!hasMarginData(point)) {
                              return 'Configuración financiera pendiente';
                            }

                            return `${point.hasPartialFinancialConfig ? 'Margen parcial' : 'Margen'}: ${formatCurrency(
                              point.margin,
                              point.currency || effectiveCurrency
                            )}`;
                          },
                          afterLabel: (context) => {
                            const point = filteredPoints[context.dataIndex];
                            if (!hasMarginData(point)) return [];

                            const details = [
                              `Ingreso: ${formatCurrency(
                                point.income,
                                point.currency || effectiveCurrency
                              )}`,
                              `Costo: ${formatCurrency(
                                point.cost,
                                point.currency || effectiveCurrency
                              )}`,
                            ];

                            if (point.hasPartialFinancialConfig) {
                              details.unshift(
                                'Incluye sólo meses con configuración financiera completa.'
                              );
                            }

                            return details;
                          },
                        },
                      },
                    },
                    scales: {
                      x: {
                        ticks: {
                          color: chartTextColor,
                          font: { size: 11, family: CHART_FONT_FAMILY },
                        },
                        grid: {
                          display: false,
                        },
                        border: {
                          display: false,
                        },
                      },
                      y: {
                        beginAtZero: true,
                        ticks: {
                          color: chartTextColor,
                          font: { size: 11, family: CHART_FONT_FAMILY },
                          callback: (value) =>
                            formatCurrencyCompact(value, effectiveCurrency),
                        },
                        grid: {
                          color: 'rgba(240, 243, 252, 0.10)',
                        },
                        border: {
                          display: false,
                        },
                      },
                    },
                  }}
                />
              </div>
            ) : (
              <p className="empty">
                No hay datos financieros suficientes en la vista y rango
                seleccionados para mostrar el margen histórico.
              </p>
            )}

            {marginReady && marginHasGaps && (
              <p className="history-note">
                Algunos períodos no muestran barra completa porque todavía no tenían
                configuración financiera suficiente.
              </p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
