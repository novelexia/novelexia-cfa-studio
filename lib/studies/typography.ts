/** Shared editor/import/print contract. Sizes are stored in typographic points. */
export const FONT_FAMILIES = ['Manrope', 'Chakra Petch', 'Arial', 'Times New Roman', 'Courier New'] as const;
export type ReportFontFamily = typeof FONT_FAMILIES[number];
export const DEFAULT_FONT_SIZE = 12;
export const DEFAULT_TABLE_FONT_SIZE = 10.5;
export const DEFAULT_TABLE_HEADER_FONT_SIZE = 12;
export const HEADING_FONT_SIZES = [0, 24, 18, 15, 13, 12, 11] as const;
export const FONT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36] as const;
export const MIN_FONT_SIZE = 8;
export const MAX_FONT_SIZE = 36;

export function normalizeFontFamily(value: unknown): ReportFontFamily | undefined {
  if (typeof value !== 'string') return;
  const first = value.split(',')[0].trim().replace(/^(['"])(.*)\1$/, '$2');
  return FONT_FAMILIES.find(family => family.toLowerCase() === first.toLowerCase());
}

export function normalizeFontSize(value: unknown): number | undefined {
  let points: number;
  if (typeof value === 'number') points = value;
  else if (typeof value === 'string') {
    const match = /^(\d+(?:\.\d+)?)\s*(pt|px)?$/i.exec(value.trim());
    if (!match) return;
    points = Number(match[1]) * (match[2]?.toLowerCase() === 'px' ? 0.75 : 1);
  } else return;
  if (!Number.isFinite(points) || points < MIN_FONT_SIZE || points > MAX_FONT_SIZE) return;
  return Math.round(points * 2) / 2;
}

export function typographyStyle(attributes: Record<string, unknown>): string {
  const family = normalizeFontFamily(attributes.fontFamily), size = normalizeFontSize(attributes.fontSize);
  return [family ? `font-family:"${family}"` : '', size ? `font-size:${size}pt` : ''].filter(Boolean).join(';');
}
