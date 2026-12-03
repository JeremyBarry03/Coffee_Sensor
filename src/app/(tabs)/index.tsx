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
import { formatReadingTime, LIVE_BREW_MEASUREMENTS, OPTICAL_CHANNELS } from '~/features/brews/presentation';
import { useBluetoothReadings } from '~/hooks/use-bluetooth-readings';
import { useLiveReadings } from '~/hooks/use-live-readings';
import { useTheme } from '~/hooks/use-theme';
import type { SampleSummary } from '~/services/coffee-api';

export default function LiveScreen() {
  const theme = useTheme();
  const bluetooth = useBluetoothReadings();
  const usingBluetooth = bluetooth.phase !== 'idle';
  const usb = useLiveReadings(!usingBluetooth);
  const [brewToSave, setBrewToSave] = useState<BrewToSave | null>(null);
  const [saved, setSaved] = useState<SampleSummary | null>(null);
  const capture = bluetooth.capture;
  const latest = usingBluetooth
    ? capture && { ...capture.reading, device_id: `ble:${capture.deviceId}` }
    : usb.latest;
  const fresh = usingBluetooth ? bluetooth.fresh : usb.fresh;
  const error = usingBluetooth ? null : usb.error;
  const receivedAt = usingBluetooth ? bluetooth.capture?.receivedAt : usb.latest?.processed_at_utc;
  const temperatures = usingBluetooth ? bluetooth.temperatures : usb.latest?.temperatures ?? [];
  const status = {
    preparing: 'Starting Bluetooth…',
    scanning: 'Looking for Coffee Sensor…',
    connecting: 'Connecting to Coffee Sensor…',
    connected: fresh ? 'Bluetooth connected' : latest ? 'Last Bluetooth reading' : 'Bluetooth connected · waiting for a reading',
    idle: error ? 'USB feed unavailable' : fresh ? 'USB feed connected' : latest ? 'Last USB reading' : 'Waiting for sensor',
  }[bluetooth.phase];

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
          {!fresh && receivedAt ? ` · ${formatReadingTime(receivedAt)}` : ''}
        </ThemedText>
      </View>
      {error ? <ThemedText type="small" themeColor="error" style={styles.feedError}>{error}</ThemedText> : null}
      {bluetooth.error ? (
        <ThemedText type="small" themeColor="error" accessibilityRole="alert" style={styles.feedError}>{bluetooth.error}</ThemedText>
      ) : null}
      <BrewButton
        title={bluetooth.phase === 'connected' ? 'Disconnect sensor' : usingBluetooth ? 'Cancel connection' : 'Connect sensor'}
        tone="quiet"
        onPress={usingBluetooth ? bluetooth.disconnect : bluetooth.connect}
      />
      <View style={styles.dial}>
        <TemperatureDial temperatureC={latest?.temperature_c ?? null} />
      </View>
      <MeasurementTable profiles={[latest]} measurements={LIVE_BREW_MEASUREMENTS} />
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
            if (!fresh) return;
            if (usingBluetooth) {
              if (bluetooth.capture) openSaveSheet({ kind: 'bluetooth', capture: bluetooth.capture });
            } else if (usb.latest) {
              openSaveSheet({ kind: 'reading', profile: usb.latest });
            }
          }}
        />
        {saved ? (
          <ThemedText type="small" style={styles.confirmation} accessibilityLiveRegion="polite">
            {saved.is_simulated ? 'Saved demo sample ' : 'Saved '}{saved.display_name} to History.
          </ThemedText>
        ) : null}
        {!usingBluetooth && !fresh ? (
          <BrewButton title="Create demo sample" tone="quiet" onPress={() => openSaveSheet({ kind: 'demo' })} />
        ) : null}
      </View>
      {latest ? (
        <SensorDetails>
          <MeasurementTable profiles={[latest]} measurements={OPTICAL_CHANNELS} />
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
