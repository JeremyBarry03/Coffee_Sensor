export const Colors = {
  light: {
    background: '#F3ECE0',
    surface: '#FAF4E9',
    text: '#221C17',
    textSecondary: '#63564B',
    divider: '#B5A99B',
    accent: '#85543D',
    error: '#922F23',
  },
  dark: {
    background: '#201B17',
    surface: '#2F2822',
    text: '#F4EBDD',
    textSecondary: '#C4B5A7',
    divider: '#685B50',
    accent: '#D6A184',
    error: '#F6A99C',
  },
} as const;

export type ThemeColor = keyof typeof Colors.light;

export const Fonts = {
  regular: 'Figtree-Regular',
  medium: 'Figtree-Medium',
  semibold: 'Figtree-SemiBold',
} as const;

export const Spacing = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
} as const;

export const MAX_CONTENT_WIDTH = 560;
export const MIN_TOUCH_HEIGHT = 48;
export const BODY_LINE_HEIGHT = 23;
