import { StyleSheet, View } from 'react-native';

import { ThemedText } from '~/components/themed-text';
import { MIN_TOUCH_HEIGHT, Spacing } from '~/constants/theme';
import { sampleListCaption } from '~/features/brews/presentation';
import { useTheme } from '~/hooks/use-theme';
import type { SampleSummary } from '~/services/coffee-api';

interface BrewListRowProps {
  sample: SampleSummary;
  indicator?: string;
}

export function BrewListRow({ sample, indicator }: BrewListRowProps) {
  const theme = useTheme();
  const caption = sampleListCaption(sample);

  return (
    <View style={[styles.row, { borderColor: theme.divider }]}>
      <View style={styles.name}>
        <ThemedText type="section">{sample.display_name}</ThemedText>
        {caption ? <ThemedText type="small" themeColor="textSecondary">{caption}</ThemedText> : null}
      </View>
      {indicator ? <ThemedText type="section" importantForAccessibility="no">{indicator}</ThemedText> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: MIN_TOUCH_HEIGHT,
    paddingVertical: Spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  name: { flex: 1, gap: Spacing.xs },
});
