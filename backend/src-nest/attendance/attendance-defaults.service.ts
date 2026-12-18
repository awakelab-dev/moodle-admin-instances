import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

// Fila única de configuración global (mismo patrón que HostingExtraGbRate):
// sustituye los valores que en el original estaban fijos en el código
// (170 min, 80%, "30H", entidad/CIF por defecto, 30 min de inactividad,
// ventana de logs de 180 días, texto de bienvenida).
@Injectable()
export class AttendanceDefaultsService {
  constructor(private prisma: PrismaService) {}

  // Patrón singleton: crea la fila con valores por defecto si todavía no existe.
  async get() {
    const existing = await this.prisma.attendanceDefaults.findFirst();
    if (existing) return existing;
    return this.prisma.attendanceDefaults.create({ data: {} });
  }

  async update(data: Partial<{
    defaultEntityName: string;
    defaultCif: string;
    defaultMinMinutes: number;
    defaultThresholdPercent: number;
    defaultTotalHours: string;
    defaultScheduleTime: string;
    welcomeMessageTemplate: string;
    idleMinutes: number;
    logWindowDays: number;
  }>) {
    // Actualización parcial sobre la única fila existente (o recién creada).
    const existing = await this.get();
    return this.prisma.attendanceDefaults.update({ where: { id: existing.id }, data });
  }
}
