import { StyleSheet, View } from 'react-native';

import { ThemedText } from '~/components/themed-text';
import { Spacing } from '~/constants/theme';
import { useTheme } from '~/hooks/use-theme';
import type { SampleProfile } from '~/services/coffee-api';

interface OpticalChartProps {
  optical: SampleProfile['optical'];
}

export default function OpticalChart({ optical }: OpticalChartProps) {
  const theme = useTheme();
  const channels = [
    { label: 'Broadband', count: optical.broadband_counts, color: theme.accent },
    { label: 'Infrared', count: optical.infrared_counts, color: theme.textSecondary },
  ];
  const maximum = Math.max(1, ...channels.map(({ count }) => count ?? 0));

  return (
    <View style={styles.chart}>
      <ThemedText type="section" accessibilityRole="header">Optical profile</ThemedText>
      {channels.map(({ label, count, color }) => (
        <View key={label} style={styles.channel}>
          <View style={styles.row}>
            <ThemedText>{label}</ThemedText>
            <ThemedText>{count === null ? 'Unavailable' : `${count.toLocaleString()} counts`}</ThemedText>
          </View>
          <View style={[styles.track, { backgroundColor: theme.divider }]}>
            <View style={[styles.track, { width: `${((count ?? 0) * 100) / maximum}%`, backgroundColor: color }]} />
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
