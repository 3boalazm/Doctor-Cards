// Accent themes a doctor can pick for their public pages (profile, booking, directions).
// `fill` is the accent surface (hero, buttons, highlights) and always carries dark ink, so every fill is a light tone.
// `deep` is the same hue dark enough for text and icons on light backgrounds (≥4.5:1 on white and on #f3f4ef).
// In dark mode the fill itself is used for accent text — light tones read well on the dark tiles.
import type { CSSProperties } from 'react';

export const PROFILE_THEMES = [
  { id: 'lime', ar: 'ليموني', en: 'Lime', fill: '#c8f169', deep: '#3f6b00' },
  { id: 'mint', ar: 'نعناعي', en: 'Mint', fill: '#5eead4', deep: '#0f766e' },
  { id: 'sky', ar: 'سماوي', en: 'Sky', fill: '#7dd3fc', deep: '#0369a1' },
  { id: 'indigo', ar: 'نيلي', en: 'Indigo', fill: '#a5b4fc', deep: '#4338ca' },
  { id: 'violet', ar: 'بنفسجي', en: 'Violet', fill: '#c4b5fd', deep: '#6d28d9' },
  { id: 'pink', ar: 'وردي', en: 'Pink', fill: '#f9a8d4', deep: '#be185d' },
  { id: 'coral', ar: 'مرجاني', en: 'Coral', fill: '#fca5a5', deep: '#b42318' },
  { id: 'orange', ar: 'برتقالي', en: 'Orange', fill: '#fdba74', deep: '#9a3412' },
  { id: 'amber', ar: 'عسلي', en: 'Amber', fill: '#fcd34d', deep: '#854d0e' },
  { id: 'slate', ar: 'رمادي', en: 'Slate', fill: '#cbd5e1', deep: '#334155' },
] as const;

export type ThemeId = (typeof PROFILE_THEMES)[number]['id'];
export const DEFAULT_THEME: ThemeId = 'lime';
export const isThemeId = (value: unknown): value is ThemeId => PROFILE_THEMES.some((theme) => theme.id === value);
export const getTheme = (id: unknown) => PROFILE_THEMES.find((theme) => theme.id === id) ?? PROFILE_THEMES[0];

const rgba = (hex: string, alpha: number) => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${alpha})`;

/** CSS custom properties for a page root (`.doctor-profile-page.bento`); bento.css reads them. */
export function themeVars(id: unknown): CSSProperties {
  const theme = getTheme(id);
  return { '--b-lime': theme.fill, '--b-lime-soft': rgba(theme.fill, 0.16), '--b-lime-deep': theme.deep } as CSSProperties;
}
