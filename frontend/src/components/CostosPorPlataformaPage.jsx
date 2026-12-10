import { formatPlatformDisplayName } from '@/lib/utils';
import { formatGigabytes, formatMonthLabel, formatCurrencyPrecise } from '@/lib/formatters';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table';
import { useGlobalStorageData } from './storage/useGlobalStorageData';
import { useAdminMonthData } from './storage/useAdminMonthData';
import { useStorageSearch } from './storage/useStorageSearch';
import { StorageSyncBanner } from './storage/StorageSyncBanner';
import { exportStorageChartToExcel } from './storage/sharedHelpers';

// Vista "Costos por plataforma": la tabla (CIF/Cliente/Plataforma/Plan/GB/
// Saldo/Gasto/Recargo/Acumulado/Proyección) que antes vivía en el mismo card
// que el Gráfico 1 dentro de GlobalPanel.jsx — ahora es su propia página,
// compartiendo el mismo selector de Mes y los mismos cálculos de plan/IPC que
// "Cuotas de Almacenamiento" (vía useAdminMonthData).
export default function CostosPorPlataformaPage({
  onSelectPlatform,
  onNavigateToConfig,
  refreshKey = 0,
  searchTerm = '',
  searchSubmitRef,
  userRole,
  awakelabOnly = false,
}) {
  const isConfigViewer = userRole === 'config_viewer';

  const { currentPlatforms, storageHistory, loading, error, lastSyncLabel } = useGlobalStorageData({
    refreshKey,
    awakelabOnly,
  });
  const { CURRENT_MONTH_KEY, selectedMonth, setSelectedMonth, adminMonthOptions, adminTableRows } =
    useAdminMonthData(currentPlatforms, storageHistory);
  const { filteredPlatforms, selectPlatform } = useStorageSearch(
    currentPlatforms,
    searchTerm,
    searchSubmitRef,
    onSelectPlatform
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
            <p className="eyebrow">Costos por plataforma</p>
            <h3 className="card-title">Saldo, gasto y proyección ({formatMonthLabel(selectedMonth)})</h3>
            <p className="panel-description">
              Plan contratado, GB ocupados, saldo frente al plan, recargo por excedente,
              acumulado del año y proyección a fin de año, mes a mes, por plataforma.
            </p>
            <p className="panel-description" style={{ fontSize: '0.78rem', opacity: 0.85 }}>
              "GB ocupados" solo cuenta lo que Moodle expone por Web Services: contenido de
              curso, copias de seguridad, entregas de tareas y adjuntos de foro — no incluye
              banco de preguntas, archivos privados de usuario, imágenes de curso/categoría,
              caché, logs ni el tamaño de la base de datos, por lo que puede ser menor que el
              "Tamaño total" que muestra el propio admin de Moodle o el panel de hosting.
              "Gasto mensual" es el precio anual del plan contratado dividido entre 12 meses;
              "Recargo por excedente" es el precio de "pago por uso extra" (ya mensual, no se
              divide entre 12) multiplicado por los GB que superan el límite del plan ese mes.
            </p>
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
            <Button
              variant="outline"
              size="sm"
              onClick={() => exportStorageChartToExcel(adminTableRows, selectedMonth)}
            >
              Exportar a Excel
            </Button>
          </div>
        </div>

        <div style={{ overflowX: 'auto' }}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>CIF</TableHead>
                <TableHead>Cliente</TableHead>
                <TableHead>Plataforma</TableHead>
                <TableHead>URL</TableHead>
                <TableHead>Plan</TableHead>
                <TableHead title="Suma de contenido de curso, backups, entregas de tareas y adjuntos de foro vía Web Services de Moodle. No incluye banco de preguntas, archivos privados, imágenes, caché, logs ni base de datos.">
                  GB ocupados
                </TableHead>
                <TableHead title="GB del plan contratado menos los GB ocupados este mes (positivo = margen libre, negativo = excedido)">
                  Saldo
                </TableHead>
                <TableHead title="Precio anual del plan contratado (tabla de precios de hosting + IPC) dividido entre 12 meses">
                  Gasto mensual
                </TableHead>
                <TableHead title="GB que superan el límite del plan este mes × precio de 'pago por uso extra' de ese año (ya expresado por GB al mes, no se divide entre 12)">
                  Recargo por excedente
                </TableHead>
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
                    <TableCell>
                      <a href={p.source} target="_blank" rel="noreferrer" style={{ color: 'var(--color-accent)' }}>
                        {p.source}
                      </a>
                    </TableCell>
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
    </div>
  );
}
