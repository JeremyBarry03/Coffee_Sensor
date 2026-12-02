import { Link, useLocalSearchParams } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BrewLoadStatus } from '~/components/brew/load-status';
import { MeasurementTable } from '~/components/brew/measurement-table';
import { BrewNotes } from '~/components/brew/notes';
import { BrewRating } from '~/components/brew/rating';
import { BrewScreen, brewScreenStyles } from '~/components/brew/screen';
import { SensorDetails } from '~/components/brew/sensor-details';
import { hasTemperatureTrend, TemperatureTrend } from '~/components/brew/temperature-trend';
import OpticalChart from '~/components/optical-chart';
import { ThemedText } from '~/components/themed-text';
import { Spacing } from '~/constants/theme';
import { ELECTRICAL_MEASUREMENT, formatBrewDate, sampleKey } from '~/features/brews/presentation';
import { useSampleProfile } from '~/hooks/use-brew-request';

export default function BrewDetailScreen() {
  const { deviceId, sampleId, readingId } = useLocalSearchParams();
  const parsedId = typeof readingId === 'string' ? Number(readingId) : undefined;
  const reference = typeof deviceId === 'string' && typeof sampleId === 'string'
    && (parsedId === undefined || (Number.isSafeInteger(parsedId) && parsedId > 0))
    ? { device_id: deviceId, sample_id: sampleId, reading_id: parsedId }
    : null;

  const { data: brew, loading, error, refresh, updateData } = useSampleProfile(reference);
  const temperatures = brew?.temperatures ?? [];

  return (
    <SafeAreaView style={brewScreenStyles.fill} edges={['left', 'right', 'bottom']}>
      <BrewScreen title={brew?.display_name ?? 'Brew details'} automaticallyAdjustKeyboardInsets>
        <BrewLoadStatus loading={loading} error={error} onRetry={refresh} />
        {!reference ? (
          <Link href="/history">
            <ThemedText themeColor="accent">Choose a brew from History</ThemedText>
          </Link>
        ) : null}
        {brew ? (
          <View style={styles.details}>
            <ThemedText type="small" themeColor="textSecondary">
              {brew.is_simulated ? 'Simulated · ' : ''}
              {brew.recorded_at_utc ? 'Recorded ' : 'Saved '}
              {formatBrewDate(brew.recorded_at_utc ?? brew.processed_at_utc)}
            </ThemedText>
            <MeasurementTable profiles={[brew]} />
            {brew.rating !== undefined ? (
              <BrewRating key={sampleKey(brew)} sample={brew} rating={brew.rating} />
            ) : null}
            <SensorDetails>
              <OpticalChart brew={brew} />
              <MeasurementTable profiles={[brew]} measurements={[ELECTRICAL_MEASUREMENT]} />
            </SensorDetails>
            {brew.notes !== undefined ? (
              <BrewNotes
                key={`notes:${sampleKey(brew)}`}
                sample={brew}
                notes={brew.notes}
                onSaved={(notes) => updateData((profile) => ({ ...profile, notes }))}
              />
            ) : null}
            {hasTemperatureTrend(temperatures) ? (
              <View style={styles.plot}>
                <ThemedText type="section" accessibilityRole="header">Temperature over time</ThemedText>
                <TemperatureTrend series={[{ label: brew.display_name, points: temperatures }]} />
              </View>
            ) : null}
          </View>
        ) : null}
      </BrewScreen>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  details: { gap: Spacing.lg },
  plot: { gap: Spacing.md },
});
