// Utilidades genéricas compartidas por los componentes del frontend.
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

// Helper estándar de shadcn/ui: combina clases condicionales (clsx) y
// resuelve conflictos de utilidades Tailwind (twMerge) para que la última
// clase gane sin dejar clases duplicadas/contradictorias.
export function cn(...inputs) {
  return twMerge(clsx(inputs));
}

const GRUPOASPASIA_SUFFIX = /\s*-\s*grupoaspasia\s*$/i;

// Quita el sufijo "- GrupoAspasia" del nombre de plataforma para mostrarlo
// más limpio en la UI (el dato real en BD conserva el sufijo).
export function formatPlatformDisplayName(name) {
  if (!name) return name;
  return name.replace(GRUPOASPASIA_SUFFIX, '').trim() || name;
}

const TRAILING_ABBREVIATION = /\(([^)]+)\)\s*$/;
const SPANISH_LEGAL_SUFFIX =
  /\s*,?\s*(S\.?\s*L\.?\s*U?\.?|S\.?\s*A\.?\s*U?\.?|SOC(\.|IEDAD)?\s*(LIMITADA|AN[OÓ]NIMA)(\s*UNIPERSONAL)?|S\.?\s*COOP\.?|SOC\.?\s*UNI\.?)\s*$/i;

// Acorta el nombre de cliente (razón social completa) para que quepa en una
// sola línea en tablas estrechas: si el propio nombre trae una abreviatura
// entre paréntesis al final (p. ej. "... (FORMATECSA)"), se usa esa; si no,
// se quita el sufijo legal (S.L., S.A.U., S. Coop., etc.) — el dato completo
// sigue disponible vía el atributo title del elemento que lo muestra.
export function formatClientDisplayName(name) {
  if (!name) return name;
  const trimmed = name.trim();
  const abbreviationMatch = trimmed.match(TRAILING_ABBREVIATION);
  if (abbreviationMatch) return abbreviationMatch[1].trim();
  return trimmed.replace(SPANISH_LEGAL_SUFFIX, '').trim() || trimmed;
}
