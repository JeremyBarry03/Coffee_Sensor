import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '~/components/themed-text';
import { MIN_TOUCH_HEIGHT, Spacing } from '~/constants/theme';

export function SensorDetails({ children }: { children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Sensor details"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((current) => !current)}
        style={({ pressed }) => [styles.toggle, pressed && styles.pressed]}>
        <ThemedText type="emphasis" themeColor="accent">Sensor details</ThemedText>
        <ThemedText importantForAccessibility="no" themeColor="accent">
          {expanded ? '−' : '+'}
        </ThemedText>
      </Pressable>
      {expanded ? <View style={styles.details}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  toggle: {
    minHeight: MIN_TOUCH_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
    paddingVertical: Spacing.sm,
  },
  pressed: { opacity: 0.72 },
  details: { gap: Spacing.md, paddingTop: Spacing.xs },
});
