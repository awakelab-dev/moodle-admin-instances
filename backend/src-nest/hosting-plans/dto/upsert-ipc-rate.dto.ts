import { IsNumber, Min } from 'class-validator';

// Tasa de IPC interanual de un año concreto (editable sin tocar código
// conforme vaya saliendo el dato real — ver HostingIpcRate en schema.prisma).
export class UpsertIpcRateDto {
  @IsNumber()
  @Min(0)
  ratePercent: number;
}
