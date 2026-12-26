/**
 * Canonical Planrova mobile design tokens.
 * Centralizes dark obsidian surfaces, champagne gold accents, semantic colors, and fonts.
 */

export const COLORS = {
  bg: '#0F1115',
  surface: '#171B22',
  surfaceElevated: '#1D2430',
  border: 'rgba(255,255,255,0.06)',
  borderSubtle: 'rgba(255,255,255,0.03)',
  gold: '#C2A878',
  goldSoft: 'rgba(194,168,120,0.14)',
  goldBorder: 'rgba(194,168,120,0.30)',
  textPrimary: '#F3F1EC',
  textSecondary: '#8B92A0',
  textMuted: '#5A6070',
  success: '#7C9B7A',
  successSoft: 'rgba(124,155,122,0.14)',
  danger: '#C47070',
  dangerSoft: 'rgba(196,112,112,0.14)',
  warning: '#E8CFA0',
};

export const FONTS = {
  regular: 'PlusJakartaSans_400Regular',
  medium: 'PlusJakartaSans_500Medium',
  semiBold: 'PlusJakartaSans_600SemiBold',
  bold: 'PlusJakartaSans_700Bold',
};

export const SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  bottomTabClearance: 96,
};

export const RADII = {
  sm: 10,
  md: 14,
  lg: 18,
  xl: 24,
  pill: 999,
};

/**
 * Local YYYY-MM-DD key helper (avoids UTC drift in IST / non-UTC timezones).
 */
export function getLocalDateKey(date = new Date()) {
  return date.toLocaleDateString('en-CA');
}
