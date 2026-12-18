import * as fs from 'fs';
import * as path from 'path';
import * as ExcelJS from 'exceljs';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AttendanceAccessService } from './attendance-access.service';
import { AttendanceDefaultsService } from './attendance-defaults.service';
import { extraerSesiones, parseHorario } from './calc/session-calc';
import { madridDecimalHour, madridWeekday } from './calc/madrid-time';
import type { PublicUser } from '../auth/auth.service';

const DAY_NAMES = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const LOGO_PATH = path.join(__dirname, 'assets', 'logo.png');

// Formatea un timestamp como hora HH:MM en zona horaria de Madrid
function formatTimeMadrid(tsMs: number | null | undefined): string {
  if (!tsMs) return '--:--';
  const d = new Date(tsMs);
  // Para mostrar hora de pared usamos Intl Madrid, no getHours() del proceso.
  const parts = new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d);
  const h = parts.find((p) => p.type === 'hour')?.value ?? '00';
  const m = parts.find((p) => p.type === 'minute')?.value ?? '00';
  return `${h}:${m}`;
}

// Usa mediodía UTC para evitar que comparaciones de fecha crucen de día por desfase horario
function dateKeyToUtcNoon(dateKey: string): Date {
  return new Date(dateKey + 'T12:00:00Z');
}

// Puerto función a función de `GET /api/reports/weekly-export` y
// `GET /api/reports/daily-export` del original (server.ts líneas 932-1636):
// misma consolidación por alumno, mismas reglas APTO/NO APTO, mismo formato
// de Excel con ExcelJS (logo, cabecera, hoja por grupo / columnas diarias).
// Cambios: reglas por `moodleGroupId` (no por nombre) y días de la semana
// calculados con `madridWeekday` (Europe/Madrid explícita).
@Injectable()
export class AttendanceReportsService {
  constructor(
    private prisma: PrismaService,
    private access: AttendanceAccessService,
    private defaults: AttendanceDefaultsService,
  ) {}

  // Carga curso + reglas por grupo + resultados de asistencia, aplicando filtros de grupo/alumno
  private async loadCourseAndResults(courseId: string, currentUser: PublicUser, groupId?: number, userQuery?: string) {
    const course = await this.access.getPlatformForCourse(courseId);
    await this.access.assertCourseAllowed(currentUser, course);

    const rules = await this.prisma.attendanceGroupRule.findMany({ where: { courseId } });
    // Indexa reglas por moodleGroupId para lookup O(1) por alumno
    const ruleByGroupId = new Map(rules.map((r) => [r.moodleGroupId, r]));

    let results = await this.prisma.attendanceResult.findMany({
      where: { courseId },
      include: { days: true },
      orderBy: { fullname: 'asc' },
    });

    if (groupId != null) {
      results = results.filter((r) => r.moodleGroupId === groupId);
    }

    // Puerto de server.ts:1030/1427: búsqueda de alumno por substring, sin
    // distinguir mayúsculas/acentos no se normaliza en el original tampoco.
    if (userQuery) {
      const q = userQuery.toLowerCase().trim();
      results = results.filter((r) => r.fullname.toLowerCase().includes(q) || r.username.toLowerCase().includes(q));
    }

    return { course, rules, ruleByGroupId, results };
  }

  // Genera la vista previa (JSON) del informe semanal: minutos por día y estado APTO/NO APTO por alumno
  async weeklyPreview(courseId: string, currentUser: PublicUser, startDate: string, endDate: string, groupId?: number, userQuery?: string) {
    const defaults = await this.defaults.get();
    const { course, ruleByGroupId, results } = await this.loadCourseAndResults(courseId, currentUser, groupId, userQuery);

    const diasSemana = this.buildWeekDays(startDate, endDate, ruleByGroupId);

    return results.map((user) => {
      const rule = user.moodleGroupId != null ? ruleByGroupId.get(user.moodleGroupId) : undefined;
      const objetivoDiario = rule?.minMinutesPerDay ?? course.minMinutes ?? defaults.defaultMinMinutes;
      const umbral = rule?.globalAttendancePercent ?? course.globalThreshold ?? defaults.defaultThresholdPercent;
      const feriados = rule?.holidays ?? course.holidays ?? [];
      const inicioG = rule?.startDate ?? course.startDate;
      const finG = rule?.endDate ?? course.endDate;

      const base: Record<string, any> = {
        nombre: user.fullname,
        grupo: user.groupName,
        totalSemana: 0,
        estado: 'PENDIENTE',
        objetivo: objetivoDiario,
      };

      let total = 0;
      let diasHabiles = 0;
      for (const d of diasSemana) {
        const currentD = dateKeyToUtcNoon(d.fechaStr);
        const fueraDeRango = (inicioG && currentD < inicioG) || (finG && currentD > finG);
        const esFeriado = feriados.includes(d.fechaStr);
        if (esFeriado || fueraDeRango) {
          // -1 marca día no lectivo (feriado o fuera del rango del curso/grupo), no cuenta para el objetivo
          base[d.diaNombre] = -1;
          continue;
        }
        diasHabiles++;
        const dayRow = user.days.find((x) => x.date.toISOString().slice(0, 10) === d.fechaStr);
        const mins = dayRow?.minutes ?? 0;
        base[d.diaNombre] = mins;
        total += mins;
      }

      base.totalSemana = total;
      if (diasHabiles === 0) {
        base.estado = 'N/A';
      } else {
        // APTO si el total acumulado cubre el % del umbral sobre el objetivo total de días hábiles
        base.estado = total >= diasHabiles * objetivoDiario * (umbral / 100) ? 'APTO' : 'NO APTO';
      }
      return base;
    });
  }

  // Genera el Excel de control de asistencia semanal (una hoja por grupo), replica el formato legado con ExcelJS
  async weeklyExcel(courseId: string, currentUser: PublicUser, startDate: string, endDate: string, groupId?: number, userQuery?: string): Promise<{ buffer: Buffer; filename: string }> {
    const defaults = await this.defaults.get();
    const { course, ruleByGroupId, results } = await this.loadCourseAndResults(courseId, currentUser, groupId, userQuery);
    const diasSemana = this.buildWeekDays(startDate, endDate, ruleByGroupId);
    const haySabado = diasSemana.some((d) => d.diaNombre === 'Sábado');

    const wb = new ExcelJS.Workbook();
    // Agrupa alumnos por moodleGroupId para generar una hoja por grupo
    const usersByGroup = new Map<number | null, { groupName: string; users: typeof results }>();
    for (const u of results) {
      const key = u.moodleGroupId ?? null;
      const entry = usersByGroup.get(key) || { groupName: u.groupName, users: [] };
      entry.users.push(u);
      usersByGroup.set(key, entry);
    }

    const start = dateKeyToUtcNoon(startDate);
    const end = dateKeyToUtcNoon(endDate);
    const lastCol = haySabado ? 'H' : 'G';
    const colMap: Record<number, string> = { 0: 'C', 1: 'D', 2: 'E', 3: 'F', 4: 'G', 5: 'H' };

    for (const [groupId2, { groupName, users: groupUsers }] of usersByGroup) {
      // Excel limita nombres de hoja a 30 chars y prohíbe ciertos caracteres especiales
      const safeSheetName = groupName.replace(/[\/\\?*\]\[]/g, '').substring(0, 30) || 'Sin Grupo';
      const ws = wb.addWorksheet(safeSheetName);
      ws.columns = [{ width: 15 }, { width: 40 }, { width: 15 }, { width: 15 }, { width: 15 }, { width: 15 }, { width: 15 }, { width: 15 }];
      const rule = groupId2 != null ? ruleByGroupId.get(groupId2) : undefined;
      const objDiario = rule?.minMinutesPerDay ?? course.minMinutes ?? defaults.defaultMinMinutes;
      const feriados = rule?.holidays ?? course.holidays ?? [];
      const inicioG = rule?.startDate ?? course.startDate;
      const finG = rule?.endDate ?? course.endDate;

      let diasHabilesCount = 0;
      let minutosSemanaCabecera = 0;
      for (const d of diasSemana) {
        const currentD = dateKeyToUtcNoon(d.fechaStr);
        const fueraDeRango = (inicioG && currentD < inicioG) || (finG && currentD > finG);
        if (!feriados.includes(d.fechaStr) && !fueraDeRango) {
          diasHabilesCount++;
          minutosSemanaCabecera += objDiario;
        }
      }

      // El logo es opcional: si no existe el asset, se omite sin romper la generación
      if (fs.existsSync(LOGO_PATH)) {
        const logoId = wb.addImage({ filename: LOGO_PATH, extension: 'png' });
        ws.addImage(logoId, { tl: { col: 5, row: 0 }, ext: { width: 180, height: 60 } });
      }

      const fInicio = (rule?.startDate ?? course.startDate)?.toLocaleDateString('es-ES') || '--';
      const fFin = (rule?.endDate ?? course.endDate)?.toLocaleDateString('es-ES') || '--';
      const horario = rule?.scheduleTime || course.scheduleTime || defaults.defaultScheduleTime;
      const entidadNombre = course.entityName || defaults.defaultEntityName;
      const entidadCif = course.cif || defaults.defaultCif;

      ws.mergeCells(`A3:${lastCol}3`); ws.getCell('A3').value = 'CONTROL DE ASISTENCIA SEMANAL';
      ws.getCell('A3').alignment = { horizontal: 'center', vertical: 'middle' };
      ws.getCell('A3').font = { name: 'Arial', size: 14, bold: true, underline: true };

      const mes = start.toLocaleString('es-ES', { month: 'long' });
      ws.mergeCells(`A4:${lastCol}4`); ws.getCell('A4').value = `SEMANA DEL ${start.getUTCDate()} al ${end.getUTCDate()} de ${mes.toUpperCase()} de ${start.getUTCFullYear()}`;
      ws.getCell('A4').alignment = { horizontal: 'center' };
      ws.getCell('A4').font = { name: 'Arial', size: 11, bold: true };

      ws.getCell('A6').value = `ENTIDAD DE FORMACIÓN: ${entidadNombre}`;
      ws.getCell('A7').value = `CENTRO DE FORMACIÓN: ${entidadNombre}`;
      ws.getCell('F6').value = `CIF ${entidadCif}`;
      ['A6', 'A7', 'F6'].forEach((c) => (ws.getCell(c).font = { size: 9, bold: true }));

      ws.mergeCells(`A9:${lastCol}9`); ws.getCell('A9').value = `ESPECIALIDAD FORMATIVA: ${course.fullname.toUpperCase()}`;
      ws.getCell('A9').font = { size: 9, bold: true };

      ws.mergeCells('A10:B10'); ws.getCell('A10').value = `FECHA INICIO: ${fInicio}`;
      ws.mergeCells('C10:E10'); ws.getCell('C10').value = `FECHA FINAL PREVISTA: ${fFin}`;
      ws.getCell('F10').value = `HORAS: ${course.totalHours || defaults.defaultTotalHours}`;
      ws.getCell('G10').value = `HORARIO: ${horario}`;
      ['A10', 'C10', 'F10', 'G10'].forEach((c) => (ws.getCell(c).font = { size: 8 }));

      ws.mergeCells('A13:D13'); ws.getCell('A13').value = `${course.shortname} ${course.fullname.toUpperCase()}`;
      ws.getCell('A13').font = { bold: true, underline: true, size: 10 };
      ws.getCell('A14').value = `FECHA INICIO: ${fInicio}`;
      ws.getCell('C14').value = `FECHA FIN: ${fFin}`;
      const h = Math.floor(minutosSemanaCabecera / 60);
      const m = minutosSemanaCabecera % 60;
      ws.getCell('A15').value = `HORAS LECTIVAS SEMANA ACTUAL: ${h}:${m.toString().padStart(2, '0')}`;
      ws.getCell('C15').value = `DIAS LECTIVOS SEMANA ACTUAL: ${diasHabilesCount} DÍAS`;
      ['A14', 'C14', 'A15', 'C15'].forEach((c) => (ws.getCell(c).font = { size: 8 }));

      const headerRowIdx = 17;
      const subHeaderRowIdx = 18;
      ws.getCell(`A${headerRowIdx}`).value = 'D.N.I.';
      ws.getCell(`B${headerRowIdx}`).value = 'NOMBRE Y APELLIDOS';

      // Cabecera de columnas por día: muestra "FERIADO" en días no lectivos
      diasSemana.forEach((dia, index) => {
        const col = colMap[index];
        if (!col) return;
        const currentD = dateKeyToUtcNoon(dia.fechaStr);
        const noLectivo = feriados.includes(dia.fechaStr) || (inicioG && currentD < inicioG) || (finG && currentD > finG);
        ws.getCell(`${col}${headerRowIdx}`).value = dia.diaNombre.toUpperCase();
        ws.getCell(`${col}${subHeaderRowIdx}`).value = noLectivo ? 'FERIADO' : course.shortname;
      });

      const tableHeaderStyle: Partial<ExcelJS.Style> = {
        font: { bold: true, size: 9 },
        alignment: { horizontal: 'center', vertical: 'middle' },
        border: { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } },
      };
      const headerCols = haySabado ? ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] : ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
      headerCols.forEach((col) => {
        ws.getCell(`${col}${headerRowIdx}`).style = tableHeaderStyle;
        ws.getCell(`${col}${subHeaderRowIdx}`).style = tableHeaderStyle;
        if (col === 'A' || col === 'B') ws.mergeCells(`${col}${headerRowIdx}:${col}${subHeaderRowIdx}`);
      });

      let currentRow = 19;
      for (const user of groupUsers) {
        const row = ws.getRow(currentRow);
        row.getCell(1).value = '';
        row.getCell(2).value = user.fullname.toUpperCase();

        // Una celda por día: gris si no lectivo, verde si cumple objetivo, naranja si no llega
        diasSemana.forEach((dia, index) => {
          const colLetter = colMap[index];
          if (!colLetter) return;
          const cell = ws.getCell(`${colLetter}${currentRow}`);
          cell.alignment = { horizontal: 'center' };
          const currentD = dateKeyToUtcNoon(dia.fechaStr);
          const noLectivo = feriados.includes(dia.fechaStr) || (inicioG && currentD < inicioG) || (finG && currentD > finG);
          if (noLectivo) {
            cell.value = 'X';
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9D9D9' } };
            return;
          }
          const dayRow = user.days.find((x) => x.date.toISOString().slice(0, 10) === dia.fechaStr);
          const minutos = dayRow?.minutes ?? 0;
          if (minutos > 0) {
            const hh = Math.floor(minutos / 60);
            const mm = minutos % 60;
            cell.value = `${hh}:${mm.toString().padStart(2, '0')}H`;
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: minutos >= objDiario ? 'FF92D050' : 'FFFFA500' } };
          } else {
            cell.value = '';
          }
        });

        for (let c = 1; c <= (haySabado ? 8 : 7); c++) {
          row.getCell(c).border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
        }
        currentRow++;
      }
      currentRow += 2;
      ws.getCell(`A${currentRow}`).value = 'SELLO ENTIDAD';
      ws.getCell(`A${currentRow}`).font = { size: 9 };
    }

    const buffer = (await wb.xlsx.writeBuffer()) as unknown as Buffer;
    return { buffer, filename: `Asistencia_${course.shortname}_${startDate}.xlsx` };
  }

  // Genera la vista previa (JSON) del informe diario: entrada/salida/sesiones y cumplimiento por alumno
  async dailyPreview(courseId: string, currentUser: PublicUser, date: string, groupId?: number, userQuery?: string) {
    const defaults = await this.defaults.get();
    const { course, ruleByGroupId, results } = await this.loadCourseAndResults(courseId, currentUser, groupId, userQuery);
    const currentD = dateKeyToUtcNoon(date);

    return results.map((user) => {
      const rule = user.moodleGroupId != null ? ruleByGroupId.get(user.moodleGroupId) : undefined;
      const objetivo = rule?.minMinutesPerDay ?? course.minMinutes ?? defaults.defaultMinMinutes;
      const horario = rule?.scheduleTime || course.scheduleTime || '00:00 - 23:59';
      const feriados = rule?.holidays ?? course.holidays ?? [];
      const inicioG = rule?.startDate ?? course.startDate;
      const finG = rule?.endDate ?? course.endDate;
      const esNoLectivo = feriados.includes(date) || (inicioG && currentD < inicioG) || (finG && currentD > finG);

      const dayRow = user.days.find((d) => d.date.toISOString().slice(0, 10) === date);
      let minutos = 0;
      let entrada = '--:--';
      let salida = '--:--';
      let sesionesStr = '';

      if (dayRow && !esNoLectivo) {
        minutos = dayRow.minutes;
        const events = Array.isArray(dayRow.events) ? (dayRow.events as unknown as number[]) : [];

        // Puerto literal de server.ts:1477-1525: entrada/salida salen del primer y
        // último evento CRUDO dentro del horario del grupo (no de la sesión
        // reconstruida); si ninguno cae dentro del horario (o el horario no es
        // válido), se cae a firstTimestamp/lastTimestamp del día como respaldo.
        const { horaInicio: limitStart, horaFin: limitEnd } = parseHorario(horario);
        if (events.length > 0 && limitStart < limitEnd) {
          const eventsInSchedule = events.filter((ts) => {
            const hour = madridDecimalHour(ts);
            return hour >= limitStart && hour < limitEnd;
          });
          if (eventsInSchedule.length > 0) {
            const sorted = [...eventsInSchedule].sort((a, b) => a - b);
            entrada = formatTimeMadrid(sorted[0]);
            salida = formatTimeMadrid(sorted[sorted.length - 1]);
          }
        } else {
          if (dayRow.firstTimestamp) entrada = formatTimeMadrid(dayRow.firstTimestamp.getTime());
          if (dayRow.lastTimestamp) salida = formatTimeMadrid(dayRow.lastTimestamp.getTime());
        }

        if (events.length > 0) {
          const sesiones = extraerSesiones(events, horario, defaults.idleMinutes);
          if (sesiones.length > 0) {
            sesionesStr = sesiones.map((s) => `${formatTimeMadrid(s.startMs)}-${formatTimeMadrid(s.endMs)}`).join(', ');
          }
        }
      }

      // Día no lectivo anula estado/minutos aunque hubiera eventos registrados
      let estado = 'Ausente';
      let cumple = 'NO';
      if (esNoLectivo) {
        estado = 'No Lectivo';
        cumple = 'N/A';
        minutos = 0;
      } else {
        if (minutos > 0) estado = 'Presente';
        if (minutos >= objetivo) cumple = 'SI';
      }

      return { nombre: user.fullname, grupo: user.groupName, fecha: date, minutos, entrada, salida, sesiones: sesionesStr, estado, cumple, objetivo };
    });
  }

  // Genera el Excel del informe diario con formato condicional por estado de cumplimiento
  async dailyExcel(courseId: string, currentUser: PublicUser, date: string, groupId?: number, userQuery?: string): Promise<{ buffer: Buffer; filename: string }> {
    const rows = await this.dailyPreview(courseId, currentUser, date, groupId, userQuery);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Reporte Diario');
    ws.columns = [
      { header: 'Nombre', key: 'nombre', width: 35 },
      { header: 'Grupo', key: 'grupo', width: 20 },
      { header: 'Fecha', key: 'fecha', width: 14 },
      { header: 'Entrada', key: 'entrada', width: 12 },
      { header: 'Salida', key: 'salida', width: 12 },
      { header: 'Sesiones', key: 'sesiones', width: 35 },
      { header: 'Minutos', key: 'minutos', width: 12 },
      { header: 'Estado', key: 'estado', width: 14 },
      { header: 'Cumple', key: 'cumple', width: 10 },
    ];
    const headerRow = ws.getRow(1);
    headerRow.font = { name: 'Arial', bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
    headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4472C4' } };
    headerRow.alignment = { horizontal: 'center', vertical: 'middle' };
    headerRow.height = 22;

    for (const row of rows) {
      const dataRow = ws.addRow(row);
      // Colorea la celda de estado: verde=cumple, rojo=ausente, naranja=presente pero no cumple objetivo
      const estadoCell = dataRow.getCell('estado');
      if (row.cumple === 'SI') {
        estadoCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF92D050' } };
      } else if (row.estado === 'Ausente') {
        estadoCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFF6B6B' } };
        estadoCell.font = { color: { argb: 'FFFFFFFF' } };
      } else if (row.cumple === 'NO' && row.estado === 'Presente') {
        estadoCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFA500' } };
      }
      dataRow.eachCell({ includeEmpty: true }, (cell) => {
        cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
        cell.alignment = { vertical: 'middle' };
      });
    }
    headerRow.eachCell({ includeEmpty: true }, (cell) => {
      cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
    });

    const buffer = (await wb.xlsx.writeBuffer()) as unknown as Buffer;
    const course = await this.prisma.attendanceCourse.findUniqueOrThrow({ where: { id: courseId } });
    return { buffer, filename: `Asistencia_Diaria_${course.shortname}_${date}.xlsx` };
  }

  // Construye la lista de días lectivos (L-V, y sábado si algún grupo tiene horario de sábado) entre dos fechas
  private buildWeekDays(startDate: string, endDate: string, ruleByGroupId: Map<number, any>) {
    const haySabado = [...ruleByGroupId.values()].some((r) => (r.scheduleTime || '').toLowerCase().includes('sabado') || (r.scheduleTime || '').toLowerCase().includes('sábado'));
    const dias: { fechaStr: string; diaNombre: string }[] = [];
    const cursor = dateKeyToUtcNoon(startDate);
    const end = dateKeyToUtcNoon(endDate);
    while (cursor <= end) {
      const fechaStr = cursor.toISOString().slice(0, 10);
      const dayIdx = madridWeekday(cursor.getTime());
      if ((dayIdx >= 1 && dayIdx <= 5) || (dayIdx === 6 && haySabado)) {
        dias.push({ fechaStr, diaNombre: DAY_NAMES[dayIdx] });
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return dias;
  }
}
