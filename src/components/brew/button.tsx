import { Pressable, StyleSheet } from 'react-native';

import { ThemedText } from '~/components/themed-text';
import { MIN_TOUCH_HEIGHT, Spacing } from '~/constants/theme';
import { useTheme } from '~/hooks/use-theme';

interface BrewButtonProps {
  title: string;
  onPress: () => void;
  tone?: 'primary' | 'quiet';
  disabled?: boolean;
  busy?: boolean;
}

export function BrewButton({ title, onPress, tone = 'primary', disabled, busy }: BrewButtonProps) {
  const theme = useTheme();
  const primary = tone === 'primary';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled, busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        primary && { backgroundColor: theme.text },
        (disabled || busy) && styles.disabled,
        pressed && styles.pressed,
      ]}>
      <ThemedText
        type={primary ? 'emphasis' : 'small'}
        themeColor={primary ? 'background' : 'accent'}
        style={styles.label}>
        {title}
      </ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: MIN_TOUCH_HEIGHT,
    borderRadius: 12,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    justifyContent: 'center',
    alignItems: 'center',
  },
  label: { textAlign: 'center' },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.72 },
});
