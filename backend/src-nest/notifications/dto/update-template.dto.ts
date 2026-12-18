import { IsIn, IsOptional, IsString, MinLength } from 'class-validator';

// Igual que CreateTemplateDto pero con todos los campos opcionales (PATCH parcial).
export class UpdateTemplateDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @IsOptional()
  @IsIn(['es', 'ca', 'en'])
  language?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  subject?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  bodyHtml?: string;
}
