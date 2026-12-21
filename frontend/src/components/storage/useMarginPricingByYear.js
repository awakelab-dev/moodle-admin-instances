import { useEffect, useState } from 'react';
import { getHostingPlans, getHostingExtraGbRate, getInfraCostRate } from '../../api';

// A diferencia de Cuotas de Almacenamiento/Costos por plataforma (un solo mes
// elegido, un solo año), Márgenes puede comparar un rango que cruce varios
// años (agrupación por trimestre/año) — así que aquí hace falta el precio
// del plan + la tasa de uso extra de CADA año presente en el histórico, no
// de uno solo. Devuelve mapas {"2025": [...], "2026": [...]} ya resueltos.
export function useMarginPricingByYear(storageHistory) {
  const [plansByYear, setPlansByYear] = useState({});
  const [extraRatesByYear, setExtraRatesByYear] = useState({});
  // A diferencia de plansByYear/extraRatesByYear (precios AL CLIENTE, por
  // año con IPC), infraCostRate es el coste REAL de infraestructura: una
  // sola fila sin año ni IPC, igual para todo el histórico.
  const [infraCostRate, setInfraCostRate] = useState(null);

  useEffect(() => {
    const years = Array.from(
      new Set((storageHistory?.points || []).map((point) => String(point.month || '').slice(0, 4)).filter(Boolean))
    );
    if (!years.length) return;

    let isMounted = true;
    Promise.all(
      years.map((year) =>
        Promise.all([
          getHostingPlans(Number(year)).catch(() => []),
          getHostingExtraGbRate(Number(year)).catch(() => null),
        ])
      )
    ).then((results) => {
      if (!isMounted) return;
      const plansMap = {};
      const ratesMap = {};
      years.forEach((year, index) => {
        plansMap[year] = results[index][0];
        ratesMap[year] = results[index][1];
      });
      setPlansByYear(plansMap);
      setExtraRatesByYear(ratesMap);
    });

    getInfraCostRate()
      .catch(() => null)
      .then((rate) => {
        if (isMounted) setInfraCostRate(rate);
      });

    return () => {
      isMounted = false;
    };
  }, [storageHistory]);

  return { plansByYear, extraRatesByYear, infraCostRate };
}
