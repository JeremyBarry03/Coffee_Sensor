import { StyleSheet, View, useWindowDimensions } from 'react-native';
import Svg, { Line, Rect } from 'react-native-svg';

import { ChartLegend } from './chart-legend';
import { ThemedText } from '~/components/themed-text';
import { BODY_LINE_HEIGHT, Spacing } from '~/constants/theme';
import { formatMeasurement, MEASUREMENTS } from '~/features/brews/presentation';
import { useTheme } from '~/hooks/use-theme';
import type { SampleProfile } from '~/services/coffee-api';

const OPTICAL_CHANNELS = MEASUREMENTS.filter(({ unit }) => unit === 'counts');
const GRID_INTERVALS = 3;
const MIN_PLOT_HEIGHT = 136;
const PLOT_WIDTH = 240;
const BAR_WIDTH = 24;
const BAR_GAP = 5;

interface OpticalComparisonChartProps {
  brews: readonly [SampleProfile, SampleProfile];
}

function axisStep(maximumCount: number): number {
  const targetStep = Math.max(1, maximumCount / GRID_INTERVALS);
  const magnitude = 10 ** Math.floor(Math.log10(targetStep));
  return Math.ceil(targetStep / magnitude) * magnitude;
}

export function OpticalComparisonChart({ brews }: OpticalComparisonChartProps) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const groups = OPTICAL_CHANNELS.map((measurement) => ({
    measurement,
    counts: brews.map(measurement.value),
  }));
  const counts = groups.flatMap((group) => group.counts);

  if (counts.every((count) => count === null)) {
    return (
      <ThemedText type="small" themeColor="textSecondary">
        Optical counts are unavailable for these brews.
      </ThemedText>
    );
  }

  const step = axisStep(Math.max(...counts.map((count) => count ?? 0)));
  const maximum = step * GRID_INTERVALS;
  const ticks = Array.from({ length: GRID_INTERVALS + 1 }, (_, index) => maximum - index * step);
  const labelHeight = Math.ceil(BODY_LINE_HEIGHT * fontScale);
  const plotHeight = Math.max(MIN_PLOT_HEIGHT, ticks.length * labelHeight);
  const plotInset = labelHeight / 2;
  const baseline = plotHeight - plotInset;
  const heightFor = (count: number) => ((baseline - plotInset) * count) / maximum;
  const groupWidth = PLOT_WIDTH / groups.length;
  const pairWidth = 2 * BAR_WIDTH + BAR_GAP;
  const colors = [theme.text, theme.accent];
  const description = brews.map((brew) => {
    const readings = OPTICAL_CHANNELS.map((measurement) =>
      `${measurement.label}, ${formatMeasurement(brew, measurement)}`);
    return `${brew.display_name}. ${readings.join('. ')}.`;
  }).join(' ');

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={`Optical count comparison. ${description}`}>
      <View style={styles.chart}>
        <View style={[styles.axisLabels, { height: plotHeight }]}>
          {ticks.map((tick) => (
            <View key={tick} style={{ height: labelHeight, justifyContent: 'center' }}>
              <ThemedText type="small" themeColor="textSecondary">{tick.toLocaleString()}</ThemedText>
            </View>
          ))}
        </View>
        <View style={styles.plot}>
          <Svg
            width="100%"
            height={plotHeight}
            viewBox={`0 0 ${PLOT_WIDTH} ${plotHeight}`}
            preserveAspectRatio="none">
            {ticks.map((tick) => (
              <Line
                key={tick}
                x1={0}
                x2={PLOT_WIDTH}
                y1={baseline - heightFor(tick)}
                y2={baseline - heightFor(tick)}
                stroke={tick === 0 ? theme.textSecondary : theme.divider}
              />
            ))}
            <Line x1={0.5} x2={0.5} y1={plotInset} y2={baseline} stroke={theme.textSecondary} />
            {groups.map(({ measurement, counts }, groupIndex) =>
              counts.map((count, brewIndex) => {
                if (count === null) return null;
                const key = `${measurement.key}-${brewIndex}`;
                const x = groupWidth * (groupIndex + 0.5) - pairWidth / 2 + brewIndex * (BAR_WIDTH + BAR_GAP);
                const color = colors[brewIndex];
                if (count === 0) {
                  return (
                    <Line key={key} x1={x} x2={x + BAR_WIDTH} y1={baseline} y2={baseline} stroke={color} strokeWidth={2} />
                  );
                }
                const height = heightFor(count);
                return (
                  <Rect key={key} x={x} y={baseline - height} width={BAR_WIDTH} height={height} fill={color} rx={2} />
                );
              }),
            )}
          </Svg>
          <View style={styles.groupLabels}>
            {groups.map(({ measurement }) => (
              <ThemedText key={measurement.key} type="small" style={styles.groupLabel}>
                {measurement.label}
              </ThemedText>
            ))}
          </View>
        </View>
      </View>
      <ChartLegend entries={brews.map(({ display_name }, index) => ({
        label: display_name,
        color: colors[index],
        marker: 'bar',
      }))} />
    </View>
  );
}

const styles = StyleSheet.create({
  chart: { flexDirection: 'row', gap: Spacing.sm },
  axisLabels: { justifyContent: 'space-between', alignItems: 'flex-end' },
  plot: { flex: 1 },
  groupLabels: { flexDirection: 'row' },
  groupLabel: { flex: 1, textAlign: 'center' },
});
