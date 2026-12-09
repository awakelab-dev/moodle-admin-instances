import { useEffect, useMemo, useState } from 'react';
import { getHostingPlans, getHostingExtraGbRate } from '../../api';
import {
  computeSpendForGb,
  computeYearToDateSpend,
  computeYearEndProjection,
} from './sharedHelpers';

// Compartido por "Cuotas de Almacenamiento" y "Costos por plataforma" — ambas
// páginas muestran el mismo mes elegido, con el mismo plan contratado/precio
// con IPC, saldo, recargo, acumulado y proyección por plataforma.
export function useAdminMonthData(currentPlatforms, storageHistory) {
  const CURRENT_MONTH_KEY = new Date().toISOString().slice(0, 7);
  // Mes de referencia — por defecto el mes actual, pero se puede ver
  // cualquier mes con snapshot disponible (ver adminMonthOptions más abajo).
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

  // Puntos mensuales {month, totalGb} de cada plataforma, indexados por
  // `source` (la URL) — fuente única para GB del mes elegido, acumulado
  // anual y proyección.
  const historyPointsBySource = useMemo(() => {
    const historyPlatforms = Array.isArray(storageHistory?.platforms)
      ? storageHistory.platforms
      : [];
    return new Map(historyPlatforms.map((platform) => [platform.source, platform.points || []]));
  }, [storageHistory]);

  // Meses con al menos un snapshot en cualquier plataforma, para el selector
  // de "Mes" — si el mes actual todavía no tiene snapshot (plataforma recién
  // sincronizada o aún no corre el cron de este mes), se añade igualmente
  // para poder ver el storage en vivo.
  const adminMonthOptions = useMemo(() => {
    const months = new Set((storageHistory?.points || []).map((p) => p.month));
    months.add(CURRENT_MONTH_KEY);
    return Array.from(months).sort().reverse();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageHistory]);

  useEffect(() => {
    if (!adminMonthOptions.length) return;
    if (!adminMonthOptions.includes(selectedMonth)) {
      setSelectedMonth(adminMonthOptions[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adminMonthOptions]);

  // GB del mes elegido por plataforma (con fallback al storage en vivo si es
  // el mes actual y aún no hay snapshot de ese mes) — fuente única tanto
  // para la tabla de Costos por plataforma como para las barras de Cuotas de
  // Almacenamiento, así ambas muestran siempre el mismo dato.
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

  // Una fila por plataforma con todo lo que necesitan Cuotas de
  // Almacenamiento y Costos por plataforma: GB del mes elegido, gasto de ese
  // mes, acumulado del año hasta ese mes y proyección a diciembre del mismo
  // año.
  const adminTableRows = useMemo(() => {
    return currentPlatforms.map((platform) => {
      const points = historyPointsBySource.get(platform.source) || [];
      const monthGb = monthGbBySource.get(platform.source) ?? null;
      const plan = hostingPlans.find((hp) => hp.key === platform.hostingPlanKey) || null;
      const spend =
        plan && monthGb !== null ? computeSpendForGb(monthGb, plan, extraGbRate) : null;
      const ytd = plan
        ? computeYearToDateSpend(points, plan, extraGbRate, selectedMonthYear, selectedMonthNum)
        : null;
      const projection = plan
        ? computeYearEndProjection(points, plan, extraGbRate, selectedMonthYear)
        : null;
      return { platform, monthGb, plan, spend, ytd, projection };
    });
  }, [
    currentPlatforms,
    historyPointsBySource,
    monthGbBySource,
    hostingPlans,
    extraGbRate,
    selectedMonthYear,
    selectedMonthNum,
  ]);

  return {
    CURRENT_MONTH_KEY,
    selectedMonth,
    setSelectedMonth,
    hostingPlans,
    extraGbRate,
    adminMonthOptions,
    historyPointsBySource,
    monthGbBySource,
    adminTableRows,
  };
}
