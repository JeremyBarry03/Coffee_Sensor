import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { BrewButton } from '~/components/brew/button';
import { MeasurementTable } from '~/components/brew/measurement-table';
import { SaveBrewSheet, type BrewToSave } from '~/components/brew/save-sheet';
import { BrewScreen } from '~/components/brew/screen';
import { SensorDetails } from '~/components/brew/sensor-details';
import { TemperatureDial } from '~/components/brew/temperature-dial';
import { hasTemperatureTrend, TemperatureTrend } from '~/components/brew/temperature-trend';
import { ThemedText } from '~/components/themed-text';
import { Spacing } from '~/constants/theme';
import { formatReadingTime, OPTICAL_MEASUREMENTS, SENSOR_MEASUREMENTS } from '~/features/brews/presentation';
import { useLiveReadings } from '~/hooks/use-live-readings';
import { useTheme } from '~/hooks/use-theme';
import type { SampleSummary } from '~/services/coffee-api';

export default function LiveScreen() {
  const theme = useTheme();
  const { latest, fresh, error } = useLiveReadings();
  const [brewToSave, setBrewToSave] = useState<BrewToSave | null>(null);
  const [saved, setSaved] = useState<SampleSummary | null>(null);
  const status = error ? 'Feed unavailable' : fresh ? 'Connected' : latest ? 'Last reading' : 'Waiting for sensor';
  const temperatures = latest?.temperatures ?? [];

  function openSaveSheet(brew: BrewToSave) {
    setSaved(null);
    setBrewToSave(brew);
  }

  return (
    <BrewScreen title="Live reading">
      <View style={styles.status}>
        <View style={[styles.dot, { backgroundColor: error ? theme.error : fresh ? theme.accent : theme.divider }]} />
        <ThemedText type="small" accessibilityLiveRegion="polite">
          {status}
          {!fresh && latest ? ` · ${formatReadingTime(latest.processed_at_utc)}` : ''}
        </ThemedText>
      </View>
      {error ? <ThemedText type="small" themeColor="error" style={styles.feedError}>{error}</ThemedText> : null}
      <View style={styles.dial}>
        <TemperatureDial temperatureC={latest?.temperature_c ?? null} />
      </View>
      <MeasurementTable profiles={[latest]} measurements={OPTICAL_MEASUREMENTS} />
      {hasTemperatureTrend(temperatures) ? (
        <View style={styles.trend}>
          <TemperatureTrend series={[{ label: 'Live reading', points: temperatures }]} />
        </View>
      ) : null}
      <View style={styles.actions}>
        <BrewButton
          title="Save sample"
          disabled={!fresh || !latest}
          onPress={() => {
            if (latest && fresh) openSaveSheet({ kind: 'reading', profile: latest });
          }}
        />
        {saved ? (
          <ThemedText type="small" style={styles.confirmation} accessibilityLiveRegion="polite">
            {saved.is_simulated ? 'Saved demo sample ' : 'Saved '}{saved.display_name} to History.
          </ThemedText>
        ) : null}
        {!fresh ? (
          <BrewButton title="Create demo sample" tone="quiet" onPress={() => openSaveSheet({ kind: 'demo' })} />
        ) : null}
      </View>
      {latest ? (
        <SensorDetails>
          <MeasurementTable profiles={[latest]} measurements={SENSOR_MEASUREMENTS} />
        </SensorDetails>
      ) : null}
      {brewToSave ? (
        <SaveBrewSheet
          brew={brewToSave}
          onClose={() => setBrewToSave(null)}
          onSaved={(sample) => {
            setSaved(sample);
            setBrewToSave(null);
          }}
        />
      ) : null}
    </BrewScreen>
  );
}

const styles = StyleSheet.create({
  status: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  dot: { height: 8, width: 8, borderRadius: 4 },
  feedError: { marginTop: Spacing.xs },
  dial: { marginTop: Spacing.sm, marginBottom: Spacing.md },
  trend: { marginTop: Spacing.md },
  actions: { gap: Spacing.xs, marginTop: Spacing.lg },
  confirmation: { textAlign: 'center', marginTop: Spacing.xs },
});
