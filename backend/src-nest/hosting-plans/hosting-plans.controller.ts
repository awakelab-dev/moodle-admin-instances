import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { HostingPlansService } from './hosting-plans.service';
import { UpsertHostingPlanDto } from './dto/upsert-hosting-plan.dto';
import { UpsertIpcRateDto } from './dto/upsert-ipc-rate.dto';
import { UpsertExtraGbRateDto } from './dto/upsert-extra-gb-rate.dto';
import { UpsertInfraCostRateDto } from './dto/upsert-infra-cost-rate.dto';
import { Roles } from '../common/decorators/roles.decorator';

// Catálogo de planes de hosting (BASIC/PROFESSIONAL/EXPERT) con el precio ya
// calculado del año en curso (con y sin IPC) — las rutas GET están abiertas a
// cualquier usuario autenticado (igual que GET /platforms): tanto
// Configuración → Plataformas como la tabla de Administración y
// config_viewer lo necesitan en lectura. Las mutaciones (sección "Planes")
// son solo de superadmin.
@Controller('hosting-plans')
export class HostingPlansController {
  constructor(private hostingPlans: HostingPlansService) {}

  // Lista los planes con el precio ya calculado para el año indicado (o el actual).
  @Get()
  list(@Query('year') year?: string) {
    return this.hostingPlans.listPlans(year ? Number(year) : undefined);
  }

  @Get('ipc-rates')
  listIpcRates() {
    return this.hostingPlans.listIpcRates();
  }

  // Precio del GB extra (fuera de plan) ya calculado para el año indicado.
  @Get('extra-gb-rate')
  extraGbRate(@Query('year') year?: string) {
    return this.hostingPlans.getExtraGbRate(year ? Number(year) : undefined);
  }

  // Coste real de infraestructura por GB (almacenamiento/base de datos),
  // usado solo en Márgenes — sin año ni IPC, son valores de prueba.
  @Get('infra-cost-rate')
  infraCostRate() {
    return this.hostingPlans.getInfraCostRate();
  }

  @Post()
  @Roles('admin')
  createPlan(@Body() dto: UpsertHostingPlanDto) {
    return this.hostingPlans.createPlan(dto);
  }

  // Actualización parcial: solo se tocan los campos presentes en el DTO.
  @Patch(':key')
  @Roles('admin')
  updatePlan(@Param('key') key: string, @Body() dto: Partial<UpsertHostingPlanDto>) {
    return this.hostingPlans.updatePlan(key, dto);
  }

  @Delete(':key')
  @Roles('admin')
  deletePlan(@Param('key') key: string) {
    return this.hostingPlans.deletePlan(key);
  }

  // Upsert por año: crea la tasa si no existe, o la reemplaza si ya existía.
  @Put('ipc-rates/:year')
  @Roles('admin')
  upsertIpcRate(@Param('year') year: string, @Body() dto: UpsertIpcRateDto) {
    return this.hostingPlans.upsertIpcRate(Number(year), dto);
  }

  // Solo hay una fila de referencia de "pago por uso extra" en toda la app.
  @Put('extra-gb-rate')
  @Roles('admin')
  upsertExtraGbRate(@Body() dto: UpsertExtraGbRateDto) {
    return this.hostingPlans.upsertExtraGbRate(dto);
  }

  // Solo hay una fila de referencia de coste de infra en toda la app.
  @Put('infra-cost-rate')
  @Roles('admin')
  upsertInfraCostRate(@Body() dto: UpsertInfraCostRateDto) {
    return this.hostingPlans.upsertInfraCostRate(dto);
  }
}
