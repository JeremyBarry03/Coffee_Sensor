import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { BarChart, type barDataItem } from 'react-native-gifted-charts';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import type { SampleProfile } from '@/services/coffee-api';

const BAR_THICKNESS = 12;
const ROW_HEIGHT = 34;
const CHANNELS = [
  { field: 'broadband_counts', label: 'Broadband', color: '#B17A45' },
  { field: 'infrared_counts', label: 'Infrared', color: '#A96F62' },
] as const;
const PLOT_HEIGHT = ROW_HEIGHT * CHANNELS.length;

export interface OpticalChartProps {
  optical: SampleProfile['optical'];
}

export default function OpticalChart({ optical }: OpticalChartProps) {
  const [plotWidth, setPlotWidth] = useState(0);
  const channels = CHANNELS.map((channel) => ({ ...channel, count: optical[channel.field] }));
  const chartData = channels.map(({ count, color }) => ({
    // A missing channel reserves its row without drawing a bar. The label
    // column carries the actual value, including the distinction from zero.
    value: count ?? 0,
    frontColor: color,
  }) satisfies barDataItem);
  const maxCount = Math.max(1, ...chartData.map(({ value }) => value));

  return (
    <ThemedView
      type="backgroundElement"
      style={styles.card}
      accessible
      accessibilityLabel={[
        'Optical profile, sensor counts',
        ...channels.map(({ label, count }) => `${label}: ${count?.toLocaleString() ?? 'Unavailable'}`),
        `Gain ${optical.gain} times, integration ${optical.integration_ms} milliseconds`,
      ].join('. ')}>
      <View style={styles.row}>
        <ThemedText type="smallBold">Optical profile</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">Sensor counts</ThemedText>
      </View>
      <View style={styles.plotRow}>
        <View>
          {channels.map(({ field, label }) => (
            <View key={field} style={styles.channelRow}>
              <ThemedText type="small">{label}</ThemedText>
            </View>
          ))}
        </View>
        <View
          style={styles.plot}
          onLayout={({ nativeEvent }) => setPlotWidth(Math.floor(nativeEvent.layout.width))}>
          {plotWidth > 0 ? (
            <BarChart
              data={chartData}
              horizontal
              width={plotWidth}
              height={PLOT_HEIGHT}
              maxValue={maxCount}
              barWidth={BAR_THICKNESS}
              barBorderRadius={BAR_THICKNESS / 2}
              initialSpacing={(ROW_HEIGHT - BAR_THICKNESS) / 2}
              spacing={ROW_HEIGHT - BAR_THICKNESS}
              endSpacing={0}
              yAxisAtTop
              yAxisExtraHeight={0}
              yAxisLabelWidth={0}
              xAxisThickness={0}
              yAxisThickness={0}
              hideAxesAndRules
              // Align the rotated plot with the reserved space between the label columns.
              shiftX={-64}
              shiftY={-27}
              disablePress
              disableScroll
            />
          ) : null}
        </View>
        <View>
          {channels.map(({ field, count }) => (
            <View key={field} style={[styles.channelRow, styles.values]}>
              <ThemedText type={count === null ? 'small' : 'smallBold'}>
                {count?.toLocaleString() ?? 'Unavailable'}
              </ThemedText>
            </View>
          ))}
        </View>
      </View>
      <ThemedText type="small" themeColor="textSecondary">
        {`Gain ${optical.gain}× · Integration ${optical.integration_ms} ms`}
      </ThemedText>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  card: { padding: Spacing.three, borderRadius: Spacing.three, gap: Spacing.two },
  row: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: Spacing.two },
  plotRow: { flexDirection: 'row', gap: Spacing.two },
  channelRow: { height: ROW_HEIGHT, justifyContent: 'center' },
  values: { alignItems: 'flex-end' },
  plot: { flex: 1, overflow: 'hidden', height: PLOT_HEIGHT },
});
