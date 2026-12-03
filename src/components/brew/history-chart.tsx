import { Link } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';

import { BrewLoadStatus } from '~/components/brew/load-status';
import { ThemedText } from '~/components/themed-text';
import { MIN_TOUCH_HEIGHT, Spacing } from '~/constants/theme';
import {
  brewDetailHref, formatBrewDate, formatTemperatureValue, OPTICAL_MEASUREMENTS, sampleKey, TEMPERATURE_MEASUREMENT,
} from '~/features/brews/presentation';
import { useBrewRequest } from '~/hooks/use-brew-request';
import { useTheme } from '~/hooks/use-theme';
import { getSampleProfile, type SampleSummary } from '~/services/coffee-api';

const MAX_CHART_BREWS = 10;
const MIN_PLOT_HEIGHT = 112;
const AXIS_LABEL_LINE_HEIGHT = 19;
const DOT_SIZE = 12;
const AXIS_PERCENT = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });

const HISTORY_MEASUREMENTS = [
  ...OPTICAL_MEASUREMENTS,
  {
    ...TEMPERATURE_MEASUREMENT,
    chartLabel: TEMPERATURE_MEASUREMENT.label,
    description: 'Temperature at the saved reading for each brew.',
    format: (value: number) => `${formatTemperatureValue(value)} ${TEMPERATURE_MEASUREMENT.unit}`,
  },
] as const;

type HistoryMeasurement = (typeof HISTORY_MEASUREMENTS)[number];

export function BrewHistoryChart({ samples }: { samples: readonly SampleSummary[] }) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const [selectedMetric, setSelectedMetric] = useState<HistoryMeasurement | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const load = useMemo(() => {
    const recent = samples.filter((sample) => !sample.is_simulated).slice(0, MAX_CHART_BREWS).reverse();
    if (recent.length === 0) return null;

    return (signal: AbortSignal) => Promise.all(recent.map(async (sample) => {
      const profile = await getSampleProfile({
        device_id: sample.device_id,
        sample_id: sample.sample_id,
        reading_id: sample.latest_reading_id,
      }, signal);

      return {
        profile,
        key: sampleKey(sample),
        date: formatBrewDate(profile.recorded_at_utc ?? profile.processed_at_utc),
      };
    }));
  }, [samples]);

  const { data, loading, error, refresh } = useBrewRequest(load);
  const metric = selectedMetric ?? HISTORY_MEASUREMENTS.find((option) =>
    data?.some(({ profile }) => option.value(profile) !== null),
  ) ?? HISTORY_MEASUREMENTS[0];
  const points = (data ?? []).flatMap((brew) => {
    const value = metric.value(brew.profile);
    return value === null ? [] : [{ ...brew, value }];
  });
  const selected = points.find((point) => point.key === selectedKey) ?? points[0];
  const values = selected ? points.map((point) => point.value) : [0];
  const [minimum, maximum] = metric.key === 'temperature'
    ? [Math.floor(Math.min(...values) - 0.5), Math.ceil(Math.max(...values) + 0.5)]
    : [0, Math.max(metric.chartMaximum, ...values)];
  const ticks = [maximum, (minimum + maximum) / 2, minimum];
  const axisLabelHeight = Math.ceil(AXIS_LABEL_LINE_HEIGHT * fontScale);
  const plotHeight = Math.max(MIN_PLOT_HEIGHT, ticks.length * axisLabelHeight);
  const plotInset = axisLabelHeight / 2;

  function plotY(value: number) {
    return plotInset + ((maximum - value) / (maximum - minimum)) * (plotHeight - 2 * plotInset);
  }

  return (
    <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.divider }]}>
      <ThemedText type="section" accessibilityRole="header">Recent brews</ThemedText>
      <BrewLoadStatus loading={loading && data === null} error={error} onRetry={refresh} />
      {!load ? (
        <ThemedText type="small" themeColor="textSecondary">
          Save a brew from your sensor to see it here.
        </ThemedText>
      ) : null}
      {data ? (
        <>
          <View style={styles.tabs} accessibilityRole="tablist">
            {HISTORY_MEASUREMENTS.map((option) => {
              const active = option.key === metric.key;
              return (
                <Pressable
                  key={option.key}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  onPress={() => setSelectedMetric(option)}
                  style={({ pressed }) => [styles.tab, {
                    backgroundColor: active ? theme.text : theme.background,
                    borderColor: active ? theme.text : theme.divider,
                  }, pressed && styles.pressed]}>
                  <ThemedText type="small" themeColor={active ? 'background' : 'text'} style={styles.tabLabel}>
                    {option.chartLabel}
                  </ThemedText>
                </Pressable>
              );
            })}
          </View>
          {metric.key === 'temperature' ? (
            <ThemedText type="small" themeColor="textSecondary">{metric.description}</ThemedText>
          ) : null}
          {points.length === 0 ? (
            <ThemedText type="small" themeColor="textSecondary">No readings for this metric in recent brews.</ThemedText>
          ) : null}
        </>
      ) : null}
      {selected ? (
        <>
          <View style={[styles.plotRow, { height: plotHeight }]}>
            <View style={styles.axisLabels} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
              {ticks.map((tick) => (
                <ThemedText key={tick} type="small" themeColor="textSecondary" style={{ height: axisLabelHeight }}>
                  {metric.key === 'temperature' ? metric.format(tick) : AXIS_PERCENT.format(tick)}
                </ThemedText>
              ))}
            </View>
            <View style={styles.plotArea}>
              {ticks.map((tick) => (
                <View key={tick} style={[styles.gridLine, { top: plotY(tick), backgroundColor: theme.divider }]} />
              ))}
              <ScrollView horizontal contentContainerStyle={styles.points}>
                {points.map((point) => {
                  const active = point.key === selected.key;
                  const label = [point.profile.display_name, point.date, metric.label, metric.format(point.value)]
                    .filter(Boolean).join(', ');
                  return (
                    <Pressable
                      key={point.key}
                      accessibilityRole="button"
                      accessibilityLabel={label}
                      accessibilityState={{ selected: active }}
                      onPress={() => setSelectedKey(point.key)}
                      style={({ pressed }) => [styles.point, pressed && styles.pressed]}>
                      <View style={[styles.dot, {
                        top: plotY(point.value) - DOT_SIZE / 2,
                        backgroundColor: active ? theme.accent : theme.surface,
                        borderColor: theme.accent,
                      }]} />
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          </View>
          <ThemedText type="small" themeColor="textSecondary">Oldest to newest</ThemedText>
          <View style={[styles.selection, { borderColor: theme.divider }]}>
            <View style={styles.selectionText}>
              <ThemedText type="emphasis">{selected.profile.display_name}</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {[selected.date, metric.format(selected.value)].filter(Boolean).join(' · ')}
              </ThemedText>
            </View>
            <Link href={brewDetailHref(selected.profile, selected.profile.reading_id)} asChild>
              <Pressable accessibilityRole="link" accessibilityLabel={`View ${selected.profile.display_name}`} style={styles.openLink}>
                <ThemedText type="emphasis" themeColor="accent">View brew</ThemedText>
              </Pressable>
            </Link>
          </View>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.sm, padding: Spacing.md, borderWidth: StyleSheet.hairlineWidth, borderRadius: 16 },
  tabs: { flexDirection: 'row', gap: Spacing.sm },
  tab: {
    flex: 1, minWidth: 0, minHeight: MIN_TOUCH_HEIGHT, justifyContent: 'center', padding: Spacing.xs,
    borderWidth: StyleSheet.hairlineWidth, borderRadius: 8,
  },
  tabLabel: { textAlign: 'center' },
  pressed: { opacity: 0.72 },
  plotRow: { flexDirection: 'row', gap: Spacing.sm },
  axisLabels: { justifyContent: 'space-between', alignItems: 'flex-end' },
  plotArea: { flex: 1 },
  gridLine: { position: 'absolute', left: 0, right: 0, height: StyleSheet.hairlineWidth },
  points: { flexGrow: 1 },
  point: { flex: 1, minWidth: MIN_TOUCH_HEIGHT, alignItems: 'center' },
  dot: { position: 'absolute', width: DOT_SIZE, height: DOT_SIZE, borderRadius: DOT_SIZE / 2, borderWidth: 2 },
  selection: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth, paddingTop: Spacing.xs,
  },
  selectionText: { flex: 1 },
  openLink: { minHeight: MIN_TOUCH_HEIGHT, flexShrink: 1, justifyContent: 'center', paddingVertical: Spacing.xs },
});
