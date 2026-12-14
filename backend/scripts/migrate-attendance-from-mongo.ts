// Migra `registeredCourses`, `itineraries` y `attendanceSettings` (reglas de
// grupo) desde un export JSON de la app Control Asistencia original a las
// tablas Prisma del nuevo módulo. NO migra `asistencia` (los resultados se
// recalculan con "Sincronizar") ni `users` (usa los usuarios existentes de
// Moodle Insights).
//
// Uso:
//   npx ts-node -r tsconfig-paths/register scripts/migrate-attendance-from-mongo.ts <export.json>
//
// Formato esperado de <export.json> (mongoexport --jsonArray por colección,
// unidos en un único objeto):
//   {
//     "registeredCourses": [...],
//     "itineraries": [...],
//     "attendanceSettings": [...]
//   }
//
// Cada curso/itinerario trae su propio `moodleUrl`; este script busca la
// `Platform` existente cuya `url` coincida (normalizando barras finales) y
// falla con un aviso si no la encuentra — no crea plataformas nuevas.
import * as fs from 'fs';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

function normalizeUrl(url: string): string {
  return (url || '').trim().replace(/\/+$/, '').toLowerCase();
}

async function main() {
  const file = process.argv[2];
  if (!file) {
    console.error('Uso: migrate-attendance-from-mongo.ts <export.json>');
    process.exit(1);
  }
  const raw = JSON.parse(fs.readFileSync(file, 'utf-8'));
  const registeredCourses: any[] = raw.registeredCourses || [];
  const itineraries: any[] = raw.itineraries || [];
  const attendanceSettings: any[] = raw.attendanceSettings || [];

  const platforms = await prisma.platform.findMany();
  const platformByUrl = new Map(platforms.map((p) => [normalizeUrl(p.url), p]));

  const resolvePlatform = (url: string) => {
    const p = platformByUrl.get(normalizeUrl(url));
    if (!p) console.warn(`⚠️  Sin Platform para moodleUrl="${url}" — se omite.`);
    return p;
  };

  // 1. Itinerarios (mapa de _id de Mongo -> id de Prisma, para enlazar cursos)
  const itineraryIdMap = new Map<string, string>();
  for (const it of itineraries) {
    const platform = resolvePlatform(it.moodleUrl);
    if (!platform) continue;
    const created = await prisma.attendanceItinerary.create({
      data: {
        platformId: platform.id,
        name: it.name,
        parentCourseId: Number(it.parentCourseId) || 0,
        entityName: it.entityName || null,
        cif: it.cif || null,
      },
    });
    itineraryIdMap.set(String(it._id), created.id);
    console.log(`✓ Itinerario "${it.name}" migrado`);
  }

  // 2. Cursos (mapa de courseId numérico de Moodle -> id de Prisma, para las reglas de grupo)
  const courseIdMap = new Map<number, string>();
  for (const c of registeredCourses) {
    const platform = resolvePlatform(c.moodleUrl);
    if (!platform) continue;
    const itineraryId = c.itineraryId ? itineraryIdMap.get(String(c.itineraryId)) : undefined;
    const created = await prisma.attendanceCourse.upsert({
      where: { platformId_moodleCourseId: { platformId: platform.id, moodleCourseId: Number(c.courseId) } },
      create: {
        platformId: platform.id,
        moodleCourseId: Number(c.courseId),
        shortname: c.shortname || '',
        fullname: c.fullname || '',
        entityName: c.entityName || null,
        cif: c.cif || null,
        imageSourceUrl: null, // se re-detecta en el próximo "Registrar curso"/sync si hace falta
        startDate: c.startDate ? new Date(c.startDate) : null,
        endDate: c.endDate ? new Date(c.endDate) : null,
        minMinutes: Number(c.minMinutes) || 170,
        globalThreshold: Number(c.globalThreshold) || 80,
        totalHours: c.totalHours || null,
        scheduleTime: c.scheduleTime || null,
        holidays: Array.isArray(c.holidays) ? c.holidays : [],
        sortOrder: Number(c.sortOrder) || 0,
        itineraryId: itineraryId || null,
      },
      update: {},
    });
    courseIdMap.set(Number(c.courseId), created.id);
    console.log(`✓ Curso "${c.shortname}" (Moodle ${c.courseId}) migrado`);
  }

  // 3. Reglas de grupo — requiere moodleGroupId; el export original guarda
  // groupId como texto (puede ser el id de grupo de Moodle, o a veces el
  // propio nombre si la plataforma no usa grupos "de verdad"). Si no es
  // numérico, se omite y hay que crearla a mano desde la pantalla de
  // Grupos/Calendario (requiere consultar Moodle para resolver el id real).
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
    await prisma.attendanceGroupRule.upsert({
      where: { courseId_moodleGroupId: { courseId, moodleGroupId } },
      create: {
        courseId,
        moodleGroupId,
        groupName: s.groupName || '',
        startDate: s.startDate ? new Date(s.startDate) : new Date(),
        endDate: s.endDate ? new Date(s.endDate) : new Date(),
        scheduleTime: s.scheduleTime || '09:00 - 14:00',
        holidays: Array.isArray(s.holidays) ? s.holidays : [],
        minMinutesPerDay: Number(s.minMinutesPerDay) || 170,
        globalAttendancePercent: Number(s.globalAttendancePercent) || 80,
      },
      update: {},
    });
    console.log(`✓ Regla de grupo "${s.groupName}" migrada`);
  }

  console.log('\nMigración completada. Los resultados de asistencia NO se migran: sincroniza cada curso desde el panel para recalcularlos.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
