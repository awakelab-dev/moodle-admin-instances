import { IsNumber, Min } from 'class-validator';

// Coste real de infraestructura por GB (ver InfraCostRate en schema.prisma)
// — una sola fila de referencia, esta DTO actualiza esa fila (no crea una
// segunda). Son valores de PRUEBA/PROVISIONALES hasta tener la cifra real.
export class UpsertInfraCostRateDto {
  @IsNumber()
  @Min(0)
  storageCostPerGbEur: number;

  @IsNumber()
  @Min(0)
  databaseCostPerGbEur: number;
}
