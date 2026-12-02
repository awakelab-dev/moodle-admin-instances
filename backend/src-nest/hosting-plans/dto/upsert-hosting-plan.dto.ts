import { IsInt, IsNumber, IsOptional, IsString, Min, MinLength } from 'class-validator';

// Alta/edición de un plan de hosting del catálogo (BASIC/PROFESSIONAL/EXPERT
// u otro nuevo) — ver comentario en HostingPlan (schema.prisma): el precio de
// cualquier año se deriva de basePriceEur/baseYear encadenando HostingIpcRate,
// no se guarda un precio fijo por año.
export class UpsertHostingPlanDto {
  @IsString()
  @MinLength(1)
  key: string;

  @IsString()
  @MinLength(1)
  name: string;

  @IsInt()
  @Min(1)
  diskGb: number;

  @IsNumber()
  @Min(0)
  basePriceEur: number;

  @IsInt()
  @Min(2000)
  baseYear: number;
}
