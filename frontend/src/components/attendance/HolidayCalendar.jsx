// Calendario visual de festivos, puerto fiel de DashboardView.tsx (líneas
// 228-300, 615-628 del original): un mes por tarjeta entre fecha inicio y
// fin, días en gris (fin de semana), verde (lectivo) o rojo (festivo); clic
// en un día dentro de rango lo marca/desmarca. En el original no existe
// ninguna fuente automática de festivos (ni API ni calendario laboral): se
// marcan a mano, igual que aquí.
// Añade cero a la izquierda para formatear mes/día de dos dígitos
function pad(n) {
  return String(n).padStart(2, '0');
}

function toDateStr(year, month, day) {
  return `${year}-${pad(month + 1)}-${pad(day)}`;
}

export default function HolidayCalendar({ startDate, endDate, holidays, onToggle }) {
  if (!startDate || !endDate) {
    return <p className="empty">Establece fecha inicio y fecha fin antes de configurar festivos.</p>;
  }

  const start = new Date(startDate);
  const end = new Date(endDate);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) {
    return <p className="empty">El rango de fechas no es válido.</p>;
  }

  // Genera un mes por cada mes calendario que toca el rango inicio-fin, para pintar una tarjeta por mes
  const months = [];
  const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
  const loopEnd = new Date(end.getFullYear(), end.getMonth(), 1);
  while (cursor <= loopEnd) {
    months.push(new Date(cursor));
    cursor.setMonth(cursor.getMonth() + 1);
  }

  // Límites exactos (hora 00:00 / 23:59) para comparar si un día cae dentro del rango de la regla
  const rangeStart = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0);
  const rangeEnd = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999);

  return (
    <div className="asis-holiday-calendar">
      {months.map((monthDate, idx) => {
        const year = monthDate.getFullYear();
        const month = monthDate.getMonth();
        const daysInMonth = new Date(year, month + 1, 0).getDate();
        const firstDayIndex = new Date(year, month, 1).getDay();
        const startDay = firstDayIndex === 0 ? 6 : firstDayIndex - 1; // semana empieza en lunes
        const monthName = monthDate.toLocaleDateString('es-ES', { month: 'long', year: 'numeric' }).toUpperCase();

        return (
          <div key={idx} className="asis-holiday-month">
            <h5 className="asis-holiday-month-title">{monthName}</h5>
            <div className="asis-holiday-weekdays">
              {['L', 'M', 'X', 'J', 'V', 'S', 'D'].map((d) => (
                <div key={d}>{d}</div>
              ))}
            </div>
            <div className="asis-holiday-days">
              {Array.from({ length: startDay }).map((_, i) => (
                <div key={`empty-${i}`} className="asis-holiday-day asis-holiday-day-empty" />
              ))}
              {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((day) => {
                const dateObj = new Date(year, month, day);
                const dateStr = toDateStr(year, month, day);
                const dayOfWeek = dateObj.getDay();
                const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
                const isHoliday = holidays.includes(dateStr);
                const isInRange = dateObj >= rangeStart && dateObj <= rangeEnd;

                // Fuera de rango queda deshabilitado; dentro, se colorea según festivo/fin de semana/lectivo
                let variant = 'out';
                if (isInRange) variant = isHoliday ? 'holiday' : isWeekend ? 'weekend' : 'lectivo';

                return (
                  <button
                    type="button"
                    key={day}
                    className={`asis-holiday-day asis-holiday-day-${variant}`}
                    disabled={!isInRange}
                    title={isInRange ? (isHoliday ? 'Festivo' : 'Lectivo') : 'Fuera de rango'}
                    onClick={() => isInRange && onToggle(dateStr)}
                  >
                    {day}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
