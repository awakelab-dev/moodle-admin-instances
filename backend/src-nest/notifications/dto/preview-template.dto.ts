import { IsOptional, IsString, MinLength } from 'class-validator';

// Renderiza una plantilla sin guardarla, con datos de ejemplo y un diseño opcional.
export class PreviewTemplateDto {
  @IsString()
  @MinLength(1)
  subject: string;

  @IsString()
  bodyHtml: string;

  @IsOptional()
  @IsString()
  designKey?: string;
}
