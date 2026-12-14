// Copia LITERAL (sin tocar ni una línea de lógica) de
// control-asistencia/dashboard-asistencia-moodle-main/src/server.ts
// líneas 3324-3438, solo para que session-calc.verify.ts pueda comparar la
// versión portada contra el original byte a byte. NO USAR en producción —
// usa `new Date(ts).getHours()`, que depende de la TZ del proceso (el bug
// que la versión portada corrige con madridDecimalHour).

export function parseHoraDecimal(str: string, fallback: number): number {
  if (!str) return fallback;
  const limpio = str.trim().replace(/H/gi, ':').replace(/\s/g, '');
  const m = limpio.match(/^(\d{1,2})[:.](\d{1,2})$/);
  if (m) return parseInt(m[1], 10) + parseInt(m[2], 10) / 60;
  const soloHora = limpio.match(/^(\d{1,2})$/);
  if (soloHora) return parseInt(soloHora[1], 10);
  return fallback;
}

export function reconstruirMinutosSesion(
  eventosMs: number[],
  horarioTexto: string,
  umbralInactividadMin: number = 30,
): number {
  if (!eventosMs || eventosMs.length === 0) return 0;

  let horaInicio = 0;
  let horaFin = 24;
  if (horarioTexto && horarioTexto.includes('-')) {
    const partes = horarioTexto.split('-');
    horaInicio = parseHoraDecimal(partes[0], 0);
    horaFin = parseHoraDecimal(partes[1], 24);
  }

  const dentroHorario = (ts: number) => {
    const d = new Date(ts);
    const h = d.getHours() + d.getMinutes() / 60;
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

export function extraerSesiones(
  eventosMs: number[],
  horarioTexto: string,
  umbralInactividadMin: number = 30,
): { startMs: number; endMs: number; minutes: number }[] {
  if (!eventosMs || eventosMs.length === 0) return [];

  let horaInicio = 0;
  let horaFin = 24;
  if (horarioTexto && horarioTexto.includes('-')) {
    const partes = horarioTexto.split('-');
    horaInicio = parseHoraDecimal(partes[0], 0);
    horaFin = parseHoraDecimal(partes[1], 24);
  }

  const dentroHorario = (ts: number) => {
    const d = new Date(ts);
    const h = d.getHours() + d.getMinutes() / 60;
    return h >= horaInicio && h <= horaFin;
  };

  const ev = eventosMs.filter(dentroHorario).sort((a, b) => a - b);
  if (ev.length === 0) return [];

  if (ev.length === 1) {
    return [{ startMs: ev[0], endMs: ev[0], minutes: 0 }];
  }

  const umbralMs = umbralInactividadMin * 60_000;
  const sesiones: { startMs: number; endMs: number; minutes: number }[] = [];
  let sessionStart = ev[0];
  let prev = ev[0];

  for (let i = 1; i < ev.length; i++) {
    const t = ev[i];
    if (t - prev > umbralMs) {
      const mins = Math.round((prev - sessionStart) / 60_000);
      sesiones.push({ startMs: sessionStart, endMs: prev, minutes: mins });
      sessionStart = t;
    }
    prev = t;
  }
  const mins = Math.round((prev - sessionStart) / 60_000);
  sesiones.push({ startMs: sessionStart, endMs: prev, minutes: mins });

  return sesiones;
}
