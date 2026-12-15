// Portado función a función desde
// control-asistencia/dashboard-asistencia-moodle-main/src/server.ts
// (líneas 3324-3438 de esa versión): parseHoraDecimal, reconstruirMinutosSesion,
// extraerSesiones. Mismo algoritmo exacto (verificado contra el código fuente
// de Moodle Course Dedication), con un único cambio deliberado: el filtro de
// "dentro del horario" usaba `new Date(ts).getHours()` (hora LOCAL DEL
// PROCESO); aquí usa `madridDecimalHour(ts)` (Europe/Madrid explícita, ver
// madrid-time.ts) — pedido del instructor para no depender de la TZ del
// servidor. `session-calc.verify.ts` comprueba que, con el proceso en
// Europe/Madrid, esta versión da exactamente los mismos minutos que el
// original.
import { madridDecimalHour } from './madrid-time';

export const DEFAULT_IDLE_MINUTES = 30;

/** Parsea "HH:MM" a hora decimal real: "09:30" -> 9.5 (no 9.30). Acepta "9H30", "09:30", "9". */
export function parseHoraDecimal(str: string | undefined | null, fallback: number): number {
  if (!str) return fallback;
  const limpio = str.trim().replace(/H/gi, ':').replace(/\s/g, '');
  const m = limpio.match(/^(\d{1,2})[:.](\d{1,2})$/);
  if (m) return parseInt(m[1], 10) + parseInt(m[2], 10) / 60;
  const soloHora = limpio.match(/^(\d{1,2})$/);
  if (soloHora) return parseInt(soloHora[1], 10);
  return fallback;
}

export function parseHorario(horarioTexto: string | undefined | null): { horaInicio: number; horaFin: number } {
  let horaInicio = 0;
  let horaFin = 24;
  if (horarioTexto && horarioTexto.includes('-')) {
    const partes = horarioTexto.split('-');
    horaInicio = parseHoraDecimal(partes[0], 0);
    horaFin = parseHoraDecimal(partes[1], 24);
  }
  return { horaInicio, horaFin };
}

/**
 * Reconstruye los MINUTOS REALES de sesión a partir de TODOS los eventos de un día.
 * Replica el algoritmo del bloque Course Dedication de Moodle:
 *   1. ordena los eventos por tiempo,
 *   2. recorre: si el hueco entre dos eventos consecutivos SUPERA el umbral de
 *      inactividad, cierra la sesión actual (el hueco NO se cuenta) y abre una nueva,
 *   3. la duración de cada sesión = último clic - primer clic de esa sesión,
 *   4. suma todas las sesiones del día.
 * Recorta los eventos a la ventana horaria del grupo/curso (ej: 09:00-14:00),
 * evaluada en hora LOCAL DE Europe/Madrid (no la del proceso, a diferencia del original).
 * Un solo evento => 0 (la duración real es desconocida; lo trata el llamador).
 */
export function reconstruirMinutosSesion(
  eventosMs: number[],
  horarioTexto: string | undefined | null,
  umbralInactividadMin: number = DEFAULT_IDLE_MINUTES,
): number {
  if (!eventosMs || eventosMs.length === 0) return 0;

  const { horaInicio, horaFin } = parseHorario(horarioTexto);
  const dentroHorario = (ts: number) => {
    const h = madridDecimalHour(ts);
    return h >= horaInicio && h <= horaFin;
  };

  const ev = eventosMs.filter(dentroHorario).sort((a, b) => a - b);
  if (ev.length < 2) return 0;

  const umbralMs = umbralInactividadMin * 60_000;
  let sessionStart = ev[0];
  let prev = ev[0];
  let totalMs = 0;

  for (let i = 1; i < ev.length; i++) {
    const t = ev[i];
    if (t - prev > umbralMs) {
      totalMs += prev - sessionStart;
      sessionStart = t;
    }
    prev = t;
  }
  totalMs += prev - sessionStart;

  return Math.round(totalMs / 60_000);
}

export interface SessionRange {
  startMs: number;
  endMs: number;
  minutes: number;
}

/**
 * Devuelve las sesiones individuales como rangos [{startMs, endMs, minutes}].
 * Misma lógica que reconstruirMinutosSesion pero conserva los límites de cada sesión
 * (usado para el detalle "09:02-10:15, 11:00-13:40" del informe diario).
 */
export function extraerSesiones(
  eventosMs: number[],
  horarioTexto: string | undefined | null,
  umbralInactividadMin: number = DEFAULT_IDLE_MINUTES,
): SessionRange[] {
  if (!eventosMs || eventosMs.length === 0) return [];

  const { horaInicio, horaFin } = parseHorario(horarioTexto);
  const dentroHorario = (ts: number) => {
    const h = madridDecimalHour(ts);
    return h >= horaInicio && h <= horaFin;
  };

  const ev = eventosMs.filter(dentroHorario).sort((a, b) => a - b);
  if (ev.length === 0) return [];

  if (ev.length === 1) {
    return [{ startMs: ev[0], endMs: ev[0], minutes: 0 }];
  }

  const umbralMs = umbralInactividadMin * 60_000;
  const sesiones: SessionRange[] = [];
  let sessionStart = ev[0];
  let prev = ev[0];

  for (let i = 1; i < ev.length; i++) {
    const t = ev[i];
    if (t - prev > umbralMs) {
      sesiones.push({ startMs: sessionStart, endMs: prev, minutes: Math.round((prev - sessionStart) / 60_000) });
      sessionStart = t;
    }
    prev = t;
  }
  sesiones.push({ startMs: sessionStart, endMs: prev, minutes: Math.round((prev - sessionStart) / 60_000) });

  return sesiones;
}
