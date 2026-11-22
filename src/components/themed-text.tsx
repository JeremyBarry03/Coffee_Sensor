import { StyleSheet, Text, type TextProps } from 'react-native';

import { BODY_LINE_HEIGHT, Fonts, type ThemeColor } from '~/constants/theme';
import { useTheme } from '~/hooks/use-theme';

interface ThemedTextProps extends TextProps {
  type?: keyof typeof styles;
  themeColor?: ThemeColor;
}

export function ThemedText({ style, type = 'body', themeColor = 'text', ...props }: ThemedTextProps) {
  const theme = useTheme();
  return <Text style={[styles[type], { color: theme[themeColor] }, style]} {...props} />;
}

const styles = StyleSheet.create({
  title: { fontFamily: Fonts.medium, fontSize: 34, lineHeight: 40 },
  section: { fontFamily: Fonts.medium, fontSize: 21, lineHeight: 28 },
  emphasis: { fontFamily: Fonts.semibold, fontSize: 16, lineHeight: BODY_LINE_HEIGHT },
  body: { fontFamily: Fonts.regular, fontSize: 16, lineHeight: BODY_LINE_HEIGHT },
  small: { fontFamily: Fonts.regular, fontSize: 14, lineHeight: 19 },
  temperature: {
    fontFamily: Fonts.medium,
    fontSize: 62,
    fontVariant: ['tabular-nums'],
    lineHeight: 69,
  },
});
