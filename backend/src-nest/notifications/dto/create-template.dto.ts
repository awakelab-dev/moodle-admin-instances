import { IsIn, IsString, MinLength } from 'class-validator';

// Plantilla de correo (asunto + HTML) para un trigger, en un idioma concreto.
export class CreateTemplateDto {
  @IsString()
  @MinLength(1)
  name: string;

  @IsIn(['es', 'ca', 'en'])
  language: string;

  @IsString()
  @MinLength(1)
  subject: string;

  @IsString()
  @MinLength(1)
  bodyHtml: string;
}
