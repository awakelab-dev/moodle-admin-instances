import { Settings } from 'lucide-react';
import { formatPlatformDisplayName } from '@/lib/utils';

// Cabecera compartida por las 4 páginas de Storage: línea de "Actualizado:
// hace N minutos" + engranaje a Configuración, y debajo (si hay búsqueda
// activa) el dropdown de resultados — antes vivía una sola vez dentro de
// GlobalPanel.jsx, ahora se repite igual en cada página.
export function StorageSyncBanner({
  lastSyncLabel,
  onNavigateToConfig,
  isConfigViewer,
  searchTerm,
  filteredPlatforms,
  onSelectPlatform,
}) {
  return (
    <>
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
      {searchTerm?.trim() && (
        <div className="card">
          <div className="global-search-results">
            {filteredPlatforms.length ? (
              filteredPlatforms.map((platform) => (
                <button
                  key={platform.id}
                  type="button"
                  className="global-search-result"
                  onClick={() => onSelectPlatform(platform)}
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
    </>
  );
}
