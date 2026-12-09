import { useEffect, useMemo, useState } from 'react';
import { getGlobalStorageHistory, getPlatformStorageSummary } from '../../api';
import { formatRelativeSync, getPlatformColor } from './sharedHelpers';

// Fetch compartido por las 4 páginas de Storage (Cuotas de Almacenamiento,
// Costos por plataforma, Histórico global de consumos, Márgenes) — antes
// vivía duplicado dentro de GlobalPanel.jsx; ahora cada página monta este
// mismo hook así todas ven exactamente los mismos datos/orden de plataformas.
// `awakelabOnly` filtra por `provider === 'Awakelab'` (mismo campo que ya usa
// el filtro de proveedor en ConfigPage.jsx) cuando el checkbox de la cabecera
// está marcado.
export function useGlobalStorageData({ refreshKey = 0, awakelabOnly = false } = {}) {
  const [platformSummaries, setPlatformSummaries] = useState([]);
  const [storageHistory, setStorageHistory] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [lastSyncLabel, setLastSyncLabel] = useState('Actualizado: nunca sincronizado');

  useEffect(() => {
    let isMounted = true;

    setLoading(true);
    setError(null);

    Promise.all([getPlatformStorageSummary(), getGlobalStorageHistory()])
      .then(([summaryResponse, historyResponse]) => {
        if (!isMounted) return;
        setPlatformSummaries(Array.isArray(summaryResponse) ? summaryResponse : []);
        setStorageHistory(
          historyResponse && typeof historyResponse === 'object' ? historyResponse : null
        );
      })
      .catch((err) => {
        if (!isMounted) return;
        setPlatformSummaries([]);
        setStorageHistory(null);
        setError(err?.message || 'No se pudo cargar el panel global de plataformas.');
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [refreshKey]);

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

  const allPlatforms = useMemo(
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

  const currentPlatforms = useMemo(
    () => (awakelabOnly ? allPlatforms.filter((p) => p.provider === 'Awakelab') : allPlatforms),
    [allPlatforms, awakelabOnly]
  );

  return {
    platformSummaries,
    storageHistory,
    currentPlatforms,
    loading,
    error,
    lastSyncLabel,
  };
}
