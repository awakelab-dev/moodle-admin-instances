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
import {
  formatMonthLabel,
  getQuarterKey,
  getYearKey,
  formatPeriodLabel,
} from '@/lib/formatters';
import { downloadXlsx } from '@/lib/excel';
import { formatPlatformDisplayName } from '@/lib/utils';
import { getHostingPlans, getHostingExtraGbRate } from '../../api';

// Registro de Chart.js compartido por las 4 páginas de Storage (Cuotas de
// Almacenamiento, Costos por plataforma, Histórico global de consumos,
// Márgenes) — este módulo es un singleton de ES modules, así que aunque las 4
// páginas lo importen, el registro solo corre una vez. chartjs-plugin-datalabels
// se aplica a TODOS los charts de la app una vez registrado (el registro de
// Chart.js es global, no por archivo) — por eso se desactiva por defecto y
// solo se reactiva explícitamente en el gráfico que lo necesita.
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
ChartJS.defaults.set('plugins.datalabels', { display: false });

export const CHART_FONT_FAMILY = "'Poppins', sans-serif";

export const PLATFORM_COLORS = [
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

export const LINE_CATEGORICAL_COLORS = [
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

// Color categórico por índice de serie (gráficos de línea), rota la paleta si hay más series que colores.
export function getLineColor(index) {
  return LINE_CATEGORICAL_COLORS[index % LINE_CATEGORICAL_COLORS.length];
}

// Color categórico por índice de plataforma, rota la paleta si hay más plataformas que colores.
export function getPlatformColor(index) {
  return PLATFORM_COLORS[index % PLATFORM_COLORS.length];
}

// Margen negativo (pérdida) en azul apagado, positivo en cian de marca.
export function getMarginColor(value) {
  return value < 0 ? '#34547A' : '#19F7F1';
}

export const STORAGE_FILTER_OPTIONS = [
  { value: '5', label: 'Top 5' },
  { value: '10', label: 'Top 10' },
  { value: 'all', label: 'Todas' },
];

export const MARGIN_FILTER_OPTIONS = [
  { value: 'all', label: 'Todas' },
  { value: 'positive', label: 'Ganancia' },
  { value: 'negative', label: 'Pérdida' },
];

export const GLOBAL_HISTORY_GROUP_BY_OPTIONS = [
  { value: 'month', label: 'Mes' },
  { value: 'quarter', label: 'Trimestre' },
  { value: 'year', label: 'Año' },
];

export function formatRelativeSync(completedAt) {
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

// Igual que en InsightsTab.jsx: Chart.js no lee variables CSS, así que hace
// falta este set aparte para que los gráficos sigan siendo legibles con el
// tema claro. Los colores POR PLATAFORMA (PLATFORM_COLORS, LINE_CATEGORICAL_COLORS)
// no se tocan — son una paleta categórica pensada para distinguir series entre
// sí, no dependen del tema.
export function getChartThemeColors(lightTheme) {
  return {
    chartTextColor: lightTheme ? '#011932' : '#C9D6EA',
    chartTooltipBg: lightTheme ? '#FFFFFF' : '#01264C',
    chartTooltipText: lightTheme ? '#011932' : '#FFFFFF',
    chartGridColor: lightTheme ? 'rgba(1, 25, 50, 0.08)' : 'rgba(240, 243, 252, 0.10)',
    chartLegendText: lightTheme ? '#011932' : '#FFFFFF',
    chartLegendDimmed: lightTheme ? 'rgba(1, 25, 50, 0.35)' : 'rgba(201, 214, 234, 0.55)',
  };
}

// Agrupa los puntos globales de almacenamiento (suma de todas las plataformas) en
// trimestres o años. Igual que en PlatformHistoryTab, pero sin datos financieros: cada
// grupo se queda con totalGb/platformCount del último punto del período.
export function buildGroupedGlobalStoragePoints(points, groupBy) {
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
export function buildGroupedPlatformStoragePoints(points, groupBy) {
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
export function buildGroupedPlatformFinancialPoints(points, groupBy) {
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

// Texto descriptivo de "Histórico global de consumos" según la agrupación elegida.
export function getGlobalHistoryDescription(groupBy) {
  if (groupBy === 'quarter') {
    return 'Comparativa del almacenamiento por empresa al cierre de cada trimestre. Cada línea representa una plataforma distinta.';
  }

  if (groupBy === 'year') {
    return 'Comparativa del almacenamiento por empresa al cierre de cada año. Cada línea representa una plataforma distinta.';
  }

  return 'Comparativa mensual del almacenamiento por empresa. Cada línea representa una plataforma distinta.';
}

// Ya no dice "anclado al histórico global": Márgenes tiene ahora su propio
// selector de rango/agrupación independiente del de Histórico global de
// consumos (antes de dividir Administración en 4 páginas, compartían estado).
export function getGlobalMarginDescription(groupBy) {
  // Desde que el coste pasó de ser el precio del plan (lo que se cobra al
  // cliente) a ser el coste real de infra (GB de almacenamiento + GB de
  // base de datos × su coste/GB, ver computeInfraCost), estas tres frases
  // reflejan ese cambio — el GB de base de datos hoy es un valor de
  // prueba/provisional (ver Platform.estimatedDbGb).
  const suffix =
    'ingreso configurado menos el coste real de infraestructura de cada mes (GB de almacenamiento + GB de base de datos, estos últimos aún con valores de prueba).';

  if (groupBy === 'quarter') {
    return `Comparativa del margen acumulado por empresa para los trimestres seleccionados: ${suffix}`;
  }

  if (groupBy === 'year') {
    return `Comparativa del margen acumulado por empresa para los años seleccionados: ${suffix}`;
  }

  return `Comparativa del margen por empresa para los meses seleccionados: ${suffix}`;
}

// Coste REAL de infraestructura de un mes: GB de almacenamiento × coste/GB +
// GB de base de datos × coste/GB — a diferencia de computeSpendForGb (que da
// el precio del PLAN, lo que se le cobra al cliente), esto es lo que le
// cuesta de verdad a Awakelab. `dbGb` hoy es un valor de prueba/manual (ver
// Platform.estimatedDbGb): no hay forma de leer el tamaño real de la base de
// datos Aurora desde Moodle Web Services (ver nota en schema.prisma).
export function computeInfraCost(totalGb, dbGb, infraCostRate) {
  if (!infraCostRate) return null;
  const storageCost = Number(totalGb || 0) * Number(infraCostRate.storageCostPerGbEur || 0);
  const databaseCost = Number(dbGb || 0) * Number(infraCostRate.databaseCostPerGbEur || 0);
  return Math.round((storageCost + databaseCost) * 100) / 100;
}

// Convierte los puntos CRUDOS de histórico de una plataforma (month, totalGb,
// income — el income sigue viniendo del backend, basado en el monto mensual
// cobrado configurado a mano) en puntos con costo/margen recalculados con el
// COSTE REAL de infraestructura (GB de almacenamiento + GB de base de datos,
// ver computeInfraCost), no con el precio del plan de hosting: el plan es lo
// que se le cobra al cliente, no lo que cuesta de verdad tener la
// plataforma, así que no sirve para calcular margen real. `infraCostRate` es
// la fila única de InfraCostRate (ver useMarginPricingByYear); `dbGb` es el
// GB de base de datos estimado de esta plataforma (Platform.estimatedDbGb).
// El coste de infra SIEMPRE está en EUR; el ingreso configurado puede estar
// en cualquier moneda — si no es EUR, no se puede restar sin convertir, así
// que se trata igual que si no hubiera ingreso configurado (pendiente), en
// vez de mezclar monedas.
export function computeGbBasedMarginPoints(rawPoints, dbGb, infraCostRate) {
  return (rawPoints || []).map((point) => {
    const cost = computeInfraCost(Number(point.totalGb || 0), dbGb, infraCostRate);
    const incomeCurrency = point.currency || null;
    const rawIncome = point.income === null || point.income === undefined ? null : Number(point.income);
    const income = incomeCurrency === 'EUR' ? rawIncome : null;
    const hasFinancialConfig = income !== null && cost !== null;
    return {
      ...point,
      income,
      cost,
      currency: 'EUR',
      margin: hasFinancialConfig ? Math.round((income - cost) * 100) / 100 : null,
      hasFinancialConfig,
      hasPartialFinancialConfig: false,
    };
  });
}

// Índice del tick del eje cuyo pixel está más cerca de la posición dada (para
// detectar sobre qué etiqueta del eje Y se hizo click/hover en un gráfico de barras).
export function getClosestTickIndex(scale, pixel) {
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

// Normaliza la posición del evento de Chart.js a coordenadas relativas al canvas,
// probando varias formas según el tipo de evento (Chart.js, nativo, o cálculo manual con el rect).
export function getCanvasEventPosition(event, chart) {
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

// True si la posición cae sobre el área de etiquetas del eje Y (a la izquierda del
// área de dibujo), para que las etiquetas también sean clicables como las barras.
export function isHorizontalChartLabelArea(position, chart) {
  const yScale = chart?.scales?.y;
  const chartArea = chart?.chartArea;
  if (!position || !yScale || !chartArea) return false;

  const withinVerticalBounds =
    position.y >= yScale.top - 18 && position.y <= yScale.bottom + 18;
  const withinHorizontalBounds =
    position.x >= 0 && position.x <= chartArea.left;

  return withinHorizontalBounds && withinVerticalBounds;
}

// Click handler de gráfico de barras horizontal: selecciona la plataforma de la barra
// clickeada, o si el click fue sobre el área de etiquetas, la de la etiqueta más cercana.
export function handleBarChartClick(event, activeElements, chart, platforms, selectPlatform) {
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

// Cambia el cursor a pointer sobre barras o sobre el área de etiquetas clicable.
export function handleBarChartHover(event, activeElements, chart) {
  const position = getCanvasEventPosition(event, chart);
  const isInteractiveLabel = isHorizontalChartLabelArea(position, chart);

  if (chart?.canvas) {
    chart.canvas.style.cursor =
      activeElements.length || isInteractiveLabel ? 'pointer' : 'default';
  }
}

// El plan que se muestra es el CONTRATADO (platform.hostingPlanKey, el que
// se asigna a mano en Configuración → Plataformas) — lo que cambia solo
// según el uso real es lo que GASTA: precio base del plan + GB que superan
// el límite del plan × precio de "pago por uso extra" de ese año. Así, p.
// ej. Ibecon (plan PROFESSIONAL, 50GB) usando solo 30GB gasta el precio
// base del plan (no se le cambia de plan), pero si llegase a usar 60GB
// pagaría el base + 10GB extra al precio de la tabla de uso extra.
// plan.priceWithIpc es un precio ANUAL (misma tabla que mandó el cliente,
// "TABLA PLANES Y PRECIOS HOSTING: EVOLUCIÓN DE PRECIOS" — Basic 2026 =
// 643,82 €/año, no al mes), así que para un GASTO MENSUAL hay que dividirlo
// entre 12 antes de combinarlo con el excedente de ese mes; de lo contrario
// "Gasto mensual" salía igual al precio anual completo (bug encontrado por
// QA el 2026-12-02). extraGbRate.priceWithIpc, en cambio, es el precio de
// "PAGO POR USO EXTRA" ya expresado en €/GB AL MES (no anual como el plan),
// así que se aplica directo al excedente de ese mes sin dividir entre 12
// (si no, se cobraría solo 1/12 del excedente real de cada mes).
export const MONTHS_PER_YEAR = 12;

// Gasto MENSUAL de un GB concreto bajo un plan (no necesariamente el actual
// de la plataforma): precio base del plan prorrateado al mes + GB que
// superan su límite al precio de "pago por uso extra" de ese mismo mes (ya
// mensual, sin prorratear). Reutilizada para el mes seleccionado, el
// acumulado del año y la proyección de fin de año.
export function computeSpendForGb(gb, plan, extraGbRate) {
  if (!plan) return null;
  const overGb = Math.max(0, (gb || 0) - plan.diskGb);
  const monthlyBase = plan.priceWithIpc / MONTHS_PER_YEAR;
  const extraRate = extraGbRate ? extraGbRate.priceWithIpc : 0;
  const extraWithIpc = overGb * extraRate;
  return {
    plan,
    overGb,
    extraWithIpc: Math.round(extraWithIpc * 100) / 100,
    withIpc: Math.round((monthlyBase + extraWithIpc) * 100) / 100,
  };
}

// Atajo de computeSpendForGb usando el GB actual y el plan contratado de la plataforma.
export function computeSpend(platform, hostingPlans, extraGbRate) {
  const plan = hostingPlans.find((hp) => hp.key === platform.hostingPlanKey);
  if (!plan) return null;
  return computeSpendForGb(platform.currentStorageGb, plan, extraGbRate);
}

// Suma el "Gasto mensual" real (plan + excedente) de enero del año dado hasta
// el mes indicado (inclusive), usando solo los meses que tengan snapshot —
// los meses sin dato se omiten de la suma, no se interpolan.
export function computeYearToDateSpend(points, plan, extraGbRate, year, uptoMonth) {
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
export function linearRegressionSlope(xs, ys) {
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

export function computeYearEndProjection(points, plan, extraGbRate, year) {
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

// Exporta a Excel las mismas filas que se ven en "Costos por plataforma"
// (CIF/cliente/plan/GB/saldo/gasto/recargo/acumulado/proyección por plataforma).
export async function exportStorageChartToExcel(adminTableRows, selectedMonth) {
  await downloadXlsx({
    filename: `costos-plataforma-${selectedMonth || new Date().toISOString().slice(0, 7)}.xlsx`,
    sheetName: 'Costos por plataforma',
    columns: [
      { header: 'CIF', key: 'cif', width: 16 },
      { header: 'Cliente', key: 'clientName', width: 36 },
      { header: 'Plataforma', key: 'name', width: 28 },
      { header: 'URL', key: 'url', width: 32 },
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
      url: row.platform.source || '',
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

const MONTH_FULL_NAME_FORMATTER = new Intl.DateTimeFormat('es-CL', { month: 'long' });

// Nombre completo del mes en español, a partir de su número (1-12).
function monthFullName(monthNum) {
  return MONTH_FULL_NAME_FORMATTER.format(new Date(2000, monthNum - 1, 1));
}

// Exporta "Costos por plataforma" con periodos flexibles: un año completo,
// meses concretos de un año, o una comparativa de dos años (completos o con
// los mismos meses elegidos en ambos) — una fila por plataforma y periodo,
// agrupadas visualmente por plataforma (borde superior destacado en el primer
// periodo de cada una). `periods` es [{year, month}] en el orden en que deben
// aparecer (p. ej. todo el año A seguido de todo el año B en una comparativa).
// Cada año de `periods` trae su propio plan/IPC/recargo (`getHostingPlans`/
// `getHostingExtraGbRate` varían año a año), a diferencia del export de un
// solo mes que ya los recibe calculados desde `useAdminMonthData`.
export async function exportAdminCostsMultiPeriodToExcel({ currentPlatforms, historyPointsBySource, periods }) {
  if (!periods.length) return;

  const years = Array.from(new Set(periods.map((p) => p.year)));
  const plansByYear = new Map();
  const extraRatesByYear = new Map();
  await Promise.all(
    years.map(async (year) => {
      const [plans, extraRate] = await Promise.all([
        getHostingPlans(year).catch(() => []),
        getHostingExtraGbRate(year).catch(() => null),
      ]);
      plansByYear.set(year, plans);
      extraRatesByYear.set(year, extraRate);
    })
  );

  const rows = [];
  const groupStartRows = [];

  currentPlatforms.forEach((platform) => {
    const points = historyPointsBySource.get(platform.source) || [];
    let isFirstPeriodForPlatform = true;

    periods.forEach(({ year, month }) => {
      const monthKey = `${year}-${String(month).padStart(2, '0')}`;
      const point = points.find((p) => p.month === monthKey);
      const monthGb = point ? Number(point.totalGb || 0) : null;
      const plan = (plansByYear.get(year) || []).find((hp) => hp.key === platform.hostingPlanKey) || null;
      const extraGbRate = extraRatesByYear.get(year) || null;
      const spend = plan && monthGb !== null ? computeSpendForGb(monthGb, plan, extraGbRate) : null;
      const balance = spend ? spend.plan.diskGb - monthGb : null;

      if (isFirstPeriodForPlatform) {
        groupStartRows.push(rows.length + 2);
        isFirstPeriodForPlatform = false;
      }

      rows.push({
        cif: platform.cif || '',
        clientName: platform.clientName || '',
        name: formatPlatformDisplayName(platform.name),
        url: platform.source || '',
        anio: year,
        mes: monthFullName(month),
        plan: plan?.name || '',
        usedGb: monthGb !== null ? Math.round(monthGb * 100) / 100 : '',
        balance: balance !== null ? Math.round(balance * 100) / 100 : '',
        withIpc: spend?.withIpc ?? '',
        extraWithIpc: spend?.extraWithIpc ?? '',
      });
    });
  });

  const firstPeriod = periods[0];
  const lastPeriod = periods[periods.length - 1];
  const suffix =
    firstPeriod.year === lastPeriod.year
      ? `${firstPeriod.year}`
      : `${firstPeriod.year}_${lastPeriod.year}`;

  await downloadXlsx({
    filename: `costos-plataforma-${suffix}.xlsx`,
    sheetName: 'Costos por plataforma',
    columns: [
      { header: 'CIF', key: 'cif', width: 16 },
      { header: 'Cliente', key: 'clientName', width: 36 },
      { header: 'Plataforma', key: 'name', width: 28 },
      { header: 'URL', key: 'url', width: 32 },
      { header: 'Año', key: 'anio', width: 10 },
      { header: 'Mes', key: 'mes', width: 14 },
      { header: 'Plan contratado', key: 'plan', width: 18 },
      { header: 'GB ocupados', key: 'usedGb', width: 14 },
      { header: 'Saldo', key: 'balance', width: 14 },
      { header: 'Gasto mensual', key: 'withIpc', width: 16 },
      { header: 'Recargo por excedente', key: 'extraWithIpc', width: 18 },
    ],
    rows,
    groupStartRows,
  });
}
