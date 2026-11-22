import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, G, Line, Polyline } from 'react-native-svg';

import { ThemedText } from '~/components/themed-text';
import { Spacing } from '~/constants/theme';
import { formatTemperatureValue } from '~/features/brews/presentation';
import { useTheme } from '~/hooks/use-theme';
import type { TemperaturePoint } from '~/services/coffee-api';

const PLOT_HEIGHT = 104;
const AXIS_INSET = 4;
const LINE_WIDTH = 1.8;
const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60 * MS_PER_SECOND;

interface TrendSeries {
  label: string;
  points: readonly TemperaturePoint[];
}

interface ChartPoint {
  elapsedMs: number;
  temperatureC: number;
}

export function hasTemperatureTrend(points: readonly TemperaturePoint[] | undefined): boolean {
  return (points?.filter(({ temperature_c }) => temperature_c !== null).length ?? 0) >= 2;
}

function splitAtMissingReadings(points: readonly TemperaturePoint[]): ChartPoint[][] {
  const segments: ChartPoint[][] = [];
  let segment: ChartPoint[] = [];
  for (const point of points) {
    if (point.temperature_c === null) {
      if (segment.length) segments.push(segment);
      segment = [];
    } else {
      segment.push({ elapsedMs: point.elapsed_ms, temperatureC: point.temperature_c });
    }
  }
  if (segment.length) segments.push(segment);
  return segments;
}

function formatElapsed(elapsedMs: number): string {
  const divisor = elapsedMs >= MS_PER_MINUTE ? MS_PER_MINUTE : MS_PER_SECOND;
  const number = (elapsedMs / divisor).toLocaleString(undefined, { maximumFractionDigits: 1 });
  return `${number} ${divisor === MS_PER_MINUTE ? 'min' : 's'}`;
}

export function TemperatureTrend({ series }: { series: readonly TrendSeries[] }) {
  const [width, setWidth] = useState(0);
  const theme = useTheme();
  const traces = series.map(({ points }) => splitAtMissingReadings(points));
  const temperatures = traces.flat(2).map(({ temperatureC }) => temperatureC);
  if (temperatures.length < 2) return null;
  const low = Math.min(...temperatures);
  const high = Math.max(...temperatures);
  const minimumC = Math.floor(low - 0.5);
  const maximumC = Math.ceil(high + 0.5);
  const durationMs = Math.max(...series.map(({ points }) => points.at(-1)?.elapsed_ms ?? 0));
  const axisBottom = PLOT_HEIGHT - AXIS_INSET;
  const x = (elapsedMs: number) =>
    AXIS_INSET + ((width - 2 * AXIS_INSET) * elapsedMs) / Math.max(1, durationMs);
  const y = (temperatureC: number) =>
    axisBottom - ((PLOT_HEIGHT - 2 * AXIS_INSET) * (temperatureC - minimumC)) / (maximumC - minimumC);
  const swatches = series.length > 1 ? [theme.text, theme.accent] : [theme.accent];

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={`Temperature trend for ${series.map(({ label }) => label).join(' and ')}. `
        + `${formatTemperatureValue(low)} to ${formatTemperatureValue(high)} degrees Celsius over ${formatElapsed(durationMs)}.`}>
      <View style={styles.chart}>
        <View style={styles.yLabels}>
          <ThemedText type="small">{formatTemperatureValue(maximumC)} °C</ThemedText>
          <ThemedText type="small">{formatTemperatureValue(minimumC)} °C</ThemedText>
        </View>
        <View style={styles.plot} onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}>
          {width > 2 * AXIS_INSET ? (
            <Svg width={width} height={PLOT_HEIGHT}>
              <Line x1={AXIS_INSET} y1={AXIS_INSET} x2={AXIS_INSET} y2={axisBottom} stroke={theme.textSecondary} />
              <Line x1={AXIS_INSET} y1={axisBottom} x2={width - AXIS_INSET} y2={axisBottom} stroke={theme.textSecondary} />
              {traces.map((segments, traceIndex) => {
                const color = swatches[traceIndex] ?? theme.accent;
                const last = segments.at(-1)?.at(-1);
                return segments.map((segment, index) => {
                  const end = segment[segment.length - 1];
                  return (
                    <G key={`${traceIndex}-${index}`}>
                      {segment.length > 1 ? (
                        <Polyline
                          points={segment.map((point) => `${x(point.elapsedMs)},${y(point.temperatureC)}`).join(' ')}
                          fill="none"
                          stroke={color}
                          strokeWidth={LINE_WIDTH}
                          strokeDasharray={traceIndex > 0 ? '5 3' : undefined}
                          strokeLinejoin="round"
                          strokeLinecap="round"
                        />
                      ) : null}
                      {segment.length === 1 || end === last
                        ? <Circle cx={x(end.elapsedMs)} cy={y(end.temperatureC)} r={3.3} fill={color} />
                        : null}
                    </G>
                  );
                });
              })}
            </Svg>
          ) : <View style={styles.plotPlaceholder} />}
          <View style={styles.xLabels}>
            <ThemedText type="small">0 s</ThemedText>
            <ThemedText type="small">{formatElapsed(durationMs)}</ThemedText>
          </View>
        </View>
      </View>
      {series.length > 1 ? (
        <View style={styles.legend}>
          {series.map(({ label }, index) => (
            <View key={index} style={styles.legendItem}>
              <View style={[styles.swatch, {
                borderColor: swatches[index],
                borderStyle: index === 0 ? 'solid' : 'dashed',
              }]} />
              <ThemedText type="small" style={styles.legendLabel}>{label}</ThemedText>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  chart: { flexDirection: 'row', gap: Spacing.sm },
  yLabels: { height: PLOT_HEIGHT, justifyContent: 'space-between', alignItems: 'flex-end' },
  plot: { flex: 1 },
  plotPlaceholder: { height: PLOT_HEIGHT },
  xLabels: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: AXIS_INSET },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.md, marginTop: Spacing.md },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, maxWidth: '100%' },
  swatch: { width: 24, borderTopWidth: LINE_WIDTH },
  legendLabel: { flexShrink: 1 },
});
