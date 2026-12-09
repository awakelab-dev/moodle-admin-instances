import { useEffect, useMemo } from 'react';

// Búsqueda + navegación a detalle de plataforma, compartida por las 4
// páginas de Storage (antes vivía una sola vez dentro de GlobalPanel.jsx).
export function useStorageSearch(currentPlatforms, searchTerm, searchSubmitRef, onSelectPlatform) {
  const filteredPlatforms = useMemo(() => {
    const normalizedTerm = (searchTerm || '').trim().toLowerCase();
    if (!normalizedTerm) return [];
    return currentPlatforms.filter((platform) =>
      platform.name.toLowerCase().includes(normalizedTerm)
    );
  }, [currentPlatforms, searchTerm]);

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredPlatforms, searchSubmitRef]);

  return { filteredPlatforms, selectPlatform };
}
