import { router } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, StyleSheet, View } from 'react-native';

import { BrewButton } from '~/components/brew/button';
import { BrewLoadStatus } from '~/components/brew/load-status';
import { BrewScreen } from '~/components/brew/screen';
import { TemperatureDial } from '~/components/brew/temperature-dial';
import { ThemedText } from '~/components/themed-text';
import { Spacing } from '~/constants/theme';
import { formatMeasurement, OPTICAL_MEASUREMENTS } from '~/features/brews/presentation';
import { useBrewRequest, useSampleProfile } from '~/hooks/use-brew-request';
import { useTheme } from '~/hooks/use-theme';
import { type BrewMeasurements, getDemoCup, getPerfectCup } from '~/services/coffee-api';

interface RatingProgressProps {
  ratedCount: number;
  requiredRatings: number;
}

function RatingProgress({ ratedCount, requiredRatings }: RatingProgressProps) {
  const theme = useTheme();
  const remaining = requiredRatings - ratedCount;

  return (
    <View style={[styles.section, styles.ratingProgress]}>
      <ThemedText type="section">{ratedCount} of {requiredRatings} brews rated</ThemedText>
      <View style={styles.progress}>
        {Array.from({ length: requiredRatings }, (_, index) => (
          <View
            key={index}
            style={[styles.segment, index < ratedCount
              ? { backgroundColor: theme.text }
              : { backgroundColor: theme.divider, height: Spacing.xs / 2 }]}
          />
        ))}
      </View>
      <ThemedText themeColor="textSecondary">
        Rate {remaining} more {remaining === 1 ? 'brew' : 'brews'} to unlock your ideal cup.
      </ThemedText>
      <BrewButton title="Rate a brew" onPress={() => router.navigate('/history')} />
      <BrewButton title="Generate ideal cup" disabled onPress={() => {}} />
    </View>
  );
}

function IdealOptics({ brew }: { brew: BrewMeasurements }) {
  const theme = useTheme();
  return (
    <View style={[styles.metrics, { borderColor: theme.divider }]}>
      {OPTICAL_MEASUREMENTS.map(metric => (
        <View key={metric.key} style={styles.metricRow}>
          <ThemedText themeColor="textSecondary">Ideal {metric.label === 'TDS' ? 'TDS' : 'Light Through Brew'}</ThemedText>
          <ThemedText type="emphasis">{formatMeasurement(brew, metric)}</ThemedText>
        </View>
      ))}
    </View>
  );
}

function Explanation({ lines }: { lines?: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.section}>
      <BrewButton title={open ? 'Hide calculation' : 'Explain this cup'} tone="quiet" onPress={() => setOpen(!open)} />
      {open && (lines?.length ? lines : ['Calculation details are unavailable for this result.']).map(line => (
        <ThemedText key={line}>{line}</ThemedText>
      ))}
    </View>
  );
}

export default function PerfectCupScreen() {
  const [demoMode, setDemoMode] = useState(false);
  const demo = useBrewRequest(demoMode ? getDemoCup : null);
  const demoCup = demo.data?.selection;
  const winner = demo.data?.brews.find(row => row.reading_id === demoCup?.source?.reading_id);
  const cup = useBrewRequest(demoMode ? null : getPerfectCup, { keepPreviousData: false });
  const [hasGenerated, setHasGenerated] = useState(false);
  const source = cup.data?.source ?? null;
  const reference = hasGenerated ? source : null;
  const profile = useSampleProfile(reference);
  const brew = profile.data;

  return (
    <BrewScreen
      title="Perfect Cup"
      refreshControl={<RefreshControl refreshing={demoMode ? demo.refreshing : cup.refreshing} onRefresh={demoMode ? demo.refresh : cup.refresh} />}>
      <BrewButton title={demoMode ? 'Return to my brews' : 'Generate 20 demo brews (For Ron)'} onPress={() => setDemoMode(!demoMode)} />
      {demoMode && <BrewLoadStatus loading={demo.loading} error={demo.error} onRetry={demo.refresh} />}
      {demoMode && winner && demoCup && (
        <View style={styles.demoResult}>
          <ThemedText type="section" accessibilityRole="header" style={styles.resultTitle}>
            Your Ideal Cup of Joe
          </ThemedText>
          <TemperatureDial temperatureC={winner.temperature_c} label="Ideal temperature" />
          <IdealOptics brew={{ is_simulated: true, temperature_c: winner.temperature_c,
            electrical_signal_mv: winner.voltage_mv, optical: winner, tds: demo.data?.selected_tds }} />
          <Explanation lines={demoCup.explanation} />
        </View>
      )}
      <BrewLoadStatus loading={cup.data === null && cup.loading} error={cup.error} onRetry={cup.refresh} />
      {cup.data && !source ? (
        <RatingProgress ratedCount={cup.data.rated_count} requiredRatings={cup.data.required_ratings} />
      ) : null}
      {source && !reference ? (
        <View style={styles.section}>
          <ThemedText type="section">Ready to generate</ThemedText>
          <ThemedText themeColor="textSecondary">
            {cup.data?.method === 'highest_rated'
              ? 'Find the readings from your highest-rated brew.'
              : 'Find a highly rated brew whose readings match your preferences.'}
          </ThemedText>
          <BrewButton
            title="Generate ideal cup"
            onPress={() => setHasGenerated(true)}
            disabled={cup.loading}
          />
        </View>
      ) : null}
      <BrewLoadStatus loading={profile.loading && !brew} error={profile.error} onRetry={profile.refresh} />
      {brew ? (
        <View style={styles.section}>
          <ThemedText type="emphasis">
            {`Based on ${brew.display_name}${brew.rating == null ? '' : ` · ${brew.rating}/10`}`}
          </ThemedText>
          <TemperatureDial temperatureC={brew.temperature_c} label="Ideal temperature" />
          <IdealOptics brew={brew} />
          <Explanation lines={cup.data?.explanation} />
        </View>
      ) : null}
    </BrewScreen>
  );
}

const styles = StyleSheet.create({
  section: { gap: Spacing.md },
  ratingProgress: { marginTop: Spacing.lg },
  demoResult: {
    marginTop: Spacing.lg,
    padding: Spacing.md,
    gap: Spacing.md,
  },
  resultTitle: { textAlign: 'center' },
  metrics: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: Spacing.md, gap: Spacing.sm },
  metricRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    columnGap: Spacing.md,
  },
  progress: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, marginVertical: Spacing.sm },
  segment: { flex: 1, height: Spacing.xs, borderRadius: Spacing.xs },
});
