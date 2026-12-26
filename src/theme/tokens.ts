/**
 * VROAM design tokens.
 *
 * Values are taken from the Figma file nodes (Splash 2:2, Sign in 2:6, Home 2:26,
 * Rides feed 2:30, Profile 2:82 and the shared state screens). The Figma frames use a
 * 390 × 710 reference viewport; these tokens are absolute sizes, not ratios of that
 * viewport, so layouts adapt with flex instead of being scaled.
 */

export const colors = {
  primary: '#3213AE',
  primarySoft: '#F2EEFC',
  primaryBorder: '#DCD1F7',

  textPrimary: '#161429',
  textSecondary: '#655F77',
  textOnPrimary: '#FFFFFF',

  surface: '#FFFFFF',
  surfaceMuted: '#F8F7FB',
  inputFill: '#F5F3F8',
  border: '#E8E3EE',
  /** Unselected checkbox outline (Community selection 2:18). */
  controlBorder: '#8B829C',

  success: '#197848',
  successSoft: '#EDF8F0',
  danger: '#8F3426',
  dangerSoft: '#FCEFEA',
  /** Ride-card route accent for rides that are nearly full (Rides feed, 2:30). */
  attention: '#CF651D',
  /** Destination marker on the ride form (2:38). */
  destination: '#B73839',

  splashGradient: ['#32268F', '#3B3397', '#352C94'] as const,
  splashGradientStops: [0, 0.53, 1] as const,

  overlay: 'rgba(22, 20, 41, 0.45)',

  /** Payment QR: pure black on white, whatever the theme, so every scanner reads it. */
  qrDark: '#000000',
  qrLight: '#FFFFFF',
} as const;

export const spacing = {
  xxs: 3,
  xs: 4,
  sm: 6,
  md: 8,
  lg: 10,
  xl: 12,
  xxl: 15,
  section: 19,
  /** Horizontal screen gutter used by every frame. */
  gutter: 22,
  xxxl: 24,
} as const;

export const radius = {
  /** Inputs, chips, status pills. */
  sm: 8,
  /** Search field and info callouts. */
  md: 10,
  /** Buttons and detail cards. */
  lg: 12,
  /** Bottom sheet top corners. */
  sheet: 22,
  pill: 999,
} as const;

export const fontFamily = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semiBold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
} as const;

export interface TypeStyle {
  fontFamily: (typeof fontFamily)[keyof typeof fontFamily];
  fontSize: number;
  lineHeight: number;
}

const type = (
  family: TypeStyle['fontFamily'],
  fontSize: number,
  lineHeight: number,
): TypeStyle => ({
  fontFamily: family,
  fontSize,
  lineHeight,
});

/** Typography scale; names describe role, numbers mirror Figma size/line-height. */
export const typography = {
  brand: type(fontFamily.semiBold, 53, 67),
  tagline: type(fontFamily.medium, 22, 28),
  title: type(fontFamily.bold, 24, 31),
  celebration: type(fontFamily.bold, 25, 32),
  appBarTitle: type(fontFamily.bold, 17, 21),
  lead: type(fontFamily.regular, 16, 20),
  greeting: type(fontFamily.bold, 22, 28),
  heading: type(fontFamily.bold, 21, 26),
  stat: type(fontFamily.bold, 20, 25),
  name: type(fontFamily.bold, 18, 23),
  section: type(fontFamily.bold, 16, 20),
  body: type(fontFamily.regular, 14, 18),
  input: type(fontFamily.medium, 15, 19),
  label: type(fontFamily.semiBold, 14, 18),
  subtitle: type(fontFamily.medium, 13, 16),
  subtitleStrong: type(fontFamily.semiBold, 13, 16),
  routeTitle: type(fontFamily.bold, 13, 16),
  caption: type(fontFamily.regular, 12, 15),
  captionMedium: type(fontFamily.medium, 12, 15),
  micro: type(fontFamily.medium, 11, 14),
  microStrong: type(fontFamily.semiBold, 11, 14),
  tab: type(fontFamily.medium, 11, 14),
  tabActive: type(fontFamily.bold, 11, 14),
} as const;

export type TypographyVariant = keyof typeof typography;

/** Figma uses flat surfaces; elevation is only used for overlays such as sheets. */
export const elevation = {
  none: {},
  /** In-app banner over the screen (VROAM-25). */
  banner: {
    shadowColor: '#161429',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.14,
    shadowRadius: 12,
    elevation: 8,
  },
  sheet: {
    shadowColor: '#161429',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.12,
    shadowRadius: 16,
    elevation: 12,
  },
} as const;

export const sizes = {
  /** Minimum comfortable touch target (WCAG / platform guidance). */
  minTouchTarget: 44,
  buttonHeight: 50,
  tabIcon: 22,
  listIcon: 19,
  communityAvatar: 48,
  /** Crest size in the Community selection list (2:18). */
  selectionAvatar: 34,
  /** Community crest in the rides feed header (2:30). */
  headerCrest: 35,
  checkbox: 17,
  profileAvatar: 76,
  hostAvatar: 22,
  routeAccentWidth: 4,
  /** Caps text growth inside fixed-height controls while still honouring OS text size. */
  maxControlFontScale: 1.4,
} as const;

export const theme = { colors, spacing, radius, typography, elevation, sizes, fontFamily } as const;
export type Theme = typeof theme;
