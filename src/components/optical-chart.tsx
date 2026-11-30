import { StyleSheet, View } from 'react-native';

import { ThemedText } from '~/components/themed-text';
import { Spacing } from '~/constants/theme';
import { formatMeasurement, OPTICAL_CHANNELS } from '~/features/brews/presentation';
import { useTheme } from '~/hooks/use-theme';
import type { BrewMeasurements } from '~/services/coffee-api';

interface OpticalChartProps {
  brew: BrewMeasurements;
}

export default function OpticalChart({ brew }: OpticalChartProps) {
  const theme = useTheme();
  const { optical } = brew;
  const channelColors = { broadband: theme.accent, infrared: theme.textSecondary };
  const channels = OPTICAL_CHANNELS.map((measurement) => ({
    measurement,
    count: measurement.value(brew),
  }));
  const maximum = Math.max(1, ...channels.map(({ count }) => count ?? 0));

  return (
    <View style={styles.chart}>
      <ThemedText type="section" accessibilityRole="header">Optical profile</ThemedText>
      {channels.map(({ measurement, count }) => (
        <View key={measurement.key} style={styles.channel}>
          <View style={styles.row}>
            <ThemedText>{measurement.label}</ThemedText>
            <ThemedText>{formatMeasurement(brew, measurement)}</ThemedText>
          </View>
          <View style={[styles.track, { backgroundColor: theme.divider }]}>
            <View style={[styles.track, {
              width: `${((count ?? 0) * 100) / maximum}%`,
              backgroundColor: channelColors[measurement.key],
            }]} />
          </View>
        </View>
      ))}
      <ThemedText type="small" themeColor="textSecondary">
        Gain {optical.gain}× · Integration {optical.integration_ms} ms
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  chart: { gap: Spacing.md },
  channel: { gap: Spacing.xs },
  row: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: Spacing.sm },
  track: { height: Spacing.sm, borderRadius: Spacing.xs },
});
