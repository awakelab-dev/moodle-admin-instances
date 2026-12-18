// Script de verificación (no hay jest configurado en este backend todavía):
// compara la versión PORTADA (session-calc.ts, TZ explícita Europe/Madrid)
// contra una copia LITERAL del original (legacy-reference.ts, TZ del
// proceso) con los mismos eventos de entrada, y confirma casos conocidos del
// documento de integración (sección 8.2/8.3).
//
// Se ejecuta dos veces, con dos TZ de proceso distintas (ver
// package.json → "test:attendance"), porque el original depende de
// `process.env.TZ` y la versión portada no:
//   - TZ=Europe/Madrid: deben coincidir EXACTAMENTE (misma lógica, sin TZ de
//     por medio) — es la comparación que pidió el instructor.
//   - TZ=America/New_York: el original da minutos SOLO si el reloj del
//     servidor es casualmente Madrid; con otra TZ, su resultado cambia y dejan de
//     coincidir — demuestra el bug que corrige madridDecimalHour cuando el
//     servidor no está en hora de Madrid (como ya le pasaba al desplegado
//     original si alguna vez corriera con otro TZ de proceso).
import * as ported from '../session-calc';
import * as legacy from './legacy-reference';

let failures = 0;

// Compara por valor serializado (vale para primitivos y arrays/objetos simples) e imprime el resultado
function assertEqual(label: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? '✅' : '❌'} ${label}: actual=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}`);
  if (!ok) failures++;
}

// Para las comparaciones portada-vs-legacy que dependen de getHours() del
// proceso (legacy no es TZ-explícito): solo deben coincidir EXACTAMENTE
// cuando el proceso corre en Europe/Madrid. Con otra TZ, SE ESPERA que
// diverjan (es justo lo que demuestra el bloque final del script), así que
// aquí no cuentan como fallo — solo se informan.
function assertEqualOnlyInMadrid(label: string, actual: unknown, expected: unknown) {
  if (process.env.TZ === 'Europe/Madrid') {
    assertEqual(label, actual, expected);
  } else {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    console.log(`${ok ? 'ℹ️ ' : 'ℹ️ '} ${label} (TZ≠Madrid, divergencia esperada, no cuenta como fallo): actual=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}`);
  }
}

// Madrid en diciembre es CET = UTC+1 (sin horario de verano), así que un
// timestamp "hh:mm hora Madrid" es sencillamente UTC(hh-1, mm).
function madridTs(day: number, hh: number, mm: number): number {
  return Date.UTC(2026, 11, day, hh - 1, mm, 0);
}

const processTz = process.env.TZ || '(sin definir)';
console.log(`\n=== session-calc.verify — TZ del proceso: ${processTz} ===`);

// Caso 1: dos sesiones con un hueco > 30 min entre ellas, dentro de 09:00-14:00.
// La sesión 2 necesita eventos separados por <=30 min entre sí para no
// fragmentarse ella misma en sesiones puntuales de 0 minutos.
const eventosCaso1 = [
  madridTs(15, 9, 5),
  madridTs(15, 9, 20),
  madridTs(15, 9, 45), // fin sesión 1 (09:05-09:45 = 40 min)
  madridTs(15, 10, 25), // hueco de 40 min > umbral 30 -> sesión nueva
  madridTs(15, 10, 45),
  madridTs(15, 11, 5),
  madridTs(15, 11, 25),
  madridTs(15, 11, 45),
  madridTs(15, 12, 5),
  madridTs(15, 12, 25),
  madridTs(15, 12, 45),
  madridTs(15, 13, 5),
  madridTs(15, 13, 25),
  madridTs(15, 13, 55), // fin sesión 2 (10:25-13:55 = 210 min)
];
const horario1 = '09:00 - 14:00';

assertEqualOnlyInMadrid(
  'Caso 1 — minutos totales (portada vs legacy, mismos eventos)',
  ported.reconstruirMinutosSesion(eventosCaso1, horario1),
  legacy.reconstruirMinutosSesion(eventosCaso1, horario1),
);
assertEqual('Caso 1 — minutos esperados = 40 + 210 = 250', ported.reconstruirMinutosSesion(eventosCaso1, horario1), 250);
assertEqualOnlyInMadrid(
  'Caso 1 — sesiones (portada vs legacy)',
  ported.extraerSesiones(eventosCaso1, horario1),
  legacy.extraerSesiones(eventosCaso1, horario1),
);

// Caso 2: un solo evento en el día => 0 minutos (duración desconocida).
const eventosCaso2 = [madridTs(16, 10, 0)];
assertEqualOnlyInMadrid(
  'Caso 2 — un solo evento = 0 (portada vs legacy)',
  ported.reconstruirMinutosSesion(eventosCaso2, horario1),
  legacy.reconstruirMinutosSesion(eventosCaso2, horario1),
);
assertEqual('Caso 2 — minutos esperados = 0', ported.reconstruirMinutosSesion(eventosCaso2, horario1), 0);

// Caso 3: formato de horario "9H30 - 14H" (variante aceptada por parseHoraDecimal).
assertEqual('Caso 3 — parseHoraDecimal("9H30") = 9.5', ported.parseHoraDecimal('9H30', 0), 9.5);
assertEqual('Caso 3 — parseHoraDecimal("9H30") == legacy', ported.parseHoraDecimal('9H30', 0), legacy.parseHoraDecimal('9H30', 0));

const eventosCaso3 = [madridTs(17, 9, 35), madridTs(17, 9, 50), madridTs(17, 10, 10)];
const horario3 = '9H30 - 14H';
assertEqualOnlyInMadrid(
  'Caso 3 — sesión dentro de "9H30-14H" (portada vs legacy)',
  ported.reconstruirMinutosSesion(eventosCaso3, horario3),
  legacy.reconstruirMinutosSesion(eventosCaso3, horario3),
);
assertEqual('Caso 3 — minutos esperados = 9:35 a 10:10 = 35', ported.reconstruirMinutosSesion(eventosCaso3, horario3), 35);

// Caso 4: eventos fuera de la ventana horaria del grupo se descartan antes de calcular.
const eventosCaso4 = [
  madridTs(18, 7, 0), // antes de las 9:00 -> descartado
  madridTs(18, 9, 10),
  madridTs(18, 9, 40),
  madridTs(18, 20, 0), // después de las 14:00 -> descartado
];
assertEqualOnlyInMadrid(
  'Caso 4 — eventos fuera de horario descartados (portada vs legacy)',
  ported.reconstruirMinutosSesion(eventosCaso4, horario1),
  legacy.reconstruirMinutosSesion(eventosCaso4, horario1),
);
assertEqual('Caso 4 — minutos esperados = 9:10 a 9:40 = 30', ported.reconstruirMinutosSesion(eventosCaso4, horario1), 30);

if (processTz !== 'Europe/Madrid') {
  // Con el proceso en otra TZ, el original (que usa getHours() del proceso)
  // deja de coincidir con la versión portada (que sigue fija en Madrid) —
  // es la prueba de que madridDecimalHour corrige la dependencia de TZ que
  // señala la sección 12.6 del documento de integración.
  const distinto = ported.reconstruirMinutosSesion(eventosCaso1, horario1) !== legacy.reconstruirMinutosSesion(eventosCaso1, horario1);
  console.log(
    `${distinto ? '✅' : '⚠️ '} Con TZ de proceso distinta de Madrid, portada y legacy DEBERÍAN divergir (demuestra el bug que corrige madridDecimalHour): ${distinto ? 'divergen, como se esperaba' : 'coincidieron igualmente (revisar)'}`,
  );
}

console.log(`\n${failures === 0 ? '✅ Todos los casos esperados pasaron' : `❌ ${failures} caso(s) fallaron`} (TZ=${processTz})\n`);
process.exit(failures === 0 ? 0 : 1);
