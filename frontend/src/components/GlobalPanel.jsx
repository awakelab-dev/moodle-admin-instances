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
import ChartDataLabels from 'chartjs-plugin-datalabels';
import { Bar, Line } from 'react-chartjs-2';
import { Settings } from 'lucide-react';
import { getGlobalStorageHistory, getPlatformStorageSummary, getHostingPlans, getHostingExtraGbRate } from '../api';
import { formatPlatformDisplayName } from '@/lib/utils';
import {
  formatGigabytes,
  formatCurrency,
  formatCurrencyPrecise,
  formatCurrencyCompact,
  formatMonthLabel,
  getQuarterKey,
  getYearKey,
  formatPeriodLabel,
  hasMarginData,
} from '@/lib/formatters';
import { downloadXlsx } from '@/lib/excel';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table';

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  Title,
  Tooltip,
  Legend,
  ChartDataLabels
);
// chartjs-plugin-datalabels se aplica a TODOS los charts de la app una vez
// registrado aquí (el registro de Chart.js es global, no por archivo) — sin
// este default, Dashboard/InsightsTab/CourseSizeTab/TopUsersTab empezarían a
// mostrar etiquetas no pedidas en sus propios gráficos. Se desactiva por
// defecto y solo se reactiva explícitamente en el gráfico de almacenamiento
// de abajo (options.plugins.datalabels de ese <Bar>).
ChartJS.defaults.set('plugins.datalabels', { display: false });

// Vista "Storage": panel global que compara todas las plataformas Moodle configuradas
// (almacenamiento actual, histórico de almacenamiento y margen financiero por rango de
// fechas). Es la pantalla principal a la que se llega desde el sidebar; desde aquí se
// navega al detalle de una plataforma (Insights/Histórico/Top Users) o a Configuración.
const CHART_FONT_FAMILY = "'Poppins', sans-serif";
const PLATFORM_COLORS = [
  '#19F7F1',
  '#0FCED3',
  '#0ABCC9',
  '#0B93AA',
  '#11EAEA',
  '#17DCE8',
  '#0DBFD1',
  '#0AA0B5',
  '#158FA8',
  '#1C7FA0',
  '#2670A0',
  '#3B6996',
  '#2E8CA6',
  '#12B8C4',
  '#0E9CB0',
  '#21AEBE',
  '#1A7A94',
  '#2E6E9A',
  '#3D82AE',
  '#14C2CE',
  '#0C88A0',
  '#248AA8',
  '#1BA8B8',
  '#2F76AE',
];
const LINE_CATEGORICAL_COLORS = [
  '#19F7F1',
  '#FF6B6B',
  '#FFD93D',
  '#6BCB77',
  '#9B72F2',
  '#FF8FD8',
  '#4D96FF',
  '#FF9F45',
  '#2FE3C0',
  '#D6D9E8',
];

function getLineColor(index) {
  return LINE_CATEGORICAL_COLORS[index % LINE_CATEGORICAL_COLORS.length];
}

const STORAGE_FILTER_OPTIONS = [
  { value: '5', label: 'Top 5' },
  { value: '10', label: 'Top 10' },
  { value: 'all', label: 'Todas' },
];

function formatRelativeSync(completedAt) {
  if (!completedAt) return 'Actualizado: nunca sincronizado';

  const diffMs = Date.now() - new Date(completedAt).getTime();
  if (!Number.isFinite(diffMs) || diffMs < 0) return 'Actualizado: justo ahora';

  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return 'Actualizado: hace instantes';
  if (minutes < 60) return `Actualizado: hace ${minutes} ${minutes === 1 ? 'minuto' : 'minutos'}`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Actualizado: hace ${hours} ${hours === 1 ? 'hora' : 'horas'}`;

  const days = Math.floor(hours / 24);
  return `Actualizado: hace ${days} ${days === 1 ? 'día' : 'días'}`;
}

const MARGIN_FILTER_OPTIONS = [
  { value: 'all', label: 'Todas' },
  { value: 'positive', label: 'Ganancia' },
  { value: 'negative', label: 'Pérdida' },
];
const GLOBAL_HISTORY_GROUP_BY_OPTIONS = [
  { value: 'month', label: 'Mes' },
  { value: 'quarter', label: 'Trimestre' },
  { value: 'year', label: 'Año' },
];

// Agrupa los puntos globales de almacenamiento (suma de todas las plataformas) en
// trimestres o años. Igual que en PlatformHistoryTab, pero sin datos financieros: cada
// grupo se queda con totalGb/platformCount del último punto del período.
function buildGroupedGlobalStoragePoints(points, groupBy) {
  const sortedPoints = [...points].sort((a, b) =>
    String(a.month || '').localeCompare(String(b.month || ''))
  );

  if (groupBy === 'month') {
    return sortedPoints.map((point) => ({
      ...point,
      key: point.month,
      label: formatMonthLabel(point.month),
      totalGb: Number(point.totalGb || 0),
      platformCount: Number(point.platformCount || 0),
    }));
  }

  const groups = new Map();

  sortedPoints.forEach((point) => {
    const key = groupBy === 'quarter' ? getQuarterKey(point.month) : getYearKey(point.month);
    const existing = groups.get(key);

    if (!existing) {
      groups.set(key, {
        ...point,
        key,
        label: formatPeriodLabel(key, groupBy),
        totalGb: Number(point.totalGb || 0),
        platformCount: Number(point.platformCount || 0),
      });
      return;
    }

    existing.month = point.month;
    existing.totalGb = Number(point.totalGb || 0);
    existing.totalBytes = Number(point.totalBytes || 0);
    existing.platformCount = Number(point.platformCount || 0);
  });

  return Array.from(groups.values());
}

// Igual que buildGroupedGlobalStoragePoints pero para el histórico de una sola
// plataforma dentro del gráfico comparativo (una serie por plataforma).
function buildGroupedPlatformStoragePoints(points, groupBy) {
  const sortedPoints = [...points].sort((a, b) =>
    String(a.month || '').localeCompare(String(b.month || ''))
  );

  if (groupBy === 'month') {
    return sortedPoints.map((point) => ({
      ...point,
      key: point.month,
      label: formatMonthLabel(point.month),
      totalGb: Number(point.totalGb || 0),
    }));
  }

  const groups = new Map();

  sortedPoints.forEach((point) => {
    const key = groupBy === 'quarter' ? getQuarterKey(point.month) : getYearKey(point.month);
    const existing = groups.get(key);

    if (!existing) {
      groups.set(key, {
        ...point,
        key,
        label: formatPeriodLabel(key, groupBy),
        totalGb: Number(point.totalGb || 0),
      });
      return;
    }

    existing.month = point.month;
    existing.totalGb = Number(point.totalGb || 0);
    existing.totalBytes = Number(point.totalBytes || 0);
  });

  return Array.from(groups.values());
}

// Versión financiera del agrupador anterior: además de totalGb, acumula
// income/cost/margin por plataforma, solo contando los meses con configuración
// financiera completa (financialMonthsCount), y marca hasPartialFinancialConfig
// cuando el grupo mezcla meses con y sin esa configuración (para avisar en la UI).
function buildGroupedPlatformFinancialPoints(points, groupBy) {
  const sortedPoints = [...points].sort((a, b) =>
    String(a.month || '').localeCompare(String(b.month || ''))
  );

  if (groupBy === 'month') {
    return sortedPoints.map((point) => ({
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

  const groups = new Map();

  sortedPoints.forEach((point) => {
    const key = groupBy === 'quarter' ? getQuarterKey(point.month) : getYearKey(point.month);
    const pointHasFinancialConfig = Boolean(point.hasFinancialConfig);
    const existing = groups.get(key);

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

function getGlobalHistoryDescription(groupBy) {
  if (groupBy === 'quarter') {
    return 'Comparativa del almacenamiento por empresa al cierre de cada trimestre. Cada línea representa una plataforma distinta.';
  }

  if (groupBy === 'year') {
    return 'Comparativa del almacenamiento por empresa al cierre de cada año. Cada línea representa una plataforma distinta.';
  }

  return 'Comparativa mensual del almacenamiento por empresa. Cada línea representa una plataforma distinta.';
}

function getGlobalMarginDescription(groupBy) {
  if (groupBy === 'quarter') {
    return 'Comparativa del margen acumulado por empresa para los trimestres seleccionados, usando los mismos filtros del histórico global y un costo global de USD 1 por GB.';
  }

  if (groupBy === 'year') {
    return 'Comparativa del margen acumulado por empresa para los años seleccionados, usando los mismos filtros del histórico global y un costo global de USD 1 por GB.';
  }

  return 'Comparativa del margen por empresa para los meses seleccionados, usando los mismos filtros del histórico global y un costo global de USD 1 por GB.';
}

function getClosestTickIndex(scale, pixel) {
  if (!scale?.ticks?.length) return -1;

  const tickPixels = scale.ticks.map((_, index) => scale.getPixelForTick(index));
  let closestIndex = -1;
  let closestDistance = Number.POSITIVE_INFINITY;

  tickPixels.forEach((tickPixel, index) => {
    const distance = Math.abs(tickPixel - pixel);
    if (distance < closestDistance) {
      closestDistance = distance;
      closestIndex = index;
    }
  });

  return closestIndex;
}

function getCanvasEventPosition(event, chart) {
  if (typeof event?.x === 'number' && typeof event?.y === 'number') {
    return { x: event.x, y: event.y };
  }

  const nativeEvent = event?.native || event;
  if (typeof nativeEvent?.offsetX === 'number' && typeof nativeEvent?.offsetY === 'number') {
    return { x: nativeEvent.offsetX, y: nativeEvent.offsetY };
  }

  const rect = chart?.canvas?.getBoundingClientRect?.();
  if (
    rect &&
    typeof nativeEvent?.clientX === 'number' &&
    typeof nativeEvent?.clientY === 'number'
  ) {
    return {
      x: nativeEvent.clientX - rect.left,
      y: nativeEvent.clientY - rect.top,
    };
  }

  return null;
}

function isHorizontalChartLabelArea(position, chart) {
  const yScale = chart?.scales?.y;
  const chartArea = chart?.chartArea;
  if (!position || !yScale || !chartArea) return false;

  const withinVerticalBounds =
    position.y >= yScale.top - 18 && position.y <= yScale.bottom + 18;
  const withinHorizontalBounds =
    position.x >= 0 && position.x <= chartArea.left;

  return withinHorizontalBounds && withinVerticalBounds;
}

// El plan que se muestra es el CONTRATADO (platform.hostingPlanKey, el que
// se asigna a mano en Configuración → Plataformas) — lo que cambia solo
// según el uso real es lo que GASTA: precio base del plan + GB que superan
// el límite del plan × precio de "pago por uso extra" de ese año. Así, p.
// ej. Ibecon (plan PROFESSIONAL, 50GB) usando solo 30GB gasta el precio
// base del plan (no se le cambia de plan), pero si llegase a usar 60GB
// pagaría el base + 10GB extra al precio de la tabla de uso extra.
// plan.priceWithIpc y extraGbRate.priceWithIpc son precios ANUALES (misma
// tabla que mandó el cliente, "TABLA PLANES Y PRECIOS HOSTING: EVOLUCIÓN DE
// PRECIOS" — Basic 2026 = 643,82 €/año, no al mes). Para un GASTO MENSUAL
// hay que dividir ambos entre 12 antes de combinarlos con el excedente de
// ese mes; de lo contrario "Gasto mensual" salía igual al precio anual
// completo (bug encontrado por QA el 2026-12-02).
const MONTHS_PER_YEAR = 12;

// Gasto MENSUAL de un GB concreto bajo un plan (no necesariamente el actual
// de la plataforma): precio base del plan prorrateado al mes + GB que
// superan su límite al precio de "pago por uso extra" de ese mismo año,
// también prorrateado al mes. Reutilizada para el mes seleccionado, el
// acumulado del año y la proyección de fin de año.
function computeSpendForGb(gb, plan, extraGbRate) {
  if (!plan) return null;
  const overGb = Math.max(0, (gb || 0) - plan.diskGb);
  const monthlyBase = plan.priceWithIpc / MONTHS_PER_YEAR;
  const monthlyExtraRate = extraGbRate ? extraGbRate.priceWithIpc / MONTHS_PER_YEAR : 0;
  const extraWithIpc = overGb * monthlyExtraRate;
  return {
    plan,
    overGb,
    extraWithIpc: Math.round(extraWithIpc * 100) / 100,
    withIpc: Math.round((monthlyBase + extraWithIpc) * 100) / 100,
  };
}

function computeSpend(platform, hostingPlans, extraGbRate) {
  const plan = hostingPlans.find((hp) => hp.key === platform.hostingPlanKey);
  if (!plan) return null;
  return computeSpendForGb(platform.currentStorageGb, plan, extraGbRate);
}

// Suma el "Gasto mensual" real (plan + excedente) de enero del año dado hasta
// el mes indicado (inclusive), usando solo los meses que tengan snapshot —
// los meses sin dato se omiten de la suma, no se interpolan.
function computeYearToDateSpend(points, plan, extraGbRate, year, uptoMonth) {
  if (!plan) return null;
  let total = 0;
  let monthsCounted = 0;
  for (let m = 1; m <= uptoMonth; m++) {
    const key = `${year}-${String(m).padStart(2, '0')}`;
    const point = (points || []).find((p) => p.month === key);
    if (!point) continue;
    const spend = computeSpendForGb(Number(point.totalGb || 0), plan, extraGbRate);
    total += spend.withIpc;
    monthsCounted++;
  }
  return {
    total: Math.round(total * 100) / 100,
    monthsCounted,
    monthsExpected: uptoMonth,
  };
}

// Regresión lineal simple (GB por mes) sobre los meses disponibles del año en
// curso, extrapolada a diciembre — sirve para avisar si convendría subir de
// plan antes de que acabe el año, no es un dato real.
function linearRegressionSlope(xs, ys) {
  const n = xs.length;
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - meanX) * (ys[i] - meanY);
    den += (xs[i] - meanX) ** 2;
  }
  const slope = den === 0 ? 0 : num / den;
  return { slope, intercept: meanY - slope * meanX };
}

function computeYearEndProjection(points, plan, extraGbRate, year) {
  const yearPoints = (points || [])
    .filter((p) => p.month?.startsWith(`${year}-`))
    .map((p) => ({ monthIndex: Number(p.month.slice(5, 7)), gb: Number(p.totalGb || 0) }))
    .sort((a, b) => a.monthIndex - b.monthIndex);
  if (yearPoints.length < 2 || !plan) return null;
  const { slope, intercept } = linearRegressionSlope(
    yearPoints.map((p) => p.monthIndex),
    yearPoints.map((p) => p.gb)
  );
  const projectedGb = Math.max(0, slope * 12 + intercept);
  const spend = computeSpendForGb(projectedGb, plan, extraGbRate);
  return { projectedGb: Math.round(projectedGb * 100) / 100, ...spend };
}

// Exporta a Excel los mismos datos que ahora se ven directamente en el
// Gráfico 1 (CIF/cliente/plan/precio por plataforma, ver etiquetas del eje Y
// y del valor sobre cada barra) — sin tabla aparte, pedido explícitamente:
// los campos nuevos van DENTRO de este gráfico, no en una sección nueva.
async function exportStorageChartToExcel(adminTableRows, selectedMonth) {
  await downloadXlsx({
    filename: `administracion-${selectedMonth || new Date().toISOString().slice(0, 7)}.xlsx`,
    sheetName: 'Administración',
    columns: [
      { header: 'CIF', key: 'cif', width: 16 },
      { header: 'Cliente', key: 'clientName', width: 36 },
      { header: 'Plataforma', key: 'name', width: 28 },
      { header: 'Plan contratado', key: 'plan', width: 18 },
      { header: 'GB ocupados', key: 'usedGb', width: 14 },
      { header: 'Saldo', key: 'balance', width: 14 },
      { header: 'Gasto mensual', key: 'withIpc', width: 16 },
      { header: 'Recargo por excedente', key: 'extraWithIpc', width: 18 },
      { header: 'Acumulado año', key: 'ytdTotal', width: 16 },
      { header: 'Proyección fin de año (GB)', key: 'projectedGb', width: 20 },
      { header: 'Proyección fin de año (gasto)', key: 'projectedSpend', width: 20 },
    ],
    rows: adminTableRows.map((row) => ({
      cif: row.platform.cif || '',
      clientName: row.platform.clientName || '',
      name: formatPlatformDisplayName(row.platform.name),
      plan: row.plan?.name || '',
      usedGb: row.monthGb !== null ? Math.round(row.monthGb * 100) / 100 : '',
      balance: row.spend ? Math.round((row.spend.plan.diskGb - row.monthGb) * 100) / 100 : '',
      withIpc: row.spend?.withIpc ?? '',
      extraWithIpc: row.spend?.extraWithIpc ?? '',
      ytdTotal: row.ytd?.total ?? '',
      projectedGb: row.projection?.projectedGb ?? '',
      projectedSpend: row.projection?.withIpc ?? '',
    })),
  });
}

function getPlatformColor(index) {
  return PLATFORM_COLORS[index % PLATFORM_COLORS.length];
}

function getMarginColor(value) {
  return value < 0 ? '#34547A' : '#19F7F1';
}

export default function GlobalPanel({
  onSelectPlatform,
  onNavigateToConfig,
  refreshKey = 0,
  searchTerm = '',
  onSearchTermChange,
  searchSubmitRef,
  lightTheme = false,
  userRole,
}) {
  const isConfigViewer = userRole === 'config_viewer';
  const CURRENT_MONTH_KEY = new Date().toISOString().slice(0, 7);
  // Mes de referencia de la tabla de Administración (GB, saldo, gasto,
  // acumulado y proyección) — por defecto el mes actual, pero se puede ver
  // cualquier mes con snapshot disponible (ver availableMonths más abajo).
  // El año para el precio con IPC sale de este mes, no de un selector aparte.
  const [selectedMonth, setSelectedMonth] = useState(CURRENT_MONTH_KEY);
  const selectedMonthYear = Number(selectedMonth?.slice(0, 4)) || new Date().getFullYear();
  const selectedMonthNum = Number(selectedMonth?.slice(5, 7)) || 1;
  const [hostingPlans, setHostingPlans] = useState([]);
  const [extraGbRate, setExtraGbRate] = useState(null);

  useEffect(() => {
    getHostingPlans(selectedMonthYear)
      .then(setHostingPlans)
      .catch(() => setHostingPlans([]));
    getHostingExtraGbRate(selectedMonthYear)
      .then(setExtraGbRate)
      .catch(() => setExtraGbRate(null));
  }, [selectedMonthYear]);
  // Mismo motivo que en InsightsTab.jsx: Chart.js no lee variables CSS, así
  // que hace falta este set aparte para que los 3 gráficos sigan siendo
  // legibles con el tema claro. Los colores POR PLATAFORMA (PLATFORM_COLORS,
  // LINE_CATEGORICAL_COLORS) no se tocan — son una paleta categórica pensada
  // para distinguir series entre sí, no dependen del tema.
  const chartTextColor = lightTheme ? '#011932' : '#C9D6EA';
  const chartTooltipBg = lightTheme ? '#FFFFFF' : '#01264C';
  const chartTooltipText = lightTheme ? '#011932' : '#FFFFFF';
  const chartGridColor = lightTheme ? 'rgba(1, 25, 50, 0.08)' : 'rgba(240, 243, 252, 0.10)';
  const chartLegendText = lightTheme ? '#011932' : '#FFFFFF';
  const chartLegendDimmed = lightTheme ? 'rgba(1, 25, 50, 0.35)' : 'rgba(201, 214, 234, 0.55)';

  const [platformSummaries, setPlatformSummaries] = useState([]);
  const [storageHistory, setStorageHistory] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [storageFilter, setStorageFilter] = useState('all');
  const [storageHistoryGroupBy, setStorageHistoryGroupBy] = useState('month');
  const [storageHistoryRangeStartKey, setStorageHistoryRangeStartKey] = useState('');
  const [storageHistoryRangeEndKey, setStorageHistoryRangeEndKey] = useState('');
  const [marginFilter, setMarginFilter] = useState('all');
  const [lastSyncLabel, setLastSyncLabel] = useState('Actualizado: nunca sincronizado');
  const [isolatedHistorySource, setIsolatedHistorySource] = useState(null);
  const [hoveredHistorySource, setHoveredHistorySource] = useState(null);

  // La fecha de "Actualizado" refleja la sincronización individual más reciente
  // entre todas las plataformas (ya no existe una sincronización general).
  const latestSyncedAtMs = useMemo(() => {
    const timestamps = platformSummaries
      .map((p) => (p.lastSyncedAt ? new Date(p.lastSyncedAt).getTime() : null))
      .filter((ms) => Number.isFinite(ms));
    return timestamps.length ? Math.max(...timestamps) : null;
  }, [platformSummaries]);

  useEffect(() => {
    function refresh() {
      setLastSyncLabel(formatRelativeSync(latestSyncedAtMs));
    }
    refresh();
    const intervalId = setInterval(refresh, 60000);
    return () => clearInterval(intervalId);
  }, [latestSyncedAtMs]);

  useEffect(() => {
    let isMounted = true;

    setLoading(true);
    setError(null);

    Promise.all([getPlatformStorageSummary(), getGlobalStorageHistory()])
      .then(([summaryResponse, historyResponse]) => {
        if (!isMounted) return;
        setPlatformSummaries(Array.isArray(summaryResponse) ? summaryResponse : []);
        setStorageHistory(
          historyResponse && typeof historyResponse === 'object'
            ? historyResponse
            : null
        );
      })
      .catch((err) => {
        if (!isMounted) return;
        setPlatformSummaries([]);
        setStorageHistory(null);
        setError(
          err?.message || 'No se pudo cargar el panel global de plataformas.'
        );
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [refreshKey]);

  const currentPlatforms = useMemo(
    () =>
      [...platformSummaries]
        .map((platform, index) => ({
          ...platform,
          id: platform.source || `platform-${index}`,
          color: getPlatformColor(index),
          currentStorageGb: Number(platform.totalGb || 0),
        }))
        .sort((a, b) => {
          if (b.currentStorageGb !== a.currentStorageGb) {
            return b.currentStorageGb - a.currentStorageGb;
          }
          return a.name.localeCompare(b.name);
        }),
    [platformSummaries]
  );

  const filteredPlatforms = useMemo(() => {
    const normalizedTerm = searchTerm.trim().toLowerCase();

    if (!normalizedTerm) return [];
    return currentPlatforms.filter((platform) =>
      platform.name.toLowerCase().includes(normalizedTerm)
    );
  }, [currentPlatforms, searchTerm]);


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

  const globalStorageHistoryPoints = useMemo(() => {
    if (!globalStorageHistoryGroupedPoints.length) return [];

    const startIndex = globalStorageHistoryGroupedPoints.findIndex(
      (point) => point.key === storageHistoryRangeStartKey
    );
    const endIndex = globalStorageHistoryGroupedPoints.findIndex(
      (point) => point.key === storageHistoryRangeEndKey
    );
    const safeStartIndex = startIndex >= 0 ? startIndex : 0;
    const safeEndIndex =
      endIndex >= 0 ? endIndex : globalStorageHistoryGroupedPoints.length - 1;
    const normalizedStartIndex = Math.min(safeStartIndex, safeEndIndex);
    const normalizedEndIndex = Math.max(safeStartIndex, safeEndIndex);

    return globalStorageHistoryGroupedPoints.slice(
      normalizedStartIndex,
      normalizedEndIndex + 1
    );
  }, [
    globalStorageHistoryGroupedPoints,
    storageHistoryRangeEndKey,
    storageHistoryRangeStartKey,
  ]);

  const storageChartPlatforms = useMemo(() => {
    if (storageFilter === 'all') return currentPlatforms;

    const limit = Number(storageFilter);
    if (!Number.isFinite(limit) || limit <= 0) return currentPlatforms;

    return currentPlatforms.slice(0, limit);
  }, [currentPlatforms, storageFilter]);

  const pendingFinancialPlatforms = useMemo(
    () =>
      currentPlatforms.filter((platform) => !platform.hasFinancialConfig),
    [currentPlatforms]
  );

  const storageHistoryPlatforms = useMemo(() => {
    const historyPlatforms = Array.isArray(storageHistory?.platforms)
      ? storageHistory.platforms
      : [];
    if (!historyPlatforms.length) return [];

    const historyBySource = new Map(
      historyPlatforms.map((platform) => [platform.source, platform])
    );
    const orderedPlatforms = [];
    const usedSources = new Set();

    currentPlatforms.forEach((platform) => {
      const historyPlatform = historyBySource.get(platform.source);
      if (!historyPlatform) return;

      orderedPlatforms.push({
        ...historyPlatform,
        color: platform.color,
      });
      usedSources.add(platform.source);
    });

    historyPlatforms.forEach((platform, index) => {
      if (usedSources.has(platform.source)) return;

      orderedPlatforms.push({
        ...platform,
        color: getPlatformColor(orderedPlatforms.length + index),
      });
    });

    return orderedPlatforms;
  }, [storageHistory, currentPlatforms]);

  // Puntos mensuales {month, totalGb} de cada plataforma, indexados por
  // `source` (la URL) — fuente única para GB del mes elegido, acumulado
  // anual y proyección en la tabla de Administración de más abajo.
  const historyPointsBySource = useMemo(() => {
    const historyPlatforms = Array.isArray(storageHistory?.platforms)
      ? storageHistory.platforms
      : [];
    return new Map(historyPlatforms.map((platform) => [platform.source, platform.points || []]));
  }, [storageHistory]);

  // Meses con al menos un snapshot en cualquier plataforma, para el selector
  // de "Mes" de la tabla de Administración — si el mes actual todavía no
  // tiene snapshot (plataforma recién sincronizada o aún no corre el cron de
  // este mes), se añade igualmente para poder ver el storage en vivo.
  const adminMonthOptions = useMemo(() => {
    const months = new Set((storageHistory?.points || []).map((p) => p.month));
    months.add(CURRENT_MONTH_KEY);
    return Array.from(months).sort().reverse();
  }, [storageHistory, CURRENT_MONTH_KEY]);

  useEffect(() => {
    if (!adminMonthOptions.length) return;
    if (!adminMonthOptions.includes(selectedMonth)) {
      setSelectedMonth(adminMonthOptions[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adminMonthOptions]);

  // GB del mes elegido por plataforma (con fallback al storage en vivo si es
  // el mes actual y aún no hay snapshot de ese mes) — fuente única tanto
  // para la tabla de Administración como para las barras del Gráfico 1, así
  // ambas muestran siempre el mismo dato.
  const monthGbBySource = useMemo(() => {
    const map = new Map();
    currentPlatforms.forEach((platform) => {
      const points = historyPointsBySource.get(platform.source) || [];
      const monthPoint = points.find((p) => p.month === selectedMonth);
      const gb =
        monthPoint != null
          ? Number(monthPoint.totalGb || 0)
          : selectedMonth === CURRENT_MONTH_KEY
          ? platform.currentStorageGb
          : null;
      map.set(platform.source, gb);
    });
    return map;
  }, [currentPlatforms, historyPointsBySource, selectedMonth, CURRENT_MONTH_KEY]);

  // Una fila por plataforma con todo lo que necesita la tabla de
  // Administración: GB del mes elegido, gasto de ese mes, acumulado del año
  // hasta ese mes y proyección a diciembre del mismo año.
  const adminTableRows = useMemo(() => {
    return currentPlatforms.map((platform) => {
      const points = historyPointsBySource.get(platform.source) || [];
      const monthGb = monthGbBySource.get(platform.source) ?? null;
      const plan = hostingPlans.find((hp) => hp.key === platform.hostingPlanKey) || null;
      const spend =
        plan && monthGb !== null ? computeSpendForGb(monthGb, plan, extraGbRate) : null;
      const ytd = plan ? computeYearToDateSpend(points, plan, extraGbRate, selectedMonthYear, selectedMonthNum) : null;
      const projection = plan ? computeYearEndProjection(points, plan, extraGbRate, selectedMonthYear) : null;
      return { platform, monthGb, plan, spend, ytd, projection };
    });
  }, [currentPlatforms, historyPointsBySource, monthGbBySource, hostingPlans, extraGbRate, selectedMonthYear, selectedMonthNum]);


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
  const globalMarginDescription = getGlobalMarginDescription(storageHistoryGroupBy);
  const selectedGlobalHistoryKeys = useMemo(
    () => globalStorageHistoryPoints.map((point) => point.key),
    [globalStorageHistoryPoints]
  );
  const selectedGlobalHistoryKeySet = useMemo(
    () => new Set(selectedGlobalHistoryKeys),
    [selectedGlobalHistoryKeys]
  );

  const marginPlatforms = useMemo(() => {
    if (!selectedGlobalHistoryKeySet.size) return [];

    return storageHistoryPlatforms
      .map((platform, index) => {
        const groupedPoints = buildGroupedPlatformFinancialPoints(
          Array.isArray(platform.points) ? platform.points : [],
          storageHistoryGroupBy
        );
        const filteredPoints = groupedPoints.filter((point) =>
          selectedGlobalHistoryKeySet.has(point.key)
        );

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
          hasFinancialConfig:
            filteredPoints.length > 0 &&
            filteredPoints.every((point) => point.hasFinancialConfig),
          hasPartialFinancialConfig:
            filteredPoints.some((point) => point.hasPartialFinancialConfig) ||
            (hasFinancialData && filteredPoints.some((point) => !point.hasFinancialConfig)),
        };
      })
      .filter(Boolean)
      .filter((platform) => Number.isFinite(Number(platform.margin)))
      .sort((a, b) => {
        if ((b.margin || 0) !== (a.margin || 0)) {
          return (b.margin || 0) - (a.margin || 0);
        }
        return a.name.localeCompare(b.name);
      });
  }, [selectedGlobalHistoryKeySet, storageHistoryPlatforms, storageHistoryGroupBy]);

  const marginChartPlatforms = useMemo(() => {
    if (marginFilter === 'positive') {
      return marginPlatforms.filter((platform) => Number(platform.margin || 0) >= 0);
    }

    if (marginFilter === 'negative') {
      return marginPlatforms.filter((platform) => Number(platform.margin || 0) < 0);
    }

    return marginPlatforms;
  }, [marginPlatforms, marginFilter]);

  const marginCurrencies = useMemo(
    () =>
      Array.from(
        new Set(marginChartPlatforms.map((platform) => platform.currency).filter(Boolean))
      ),
    [marginChartPlatforms]
  );

  // Mismas plataformas que storageChartPlatforms (el "Top N"/"Todas" se
  // sigue decidiendo por el storage EN VIVO, no cambia con el mes elegido),
  // pero reordenadas de mayor a menor según el GB del mes elegido — si no,
  // al cambiar de mes las barras quedaban en el orden de "ahora mismo" y una
  // barra más corta aparecía encima de una más larga (visto por QA el
  // 2026-12-02). El color de cada plataforma no se recalcula aquí, viaja
  // con su objeto, así que no cambia al reordenar.
  const monthSortedStorageChartPlatforms = useMemo(() => {
    return [...storageChartPlatforms].sort((a, b) => {
      const gbA = monthGbBySource.get(a.source) ?? -1;
      const gbB = monthGbBySource.get(b.source) ?? -1;
      return gbB - gbA;
    });
  }, [storageChartPlatforms, monthGbBySource]);

  const currentComparisonData = useMemo(
    () => ({
      labels: monthSortedStorageChartPlatforms.map((platform) => formatPlatformDisplayName(platform.name)),
      datasets: [
        {
          label: `Contenido total (${formatMonthLabel(selectedMonth)})`,
          // GB del mes elegido en el selector de la cabecera (con el mismo
          // fallback al storage en vivo que la tabla de debajo) — así el
          // gráfico y la tabla siempre muestran el mismo dato. `null` (no 0)
          // cuando no hay snapshot de ese mes, para no dar a entender que la
          // plataforma está vacía — ver el formatter de datalabels y el
          // tooltip más abajo, que lo muestran como "Sin datos".
          data: monthSortedStorageChartPlatforms.map((platform) => monthGbBySource.get(platform.source) ?? null),
          backgroundColor: monthSortedStorageChartPlatforms.map((platform) => platform.color),
          borderRadius: 10,
          maxBarThickness: 56,
        },
      ],
    }),
    [monthSortedStorageChartPlatforms, monthGbBySource, selectedMonth]
  );

  const marginComparisonData = useMemo(
    () => ({
      labels: marginChartPlatforms.map((platform) => formatPlatformDisplayName(platform.name)),
      datasets: [
        {
          label: 'Margen del rango seleccionado',
          data: marginChartPlatforms.map((platform) => platform.margin || 0),
          backgroundColor: marginChartPlatforms.map((platform) =>
            getMarginColor(platform.margin || 0)
          ),
          borderColor: marginChartPlatforms.map((platform) =>
            getMarginColor(platform.margin || 0)
          ),
          borderRadius: 10,
          maxBarThickness: 56,
        },
      ],
    }),
    [marginChartPlatforms]
  );

  const storageHistoryChartPlatforms = useMemo(() => {
    if (storageFilter === 'all') return storageHistoryPlatforms;

    const allowedSources = new Set(storageChartPlatforms.map((platform) => platform.source));
    return storageHistoryPlatforms.filter((platform) => allowedSources.has(platform.source));
  }, [storageHistoryPlatforms, storageChartPlatforms, storageFilter]);

  const globalStorageHistoryDatasets = useMemo(() => {
    if (!selectedGlobalHistoryKeys.length) return [];

    let solidColorCounter = 0;
    let dashedColorCounter = 0;

    return storageHistoryChartPlatforms
      .map((platform, index) => {
        const groupedPoints = buildGroupedPlatformStoragePoints(
          Array.isArray(platform.points) ? platform.points : [],
          storageHistoryGroupBy
        );
        const groupedPointsByKey = new Map(
          groupedPoints.map((point) => [point.key, point])
        );
        const data = selectedGlobalHistoryKeys.map(
          (key) => groupedPointsByKey.get(key)?.totalGb ?? null
        );

        if (data.every((value) => value === null)) return null;

        const isDashed = index % 2 === 1;
        // Colores separados por estilo de línea: un color solo se repite entre una
        // línea sólida y una discontinua, nunca entre dos líneas del mismo estilo.
        const color = isDashed
          ? getLineColor(dashedColorCounter++)
          : getLineColor(solidColorCounter++);
        const isClickIsolated = Boolean(isolatedHistorySource);
        const isHoverFocused = !isClickIsolated && Boolean(hoveredHistorySource);
        const isFocused =
          (isClickIsolated && platform.source === isolatedHistorySource) ||
          (isHoverFocused && platform.source === hoveredHistorySource);
        const isDimmed = (isClickIsolated || isHoverFocused) && !isFocused;
        const isHidden = isClickIsolated && !isFocused;

        // No se fija la propiedad `order` del dataset: Chart.js ya dibuja las líneas en
        // el mismo orden que vienen en el array, y aquí el orden es el de
        // storageHistoryChartPlatforms (ranking por almacenamiento actual), que es el
        // orden que queremos también en la leyenda; forzar `order` solo complicaría
        // mantener leyenda y trazo sincronizados sin aportar nada visualmente.
        return {
          label: formatPlatformDisplayName(platform.name),
          source: platform.source,
          data,
          // rgba(201, 214, 234, 0.15): mismo azul claro del texto secundario del tema,
          // pero casi transparente, para que la línea/punto siga siendo visible de fondo
          // (referencia de escala) sin competir con la plataforma enfocada.
          borderColor: isHidden ? 'transparent' : isDimmed ? 'rgba(201, 214, 234, 0.15)' : color,
          backgroundColor: color,
          borderDash: isDashed ? [6, 4] : [],
          pointBackgroundColor: isHidden
            ? 'transparent'
            : isDimmed
              ? 'rgba(201, 214, 234, 0.15)'
              : color,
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
  }, [
    selectedGlobalHistoryKeys,
    storageHistoryChartPlatforms,
    storageHistoryGroupBy,
    isolatedHistorySource,
    hoveredHistorySource,
  ]);

  const globalStorageHistoryData = useMemo(
    () => ({
      labels: globalStorageHistoryPoints.map((point) => point.label),
      datasets: globalStorageHistoryDatasets,
    }),
    [globalStorageHistoryDatasets, globalStorageHistoryPoints]
  );

  function selectPlatform(platform) {
    onSelectPlatform?.({
      id: platform.id,
      name: platform.name,
      source: platform.source,
    });
  }

  useEffect(() => {
    if (searchSubmitRef) {
      searchSubmitRef.current = () => {
        if (!filteredPlatforms.length) return;
        selectPlatform(filteredPlatforms[0]);
      };
    }
  }, [filteredPlatforms, searchSubmitRef]);

  function handleBarChartClick(event, activeElements, chart, platforms) {
    if (activeElements.length) {
      selectPlatform(platforms[activeElements[0].index]);
      return;
    }

    const position = getCanvasEventPosition(event, chart);
    const yScale = chart?.scales?.y;
    if (!position || !yScale || !isHorizontalChartLabelArea(position, chart)) return;

    const labelIndex = getClosestTickIndex(yScale, position.y);
    if (labelIndex >= 0 && platforms[labelIndex]) {
      selectPlatform(platforms[labelIndex]);
    }
  }

  function handleBarChartHover(event, activeElements, chart) {
    const position = getCanvasEventPosition(event, chart);
    const isInteractiveLabel = isHorizontalChartLabelArea(position, chart);

    if (chart?.canvas) {
      chart.canvas.style.cursor =
        activeElements.length || isInteractiveLabel ? 'pointer' : 'default';
    }
  }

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
      <div className="global-panel-last-sync">
        <span>{lastSyncLabel}</span>
        {onNavigateToConfig && !isConfigViewer && (
          <button
            type="button"
            className="global-panel-sync-gear"
            onClick={onNavigateToConfig}
            title="Ir a Configuración para sincronizar plataformas"
            aria-label="Ir a Configuración para sincronizar plataformas"
          >
            <Settings size={16} />
          </button>
        )}
      </div>
      {searchTerm.trim() && (
        <div className="card">
          <div className="global-search-results">
            {filteredPlatforms.length ? (
              filteredPlatforms.map((platform) => (
                <button
                  key={platform.id}
                  type="button"
                  className="global-search-result"
                  onClick={() => selectPlatform(platform)}
                >
                  {formatPlatformDisplayName(platform.name)}
                </button>
              ))
            ) : (
              <span className="global-search-empty">
                No se encontraron plataformas que coincidan con tu búsqueda.
              </span>
            )}
          </div>
        </div>
      )}

      <div className="card">
        <div className="panel-header panel-header-compact panel-header-split">
          <div>
            <p className="eyebrow">Gráfico 1</p>
            <h3 className="card-title">Empresas vs. contenido total ({formatMonthLabel(selectedMonth)})</h3>
            <p className="panel-description">
              Contenido total en GB por plataforma Moodle del mes elegido en "Mes" (abajo a la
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
            <Button
              variant="outline"
              size="sm"
              onClick={() => exportStorageChartToExcel(adminTableRows, selectedMonth)}
            >
              Exportar a Excel
            </Button>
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
                handleBarChartClick(event, activeElements, chart, monthSortedStorageChartPlatforms),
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
                // Pedido explícitamente: el valor ocupado debe verse a
                // simple vista en la barra, sin tener que pasar el ratón
                // por encima. El resto del detalle (CIF, cliente, plan,
                // gasto sin/con IPC) se ve en el tooltip y en la tabla de
                // debajo — meterlo también aquí hacía que se cortaran las
                // etiquetas con muchas plataformas a la vez.
                datalabels: {
                  display: true,
                  color: chartTextColor,
                  anchor: 'end',
                  align: 'end',
                  font: { size: 11, family: CHART_FONT_FAMILY, weight: '600' },
                  // null (sin snapshot ese mes) se muestra como "Sin datos",
                  // no "0 GB" — no es que la plataforma esté vacía, es que
                  // no hay dato de ese mes concreto (visto por QA el
                  // 2026-12-02).
                  formatter: (value) => (value === null || value === undefined ? 'Sin datos' : formatGigabytes(Number(value))),
                },
              },
              scales: {
                x: {
                  beginAtZero: true,
                  // Margen extra para que la etiqueta del valor (fuera de la
                  // barra, ver datalabels arriba) no se corte en las barras
                  // más largas.
                  grace: '12%',
                  ticks: {
                    color: chartTextColor,
                    font: { size: 11, family: CHART_FONT_FAMILY },
                    callback: (value) => formatGigabytes(Number(value)),
                  },
                  grid: {
                    color: chartGridColor,
                  },
                  border: {
                    display: false,
                  },
                },
                y: {
                  ticks: {
                    color: chartTextColor,
                    font: { size: 11, family: CHART_FONT_FAMILY },
                    autoSkip: false,
                  },
                  grid: {
                    display: false,
                  },
                  border: {
                    display: false,
                  },
                },
              },
            }}
          />
        </div>
        <p className="chart-click-hint">
          Haz clic en una barra o en el nombre de la empresa para abrir su detalle.
        </p>

        <div style={{ overflowX: 'auto', marginTop: '1.25rem' }}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>CIF</TableHead>
                <TableHead>Cliente</TableHead>
                <TableHead>Plataforma</TableHead>
                <TableHead>Plan</TableHead>
                <TableHead>GB ocupados</TableHead>
                <TableHead>Saldo</TableHead>
                <TableHead>Gasto mensual</TableHead>
                <TableHead>Recargo por excedente</TableHead>
                <TableHead>Acumulado año</TableHead>
                <TableHead>Proyección fin de año</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {adminTableRows.map(({ platform: p, monthGb, plan, spend, ytd, projection }) => {
                const balance = spend ? spend.plan.diskGb - monthGb : null;
                return (
                  <TableRow key={p.id}>
                    <TableCell>{p.cif || '—'}</TableCell>
                    <TableCell>{p.clientName || '—'}</TableCell>
                    <TableCell>{formatPlatformDisplayName(p.name)}</TableCell>
                    <TableCell>{plan ? `${plan.name} (${plan.diskGb} GB)` : '—'}</TableCell>
                    <TableCell>{monthGb !== null ? formatGigabytes(monthGb) : '—'}</TableCell>
                    <TableCell>
                      {balance !== null ? (
                        <span style={{ color: balance < 0 ? 'var(--color-danger)' : 'var(--color-accent)' }}>
                          {balance >= 0 ? '+' : ''}
                          {formatGigabytes(balance)}
                        </span>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                    <TableCell>{spend ? formatCurrencyPrecise(spend.withIpc, 'EUR') : '—'}</TableCell>
                    <TableCell>
                      {spend && spend.overGb > 0 ? formatCurrencyPrecise(spend.extraWithIpc, 'EUR') : '—'}
                    </TableCell>
                    <TableCell
                      title={ytd ? `Calculado con ${ytd.monthsCounted} de ${ytd.monthsExpected} meses` : undefined}
                    >
                      {ytd && ytd.monthsCounted > 0 ? formatCurrencyPrecise(ytd.total, 'EUR') : '—'}
                    </TableCell>
                    <TableCell title="Estimación lineal sobre los últimos meses del año, no un dato real">
                      {projection
                        ? `${formatGigabytes(projection.projectedGb)} · ${formatCurrencyPrecise(projection.withIpc, 'EUR')}/mes`
                        : '—'}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </div>

      <div className="card">
        <div className="panel-header panel-header-compact panel-header-split">
          <div>
            <p className="eyebrow">Gráfico 2</p>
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
                    globalStorageHistoryGroupedPoints[
                      globalStorageHistoryGroupedPoints.length - 1
                    ].key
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
            {
              GLOBAL_HISTORY_GROUP_BY_OPTIONS.find(
                (option) => option.value === storageHistoryGroupBy
              )?.label
            }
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
                interaction: {
                  mode: 'nearest',
                  axis: 'xy',
                  intersect: true,
                },
                onClick: (event, activeElements, chart) => {
                  if (!activeElements.length) {
                    // Clic fuera de cualquier punto/línea: volver a ver todas las plataformas.
                    setIsolatedHistorySource(null);
                    return;
                  }
                  const dataset = chart.data.datasets[activeElements[0].datasetIndex];
                  if (!dataset?.source) return;
                  setIsolatedHistorySource((prev) =>
                    prev === dataset.source ? null : dataset.source
                  );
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
                  setHoveredHistorySource((prev) =>
                    prev === dataset?.source ? prev : dataset?.source || null
                  );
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
                      // generateLabels personalizado: la leyenda por defecto de Chart.js
                      // no permite pintar un ítem "atenuado" cuando se aísla/hover una
                      // plataforma (isolatedHistorySource/hoveredHistorySource), solo
                      // mostrar/ocultar. Aquí se generan siempre todos los labels, con
                      // color atenuado para los no enfocados, y se conserva el click
                      // (onClick de abajo) para aislar/desaislar una plataforma.
                      generateLabels: (chart) => {
                        const focusedSource = isolatedHistorySource || hoveredHistorySource;
                        return chart.data.datasets.map((dataset, index) => {
                          const isFocused = !focusedSource || dataset.source === focusedSource;
                          // En vez de un color casi transparente (que se ve como un
                          // círculo vacío en la leyenda), las líneas no activas usan
                          // un círculo "desactivado" siempre visible.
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
                      setIsolatedHistorySource((prev) =>
                        prev === dataset.source ? null : dataset.source
                      );
                    },
                  },
                  tooltip: {
                    backgroundColor: chartTooltipBg,
                    titleColor: chartTooltipText,
                    bodyColor: chartTooltipText,
                    padding: 12,
                    callbacks: {
                      label: (context) =>
                        `${context.dataset.label}: ${formatGigabytes(context.raw)}`,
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
                      color: chartGridColor,
                    },
                    border: {
                      display: false,
                    },
                  },
                },
              }}
            />
          </div>
        )}
      </div>

      <div className="card">
        <div className="panel-header panel-header-compact panel-header-split">
          <div>
            <p className="eyebrow">Gráfico 3</p>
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
        </div>
        <p className="history-filter-summary">
          Anclado al histórico global · Vista:{' '}
          <strong>
            {
              GLOBAL_HISTORY_GROUP_BY_OPTIONS.find(
                (option) => option.value === storageHistoryGroupBy
              )?.label
            }
          </strong>
          {' · '}
          Rango: <strong>{selectedGlobalHistoryLabel}</strong>
        </p>

        {pendingFinancialPlatforms.length > 0 && (
          <div className="history-note history-note-warning">
            Configuración financiera pendiente en:{' '}
            <strong>
              {pendingFinancialPlatforms
                .map((platform) => formatPlatformDisplayName(platform.name))
                .join(', ')}
            </strong>
            .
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
                    handleBarChartClick(event, activeElements, chart, marginChartPlatforms),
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
                          return `Margen: ${formatCurrency(
                            platform.margin,
                            platform.currency
                          )}`;
                        },
                        afterLabel: (context) => {
                          const platform = marginChartPlatforms[context.dataIndex];
                          return [
                            `Ingreso: ${formatCurrency(
                              platform.income,
                              platform.currency
                            )}`,
                            `Costo: ${formatCurrency(
                              platform.cost,
                              platform.currency
                            )}`,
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
                        callback: (value) =>
                          formatCurrencyCompact(value, sharedMarginCurrency),
                      },
                      grid: {
                        color: chartGridColor,
                      },
                      border: {
                        display: false,
                      },
                    },
                    y: {
                      ticks: {
                        color: chartTextColor,
                        font: { size: 11, family: CHART_FONT_FAMILY },
                        autoSkip: false,
                      },
                      grid: {
                        display: false,
                      },
                      border: {
                        display: false,
                      },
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
