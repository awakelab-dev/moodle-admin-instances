import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { UpsertHostingPlanDto } from './dto/upsert-hosting-plan.dto';
import { UpsertIpcRateDto } from './dto/upsert-ipc-rate.dto';
import { UpsertExtraGbRateDto } from './dto/upsert-extra-gb-rate.dto';
import { UpsertInfraCostRateDto } from './dto/upsert-infra-cost-rate.dto';

export interface HostingPlanWithPricing {
  key: string;
  name: string;
  diskGb: number;
  baseYear: number;
  basePriceEur: number;
  currentYear: number;
  // Precio del año en curso tal cual se viene arrastrando (base × IPC
  // acumulado año a año desde baseYear) y el mismo precio "sin" el último
  // incremento de IPC aplicado — es decir, el precio del año anterior, que
  // es lo que pidió el cliente: "precio sin IPC sería, por ejemplo en 2026,
  // quitarle un 2,9% al con-IPC de ese año".
  priceWithIpc: number;
  priceWithoutIpc: number;
}

export interface HostingExtraGbRateWithPricing {
  baseYear: number;
  basePriceEur: number;
  currentYear: number;
  priceWithIpc: number;
  priceWithoutIpc: number;
}

// Encadena las tasas de HostingIpcRate desde `baseYear` hasta `targetYear`
// (inclusive) — si falta la tasa de algún año intermedio, se reutiliza la
// última conocida (igual que describe la nota del cliente: "el resto de
// años se irá actualizando conforme salgan los datos"). Standalone (no
// método de instancia) para poder reutilizarla tanto con un HostingPlan
// como con el HostingExtraGbRate, que no comparten tabla.
//
// IMPORTANTE: se redondea a céntimos DESPUÉS DE CADA AÑO, no solo al final
// de la cadena — la tabla de referencia que mandó el cliente (en Excel)
// calcula así (cada año parte del precio YA REDONDEADO del anterior), y
// mantener precisión completa entre pasos desajusta el resultado un
// céntimo a partir del 2º/3º año compuesto (encontrado por QA el
// 2026-12-02: la app daba 662,50 €/681,71 € en 2027/2028 donde el Excel
// da 662,49 €/681,70 €).
function computePriceWithIpc(
  basePriceEur: number,
  baseYear: number,
  targetYear: number,
  ratesByYear: Map<number, number>,
): number {
  if (targetYear <= baseYear) return basePriceEur;
  let price = basePriceEur;
  let lastKnownRate = ratesByYear.get(baseYear) ?? 0;
  for (let year = baseYear + 1; year <= targetYear; year++) {
    const rate = ratesByYear.get(year);
    if (rate !== undefined) lastKnownRate = rate;
    price = Math.round(price * (1 + lastKnownRate / 100) * 100) / 100;
  }
  return price;
}

@Injectable()
export class HostingPlansService {
  constructor(private prisma: PrismaService) {}

  // Calcula, para cada plan del catálogo, el precio del año pedido con y sin
  // el último incremento de IPC aplicado.
  async listPlans(year?: number): Promise<HostingPlanWithPricing[]> {
    const targetYear = year || new Date().getFullYear();
    const [plans, rates] = await Promise.all([
      this.prisma.hostingPlan.findMany({ orderBy: { basePriceEur: 'asc' } }),
      this.prisma.hostingIpcRate.findMany(),
    ]);
    const ratesByYear = new Map(rates.map((r) => [r.year, Number(r.ratePercent)]));

    return plans.map((plan) => {
      const basePriceEur = Number(plan.basePriceEur);
      const priceWithIpc = computePriceWithIpc(basePriceEur, plan.baseYear, targetYear, ratesByYear);
      const priceWithoutIpc = computePriceWithIpc(basePriceEur, plan.baseYear, targetYear - 1, ratesByYear);
      return {
        key: plan.key,
        name: plan.name,
        diskGb: plan.diskGb,
        baseYear: plan.baseYear,
        basePriceEur,
        currentYear: targetYear,
        priceWithIpc: Math.round(priceWithIpc * 100) / 100,
        priceWithoutIpc: Math.round(priceWithoutIpc * 100) / 100,
      };
    });
  }

  // Precio por GB de exceso sobre el límite del plan contratado ("PAGO POR
  // USO EXTRA" en la tabla enviada) — se usa junto con listPlans() para
  // calcular cuánto gasta de verdad una plataforma que supera su plan: base
  // del plan + (GB usados - GB del plan) × este precio, si es positivo.
  async getExtraGbRate(year?: number): Promise<HostingExtraGbRateWithPricing | null> {
    const targetYear = year || new Date().getFullYear();
    const [rate, rates] = await Promise.all([
      this.prisma.hostingExtraGbRate.findFirst(),
      this.prisma.hostingIpcRate.findMany(),
    ]);
    if (!rate) return null;
    const ratesByYear = new Map(rates.map((r) => [r.year, Number(r.ratePercent)]));
    const basePriceEur = Number(rate.basePriceEur);
    const priceWithIpc = computePriceWithIpc(basePriceEur, rate.baseYear, targetYear, ratesByYear);
    const priceWithoutIpc = computePriceWithIpc(basePriceEur, rate.baseYear, targetYear - 1, ratesByYear);
    return {
      baseYear: rate.baseYear,
      basePriceEur,
      currentYear: targetYear,
      priceWithIpc: Math.round(priceWithIpc * 10000) / 10000,
      priceWithoutIpc: Math.round(priceWithoutIpc * 10000) / 10000,
    };
  }

  // Tasas de IPC por año, ordenadas cronológicamente.
  async listIpcRates() {
    const rates = await this.prisma.hostingIpcRate.findMany({ orderBy: { year: 'asc' } });
    return rates.map((r) => ({ year: r.year, ratePercent: Number(r.ratePercent) }));
  }

  // --- Mutaciones (sección "Planes", solo admin) ---------------------------

  // La clave del plan (key) es única; no se permite duplicarla.
  async createPlan(dto: UpsertHostingPlanDto) {
    const existing = await this.prisma.hostingPlan.findUnique({ where: { key: dto.key } });
    if (existing) throw new ConflictException(`Ya existe un plan con la clave "${dto.key}".`);
    return this.prisma.hostingPlan.create({ data: dto });
  }

  async updatePlan(key: string, dto: Partial<UpsertHostingPlanDto>) {
    await this.getPlanOrThrow(key);
    return this.prisma.hostingPlan.update({ where: { key }, data: dto });
  }

  // No se puede borrar un plan mientras haya plataformas asignadas a él.
  async deletePlan(key: string) {
    await this.getPlanOrThrow(key);
    const inUse = await this.prisma.platform.count({ where: { hostingPlanKey: key } });
    if (inUse > 0) {
      throw new ConflictException(
        `No se puede borrar: ${inUse} plataforma(s) tienen asignado este plan.`,
      );
    }
    await this.prisma.hostingPlan.delete({ where: { key } });
    return { message: `Plan "${key}" eliminado.` };
  }

  private async getPlanOrThrow(key: string) {
    const plan = await this.prisma.hostingPlan.findUnique({ where: { key } });
    if (!plan) throw new NotFoundException(`No existe un plan con la clave "${key}".`);
    return plan;
  }

  async upsertIpcRate(year: number, dto: UpsertIpcRateDto) {
    return this.prisma.hostingIpcRate.upsert({
      where: { year },
      create: { year, ratePercent: dto.ratePercent },
      update: { ratePercent: dto.ratePercent },
    });
  }

  // Solo hay una fila de referencia de "pago por uso extra" — se actualiza
  // la existente, o se crea si todavía no hay ninguna (entorno nuevo).
  async upsertExtraGbRate(dto: UpsertExtraGbRateDto) {
    const existing = await this.prisma.hostingExtraGbRate.findFirst();
    if (existing) {
      return this.prisma.hostingExtraGbRate.update({ where: { id: existing.id }, data: dto });
    }
    return this.prisma.hostingExtraGbRate.create({ data: dto });
  }

  // Coste real de infraestructura por GB (almacenamiento y base de datos) —
  // usado solo en Márgenes, no afecta a ningún precio cobrado al cliente.
  async getInfraCostRate() {
    const rate = await this.prisma.infraCostRate.findFirst();
    if (!rate) return null;
    return {
      storageCostPerGbEur: Number(rate.storageCostPerGbEur),
      databaseCostPerGbEur: Number(rate.databaseCostPerGbEur),
      updatedAt: rate.updatedAt,
    };
  }

  // Solo hay una fila de referencia — se actualiza la existente, o se crea
  // si todavía no hay ninguna (entorno nuevo).
  async upsertInfraCostRate(dto: UpsertInfraCostRateDto) {
    const existing = await this.prisma.infraCostRate.findFirst();
    if (existing) {
      return this.prisma.infraCostRate.update({ where: { id: existing.id }, data: dto });
    }
    return this.prisma.infraCostRate.create({ data: dto });
  }
}
