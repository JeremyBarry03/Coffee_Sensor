import { useState } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';

import { BrewChartSelection, BrewMetricTabs } from '~/components/brew/chart-controls';
import { ChartDot, ChartLegend } from '~/components/brew/chart-legend';
import { ThemedText } from '~/components/themed-text';
import { Spacing } from '~/constants/theme';
import {
  BREW_MEASUREMENTS, type BrewMetric, formatAxisTick, formatMeasurement, metricAxisRange, sampleKey, TEMPERATURE_MEASUREMENT,
} from '~/features/brews/presentation';
import { useTheme } from '~/hooks/use-theme';
import type { SampleProfile } from '~/services/coffee-api';

const MIN_PLOT_HEIGHT = 164;
const POINT_TARGET = 32;
const PLOT_INSET = POINT_TARGET / 2;
const RATING_TICKS = [10, 7, 4, 1];

interface RatingPoint {
  profile: SampleProfile;
  key: string;
  rating: number;
  value: number;
}

function ratingPosition(rating: number): `${number}%` {
  return `${(10 - rating) / 9 * 100}%`;
}

export function RatingComparisonChart({ first, second }: {
  first: SampleProfile;
  second: SampleProfile;
}) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const [metric, setMetric] = useState<BrewMetric>(TEMPERATURE_MEASUREMENT);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [plotWidth, setPlotWidth] = useState(0);
  const plotHeight = Math.max(MIN_PLOT_HEIGHT, 88 * fontScale);
  const firstKey = sampleKey(first);
  const points: RatingPoint[] = [first, second].flatMap((profile) => {
    const { rating } = profile;
    if (profile.is_simulated || rating == null) return [];
    const value = metric.value(profile);
    return value === null ? [] : [{ profile, key: sampleKey(profile), rating, value }];
  });
  const selected = points.find((point) => point.key === selectedKey) ?? points[0];
  const [minimum, maximum] = metricAxisRange(metric, points.map((point) => point.value));

  const groups = new Map<string, RatingPoint[]>();
  for (const point of points) {
    const key = JSON.stringify([point.value, point.rating]);
    const group = groups.get(key);
    if (group) group.push(point);
    else groups.set(key, [point]);
  }
  const legend = points.map(({ profile, key }) => ({
    label: profile.display_name, color: theme.accent, marker: key === firstKey ? 'dot' as const : 'ring' as const,
  }));

  return (
    <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.divider }]}>
      <ThemedText type="section" accessibilityRole="header">Rating vs. sensor reading</ThemedText>
      <BrewMetricTabs options={BREW_MEASUREMENTS} selected={metric.key} onSelect={setMetric} />
      {selected ? (
        <>
          <ThemedText type="small" themeColor="textSecondary">Rating</ThemedText>
          <View style={[styles.plotRow, { height: plotHeight + POINT_TARGET }]}>
            <View style={[styles.ratingLabels, { width: 24 * fontScale }]} accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants">
              {RATING_TICKS.map((rating) => (
                <ThemedText key={rating} type="small" themeColor="textSecondary"
                  style={[styles.ratingLabel, { top: ratingPosition(rating), marginTop: -9 * fontScale }]}>
                  {rating}
                </ThemedText>
              ))}
            </View>
            <View style={styles.plot} onLayout={({ nativeEvent }) => setPlotWidth(nativeEvent.layout.width)}>
              {RATING_TICKS.map((rating) => (
                <View key={rating} style={[styles.gridLine, {
                  top: PLOT_INSET + (10 - rating) / 9 * plotHeight, backgroundColor: theme.divider,
                }]} />
              ))}
              {plotWidth > POINT_TARGET && [...groups.entries()].map(([key, group]) => {
                const index = group.findIndex((point) => point.key === selected.key);
                const point = group[Math.max(0, index)];
                const marker = group.length > 1 ? 'overlap' : point.key === firstKey ? 'dot' : 'ring';
                const active = index !== -1;
                const label = `${point.profile.display_name}, ${point.rating} out of 10, ${formatMeasurement(point.profile, metric)}`;
                return (
                  <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: active }}
                    accessibilityLabel={group.length > 1 ? `${label}. ${group.length} brews share this point.` : label}
                    accessibilityHint={group.length > 1 ? 'Select again to cycle through these brews' : undefined}
                    hitSlop={8}
                    onPress={() => setSelectedKey(group[(index + 1) % group.length].key)}
                    style={[styles.pointTarget, {
                      top: PLOT_INSET + (10 - point.rating) / 9 * plotHeight,
                      left: PLOT_INSET + (point.value - minimum) / (maximum - minimum) * (plotWidth - POINT_TARGET),
                      zIndex: active ? 1 : 0,
                    }]}>
                    <ChartDot marker={marker} color={theme.accent} />
                  </Pressable>
                );
              })}
            </View>
          </View>
          <View style={[styles.xLabels, { marginLeft: PLOT_INSET + 24 * fontScale }]}>
            <ThemedText type="small" themeColor="textSecondary">{formatAxisTick(metric, minimum)}</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">{formatAxisTick(metric, maximum)}</ThemedText>
          </View>
          <ThemedText type="small" themeColor="textSecondary" style={styles.axisTitle}>{metric.label}</ThemedText>
          <ChartLegend entries={legend} />
          <BrewChartSelection profile={selected.profile} caption={`${selected.rating}/10 · ${formatMeasurement(selected.profile, metric)}`} />
        </>
      ) : (
        <ThemedText type="small" themeColor="textSecondary">No rated brews have a reading for this metric.</ThemedText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.sm, padding: Spacing.md, borderWidth: StyleSheet.hairlineWidth, borderRadius: 16 },
  plotRow: { flexDirection: 'row' },
  ratingLabels: { marginVertical: PLOT_INSET },
  ratingLabel: { position: 'absolute', left: 0 },
  plot: { flex: 1 },
  gridLine: { position: 'absolute', left: PLOT_INSET, right: PLOT_INSET, height: StyleSheet.hairlineWidth },
  pointTarget: {
    position: 'absolute', width: POINT_TARGET, height: POINT_TARGET,
    marginLeft: -PLOT_INSET, marginTop: -PLOT_INSET,
    alignItems: 'center', justifyContent: 'center',
  },
  xLabels: { flexDirection: 'row', justifyContent: 'space-between', marginRight: PLOT_INSET },
  axisTitle: { textAlign: 'center' },
});
