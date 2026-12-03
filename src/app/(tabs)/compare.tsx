import { Link } from 'expo-router';
import { useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from 'react-native';

import { BrewListRow } from '~/components/brew/list-row';
import { BrewLoadStatus } from '~/components/brew/load-status';
import { MeasurementTable } from '~/components/brew/measurement-table';
import { OpticalComparisonChart } from '~/components/brew/optical-comparison-chart';
import { BrewScreen } from '~/components/brew/screen';
import { SensorDetails } from '~/components/brew/sensor-details';
import { BrewSheet } from '~/components/brew/sheet';
import { hasTemperatureTrend, TemperatureTrend } from '~/components/brew/temperature-trend';
import { ThemedText } from '~/components/themed-text';
import { MIN_TOUCH_HEIGHT, Spacing } from '~/constants/theme';
import { sampleKey, SENSOR_MEASUREMENTS } from '~/features/brews/presentation';
import { useBrewRequest, useSampleProfile } from '~/hooks/use-brew-request';
import { useTheme } from '~/hooks/use-theme';
import { getSamples, type SampleSummary } from '~/services/coffee-api';

type CompareSide = 'first' | 'second';
const SIDE_LABEL: Record<CompareSide, string> = { first: 'First brew', second: 'Second brew' };

function pinnedReference(sample: SampleSummary | null) {
  return sample ? {
    device_id: sample.device_id,
    sample_id: sample.sample_id,
    reading_id: sample.latest_reading_id,
  } : null;
}

export default function CompareScreen() {
  const theme = useTheme();
  const samples = useBrewRequest(getSamples, { keepPreviousData: false });
  const [selection, setSelection] = useState<Partial<Record<CompareSide, string>>>({});
  const [picker, setPicker] = useState<CompareSide | null>(null);

  const available = samples.data ?? [];
  const enoughSamples = available.length >= 2;
  const first = available.find((sample) => sampleKey(sample) === selection.first)
    ?? available.find((sample) => sampleKey(sample) !== selection.second)
    ?? null;
  const firstKey = first ? sampleKey(first) : null;
  const remaining = available.filter((sample) => sampleKey(sample) !== firstKey);
  const second = remaining.find((sample) => sampleKey(sample) === selection.second) ?? remaining[0] ?? null;
  const secondKey = second ? sampleKey(second) : null;
  const firstBrew = useSampleProfile(enoughSamples ? pinnedReference(first) : null);
  const secondBrew = useSampleProfile(enoughSamples ? pinnedReference(second) : null);

  const firstProfile = firstBrew.data;
  const secondProfile = secondBrew.data;
  const firstTemperatures = firstProfile?.temperatures ?? [];
  const secondTemperatures = secondProfile?.temperatures ?? [];
  const canPlot = hasTemperatureTrend(firstTemperatures) && hasTemperatureTrend(secondTemperatures);
  const profileError = firstBrew.error ?? secondBrew.error;
  const settingsDiffer = firstProfile && secondProfile && (
    firstProfile.optical.gain !== secondProfile.optical.gain
    || firstProfile.optical.integration_ms !== secondProfile.optical.integration_ms
  );

  function renderPicker(side: CompareSide, sample: SampleSummary) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${SIDE_LABEL[side]}, ${sample.display_name}${sample.is_simulated ? ', simulated' : ''}`}
        onPress={() => setPicker(side)}
        style={({ pressed }) => [
          styles.selector,
          { borderColor: theme.text, backgroundColor: pressed ? theme.surface : theme.background },
        ]}>
        <View style={styles.selectorLabel}>
          <ThemedText type="emphasis" numberOfLines={2}>{sample.display_name}</ThemedText>
          {sample.is_simulated ? <ThemedText type="small" themeColor="textSecondary">Simulated</ThemedText> : null}
        </View>
        <ThemedText importantForAccessibility="no">⌄</ThemedText>
      </Pressable>
    );
  }

  return (
    <BrewScreen
      title="Compare brews"
      refreshControl={
        <RefreshControl refreshing={samples.loading && samples.data !== null} onRefresh={samples.refresh} />
      }>
      <BrewLoadStatus loading={samples.loading && samples.data === null} error={samples.error} onRetry={samples.refresh} />
      {samples.data && !enoughSamples ? (
        <View style={styles.empty}>
          <ThemedText themeColor="textSecondary">Save at least two brews to compare their readings.</ThemedText>
          <Link href="/">
            <ThemedText type="emphasis" themeColor="accent">Go to Live</ThemedText>
          </Link>
        </View>
      ) : null}
      {first && second ? (
        <View style={styles.comparison}>
          <MeasurementTable
            profiles={[firstProfile, secondProfile]}
            headings={[renderPicker('first', first), renderPicker('second', second)]}
          />
          <BrewLoadStatus
            loading={firstBrew.loading || secondBrew.loading}
            error={profileError}
            onRetry={() => {
              if (firstBrew.error) firstBrew.refresh();
              if (secondBrew.error) secondBrew.refresh();
            }}
          />
          {firstProfile && secondProfile ? (
            <View style={styles.charts}>
              <SensorDetails>
                <MeasurementTable profiles={[firstProfile, secondProfile]} measurements={SENSOR_MEASUREMENTS} />
                {settingsDiffer ? (
                  <ThemedText type="small" themeColor="textSecondary">These brews used different optical settings.</ThemedText>
                ) : null}
                <ThemedText type="section" accessibilityRole="header">Optical counts</ThemedText>
                <OpticalComparisonChart brews={[firstProfile, secondProfile]} />
              </SensorDetails>
              <View style={styles.chartSection}>
                <ThemedText type="section" accessibilityRole="header">Temperature over time</ThemedText>
                {canPlot ? (
                  <TemperatureTrend series={[
                    { label: first.display_name, points: firstTemperatures },
                    { label: second.display_name, points: secondTemperatures },
                  ]} />
                ) : (
                  <ThemedText type="small" themeColor="textSecondary">
                    Trends appear when both brews have multiple temperature readings.
                  </ThemedText>
                )}
              </View>
            </View>
          ) : null}
        </View>
      ) : null}
      {picker ? (
        <BrewSheet title={`Choose ${SIDE_LABEL[picker].toLowerCase()}`} onClose={() => setPicker(null)}>
          <FlatList
            data={picker === 'first' ? available.filter((sample) => sampleKey(sample) !== secondKey) : remaining}
            keyExtractor={sampleKey}
            renderItem={({ item }) => {
              const key = sampleKey(item);
              const selected = key === (picker === 'first' ? firstKey : secondKey);
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    setSelection({
                      first: firstKey ?? undefined,
                      second: secondKey ?? undefined,
                      [picker]: key,
                    });
                    setPicker(null);
                  }}>
                  <BrewListRow sample={item} indicator={selected ? '✓' : undefined} />
                </Pressable>
              );
            }}
          />
        </BrewSheet>
      ) : null}
    </BrewScreen>
  );
}

const styles = StyleSheet.create({
  empty: { gap: Spacing.md, marginTop: Spacing.md },
  comparison: { marginTop: Spacing.md },
  selector: {
    minHeight: MIN_TOUCH_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: Spacing.xs,
  },
  selectorLabel: { flex: 1 },
  charts: { marginTop: Spacing.xl, gap: Spacing.xl },
  chartSection: { gap: Spacing.md },
});
