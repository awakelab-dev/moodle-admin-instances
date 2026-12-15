// Migra `registeredCourses`, `itineraries` y `attendanceSettings` (reglas de
// grupo) desde un export de Mongo de la app Control Asistencia original a las
// tablas Prisma del nuevo módulo. NO migra `asistencia` (los resultados se
// recalculan con "Sincronizar") ni `users` (usa los usuarios existentes de
// Moodle Insights).
//
// Uso:
//   npx ts-node -r tsconfig-paths/register scripts/migrate-attendance-from-mongo.ts <carpeta-export> [--dry-run]
//
// <carpeta-export> es la carpeta descomprimida de un export de mongoexport
// (un archivo .ejson por colección: registeredCourses.ejson, itineraries.ejson,
// attendanceSettings.ejson — las que falten se tratan como vacías).
//
// --dry-run: no escribe nada en Postgres, solo imprime qué migraría (y por
// qué se omitiría cada fila que no se pueda migrar). Pensado para revisar el
// resultado antes de aplicarlo de verdad.
//
// Los tokens de Moodle que trae el export (`moodleToken`) NUNCA se leen ni
// se migran: cada curso/itinerario se asocia por `moodleUrl` a una `Platform`
// que YA existe en Postgres con su propio token — si no hay Platform para esa
// URL, esa fila se omite con un aviso (no se crea una Platform nueva).
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

function normalizeUrl(url: string): string {
  return (url || '').trim().replace(/\/+$/, '').toLowerCase();
}

// Unwrap mínimo de MongoDB Extended JSON ($oid, $numberInt, $numberLong,
// $numberDouble, $date) a valores JS planos — evita añadir una dependencia
// (bson/mongodb) solo para leer 3 archivos pequeños una vez.
function unwrapEjson(value: any): any {
  if (Array.isArray(value)) return value.map(unwrapEjson);
  if (value && typeof value === 'object') {
    if ('$oid' in value) return value.$oid;
    if ('$numberInt' in value) return Number(value.$numberInt);
    if ('$numberLong' in value) return Number(value.$numberLong);
    if ('$numberDouble' in value) return Number(value.$numberDouble);
    if ('$date' in value) {
      const d = value.$date;
      return new Date(typeof d === 'object' && '$numberLong' in d ? Number(d.$numberLong) : d);
    }
    const out: any = {};
    for (const [k, v] of Object.entries(value)) out[k] = unwrapEjson(v);
    return out;
  }
  return value;
}

function readEjson(dir: string, filename: string): any[] {
  const file = path.join(dir, filename);
  if (!fs.existsSync(file)) return [];
  return unwrapEjson(JSON.parse(fs.readFileSync(file, 'utf-8')));
}

async function main() {
  const dir = process.argv[2];
  const dryRun = process.argv.includes('--dry-run');
  if (!dir) {
    console.error('Uso: migrate-attendance-from-mongo.ts <carpeta-export> [--dry-run]');
    process.exit(1);
  }

  const registeredCourses = readEjson(dir, 'registeredCourses.ejson');
  const itineraries = readEjson(dir, 'itineraries.ejson');
  const attendanceSettings = readEjson(dir, 'attendanceSettings.ejson');

  console.log(`Leídos: ${registeredCourses.length} curso(s), ${itineraries.length} itinerario(s), ${attendanceSettings.length} regla(s) de grupo.`);
  if (dryRun) console.log('— Modo simulación (--dry-run): no se escribe nada en Postgres —\n');

  const platforms = await prisma.platform.findMany();
  const platformByUrl = new Map(platforms.map((p) => [normalizeUrl(p.url), p]));

  const resolvePlatform = (url: string) => {
    const p = platformByUrl.get(normalizeUrl(url));
    if (!p) console.warn(`⚠️  Sin Platform para moodleUrl="${url}" — se omite (no se crea una Platform nueva).`);
    return p;
  };

  const itineraryIdMap = new Map<string, string>();
  for (const it of itineraries) {
    const platform = resolvePlatform(it.moodleUrl);
    if (!platform) continue;
    const data = {
      platformId: platform.id,
      name: it.name,
      parentCourseId: Number(it.parentCourseId) || 0,
      entityName: it.entityName || null,
      cif: it.cif || null,
    };
    if (dryRun) {
      console.log(`[dry-run] crearía AttendanceItinerary "${it.name}" → Platform "${platform.name}"`);
      itineraryIdMap.set(String(it._id), `dryrun-${it._id}`);
    } else {
      const created = await prisma.attendanceItinerary.create({ data });
      itineraryIdMap.set(String(it._id), created.id);
      console.log(`✓ Itinerario "${it.name}" migrado`);
    }
  }

  const courseIdMap = new Map<number, string>();
  for (const c of registeredCourses) {
    const platform = resolvePlatform(c.moodleUrl);
    if (!platform) continue;
    const itineraryId = c.itineraryId ? itineraryIdMap.get(String(c.itineraryId)) : undefined;
    const moodleCourseId = Number(c.courseId);
    const data = {
      platformId: platform.id,
      moodleCourseId,
      shortname: c.shortname || '',
      fullname: c.fullname || '',
      entityName: c.entityName || null,
      cif: c.cif || null,
      imageSourceUrl: null as string | null,
      startDate: c.startDate ? new Date(c.startDate) : null,
      endDate: c.endDate ? new Date(c.endDate) : null,
      minMinutes: Number(c.minMinutes) || 170,
      globalThreshold: Number(c.globalThreshold) || 80,
      totalHours: c.totalHours || null,
      scheduleTime: c.scheduleTime || null,
      holidays: Array.isArray(c.holidays) ? c.holidays : [],
      sortOrder: Number(c.sortOrder) || 0,
      itineraryId: itineraryId || null,
    };
    if (dryRun) {
      console.log(`[dry-run] crearía/actualizaría AttendanceCourse "${c.shortname}" (Moodle ${moodleCourseId}) → Platform "${platform.name}"`);
      courseIdMap.set(moodleCourseId, `dryrun-${moodleCourseId}`);
    } else {
      const created = await prisma.attendanceCourse.upsert({
        where: { platformId_moodleCourseId: { platformId: platform.id, moodleCourseId } },
        create: data,
        update: {},
      });
      courseIdMap.set(moodleCourseId, created.id);
      console.log(`✓ Curso "${c.shortname}" (Moodle ${moodleCourseId}) migrado`);
    }
  }

  // Reglas de grupo — requieren moodleGroupId; el export original guarda
  // groupId como texto (puede ser el id de grupo de Moodle, o a veces el
  // propio nombre si la plataforma no usa grupos "de verdad"). Si no es
  // numérico, se omite y hay que crearla a mano desde Grupos/Calendario.
  for (const s of attendanceSettings) {
    const courseId = courseIdMap.get(Number(s.courseId));
    if (!courseId) {
      console.warn(`⚠️  Regla de grupo "${s.groupName}" (courseId=${s.courseId}): curso no migrado, se omite.`);
      continue;
    }
    const moodleGroupId = Number(s.groupId);
    if (!Number.isFinite(moodleGroupId)) {
      console.warn(`⚠️  Regla de grupo "${s.groupName}": groupId="${s.groupId}" no es numérico — migra esta regla a mano desde Grupos/Calendario.`);
      continue;
    }
    const data = {
      courseId,
      moodleGroupId,
      groupName: s.groupName || '',
      startDate: s.startDate ? new Date(s.startDate) : new Date(),
      endDate: s.endDate ? new Date(s.endDate) : new Date(),
      scheduleTime: s.scheduleTime || '09:00 - 14:00',
      holidays: Array.isArray(s.holidays) ? s.holidays : [],
      minMinutesPerDay: Number(s.minMinutesPerDay) || 170,
      globalAttendancePercent: Number(s.globalAttendancePercent) || 80,
    };
    if (dryRun) {
      console.log(`[dry-run] crearía/actualizaría AttendanceGroupRule "${s.groupName}" (moodleGroupId=${moodleGroupId})`);
    } else {
      await prisma.attendanceGroupRule.upsert({
        where: { courseId_moodleGroupId: { courseId, moodleGroupId } },
        create: data,
        update: {},
      });
      console.log(`✓ Regla de grupo "${s.groupName}" migrada`);
    }
  }

  console.log(dryRun ? '\nSimulación completada (no se escribió nada).' : '\nMigración completada. Los resultados de asistencia NO se migran: sincroniza cada curso desde el panel para recalcularlos.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
