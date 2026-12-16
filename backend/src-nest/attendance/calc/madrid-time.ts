// Ayudante de zona horaria EXPLÍCITA (Europe/Madrid) para todos los cálculos
// de fecha/hora de Control Asistencia: reconstrucción de sesiones, rango de
// fechas de un grupo, día de la semana de los informes y entrada/salida.
//
// La app original (server.ts) usaba `new Date(ts).getHours()` / `getFullYear()`
// etc., que dependen de la zona horaria del PROCESO (variable de entorno TZ
// del servidor) — el propio documento de integración lo señala como punto a
// resolver (sección 12.6: "mejor, cambiar el código para usar una zona
// horaria explícita"). Aquí se usa `Intl.DateTimeFormat` con
// `timeZone: 'Europe/Madrid'`, que no depende de nada del entorno del
// proceso ni necesita ninguna librería de fechas nueva.

const MADRID_TZ = 'Europe/Madrid';

// Formateador reutilizable: 'en-CA' da componentes en orden YYYY-MM-DD y
// hora en 24h sin AM/PM, fáciles de parsear sin ambigüedad.
const PARTS_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: MADRID_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

interface MadridParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number; // 0-23
  minute: number;
  second: number;
}

function getMadridParts(timestampMs: number): MadridParts {
  const parts = PARTS_FORMATTER.formatToParts(new Date(timestampMs));
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') map[part.type] = part.value;
  }
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(map.hour),
    minute: Number(map.minute),
    second: Number(map.second),
  };
}

/** 'YYYY-MM-DD' del día calendario en Europe/Madrid al que pertenece este timestamp (ms). */
export function madridDateKey(timestampMs: number): string {
  const p = getMadridParts(timestampMs);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/** Hora decimal (0-23.99) en Europe/Madrid de este timestamp (ms) — equivalente al `d.getHours() + d.getMinutes()/60` del original, pero con TZ fija. */
export function madridDecimalHour(timestampMs: number): number {
  const p = getMadridParts(timestampMs);
  return p.hour + p.minute / 60;
}

/** Día de la semana (0=domingo..6=sábado) en Europe/Madrid — para agrupar informes semanales por día de lunes a sábado. */
export function madridWeekday(timestampMs: number): number {
  const p = getMadridParts(timestampMs);
  // Date.UTC con los componentes locales de Madrid da un instante cuyo
  // getUTCDay() coincide con el día de la semana real en Madrid, sin
  // depender de la TZ del proceso.
  return new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
}

/** 'YYYY-MM-DD' (hoy) en Europe/Madrid. */
export function madridTodayKey(): string {
  return madridDateKey(Date.now());
}

/**
 * Convierte una hora de pared en Europe/Madrid (año, mes 1-12, día, hora
 * 0-23, minuto) al timestamp UTC (ms) que representa, sin depender de la
 * zona horaria del proceso. Usado por el fallback de Report Builder (fechas
 * en texto libre tipo "15 de enero de 2026 10:30"), que antes construía el
 * timestamp con `new Date(...)` interpretado en la TZ local del servidor.
 */
export function madridWallTimeToMs(year: number, month: number, day: number, hour: number, minute: number): number {
  const guessUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0);
  const guessParts = getMadridParts(guessUtcMs);
  const guessAsUtcMs = Date.UTC(guessParts.year, guessParts.month - 1, guessParts.day, guessParts.hour, guessParts.minute, guessParts.second);
  const offsetMs = guessAsUtcMs - guessUtcMs;
  return guessUtcMs - offsetMs;
}
