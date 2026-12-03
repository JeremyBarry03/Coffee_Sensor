import { router } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, StyleSheet, View } from 'react-native';

import { BrewButton } from '~/components/brew/button';
import { BrewLoadStatus } from '~/components/brew/load-status';
import { MeasurementTable } from '~/components/brew/measurement-table';
import { BrewScreen } from '~/components/brew/screen';
import { TemperatureDial } from '~/components/brew/temperature-dial';
import { ThemedText } from '~/components/themed-text';
import { Spacing } from '~/constants/theme';
import { brewDetailHref, OPTICAL_MEASUREMENTS } from '~/features/brews/presentation';
import { useBrewRequest, useSampleProfile } from '~/hooks/use-brew-request';
import { useTheme } from '~/hooks/use-theme';
import { getPerfectCup } from '~/services/coffee-api';

interface RatingProgressProps {
  ratedCount: number;
  requiredRatings: number;
}

function RatingProgress({ ratedCount, requiredRatings }: RatingProgressProps) {
  const theme = useTheme();
  const remaining = requiredRatings - ratedCount;

  return (
    <View style={styles.section}>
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

export default function PerfectCupScreen() {
  const cup = useBrewRequest(getPerfectCup, { keepPreviousData: false });
  const [hasGenerated, setHasGenerated] = useState(false);
  const source = cup.data?.source ?? null;
  const reference = hasGenerated ? source : null;
  const profile = useSampleProfile(reference);
  const brew = profile.data;

  return (
    <BrewScreen
      title="Perfect Cup"
      refreshControl={<RefreshControl refreshing={cup.data !== null && cup.loading} onRefresh={cup.refresh} />}>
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
          <MeasurementTable profiles={[brew]} measurements={OPTICAL_MEASUREMENTS} />
          <BrewButton
            title="View source brew"
            tone="quiet"
            onPress={() => router.push(brewDetailHref(brew, brew.reading_id))}
          />
        </View>
      ) : null}
    </BrewScreen>
  );
}

const styles = StyleSheet.create({
  section: { gap: Spacing.md },
  progress: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, marginVertical: Spacing.sm },
  segment: { flex: 1, height: Spacing.xs, borderRadius: Spacing.xs },
});
