import { IsInt, IsNumber, Min } from 'class-validator';

// Precio por GB de exceso sobre el plan contratado — una sola fila de
// referencia (ver HostingExtraGbRate en schema.prisma), esta DTO actualiza
// esa fila (no crea una segunda).
export class UpsertExtraGbRateDto {
  @IsNumber()
  @Min(0)
  basePriceEur: number;

  @IsInt()
  @Min(2000)
  baseYear: number;
}
