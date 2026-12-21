import { IsBoolean, IsNotEmpty, IsNumber, IsOptional, IsString, Min, MinLength } from 'class-validator';

// Datos requeridos para registrar una nueva plataforma Moodle: nombre, URL
// del sitio y token del Web Service. monthlyCharge/isActive son opcionales
// porque una plataforma puede darse de alta sin configuración financiera.
export class CreatePlatformDto {
  @IsString()
  @MinLength(1)
  name: string;

  @IsString()
  @MinLength(1)
  url: string;

  @IsString()
  @MinLength(1)
  token: string;

  // Token separado, solo para Control Asistencia (matricula, grupos,
  // mensajes, local_wsgetlog). Si no se indica, ese módulo usa `token`.
  // Deliberadamente no se amplían los permisos del token normal: así un
  // fallo en Control Asistencia no gana alcance de escritura sobre el resto
  // de Moodle Insights.
  @IsOptional()
  @IsString()
  attendanceToken?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  monthlyCharge?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  // Proveedor de hosting/administracion (ej. "DGF") — texto libre, para
  // filtrar el listado de plataformas segun va creciendo.
  @IsOptional()
  @IsString()
  provider?: string;

  // CIF/razon social del cliente final y plan de hosting contratado — ver
  // comentarios en el modelo Platform (schema.prisma). hostingPlanKey debe
  // coincidir con la "key" de un HostingPlan existente (BASIC/PROFESSIONAL/
  // EXPERT); no se valida aqui contra la lista para no acoplar el DTO a la
  // base de datos — PlatformsService.create/update deja que la FK de
  // Postgres rechace una key inexistente.
  @IsOptional()
  @IsString()
  cif?: string;

  @IsOptional()
  @IsString()
  clientName?: string;

  // Obligatorio solo al CREAR (ver UpdatePlatformDto, que vuelve opcional
  // todo lo heredado vía PartialType — esto no bloquea editar una plataforma
  // vieja que todavía no tenga plan asignado). Pedido por el instructor: ya
  // no existe la posibilidad de dar de alta una plataforma sin plan.
  @IsNotEmpty()
  @IsString()
  hostingPlanKey: string;

  // GB de base de datos estimados (provisional/de prueba, ver comentario en
  // Platform.estimatedDbGb) — se usa en Márgenes junto con InfraCostRate
  // para calcular el coste real de infraestructura.
  @IsOptional()
  @IsNumber()
  @Min(0)
  estimatedDbGb?: number;

  // Nombre del esquema MySQL de esta plataforma en el reader de Aurora (ver
  // Platform.auroraDatabaseName) — habilita el botón "Sincronizar tamaño real
  // de BD" en Configuración → Plataformas.
  @IsOptional()
  @IsString()
  auroraDatabaseName?: string;
}
