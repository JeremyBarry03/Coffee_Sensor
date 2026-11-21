import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import OpticalChart from '@/components/optical-chart';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import {
  createRecording,
  getSampleProfile,
  getSamples,
  MAX_SAMPLE_NAME_LENGTH,
  type SampleProfile,
  type SampleSummary,
} from '@/services/coffee-api';

function sameSample(
  left: SampleSummary | null,
  right: Pick<SampleSummary, 'device_id' | 'sample_id'>,
): boolean {
  return left?.device_id === right.device_id && left.sample_id === right.sample_id;
}

export default function HomeScreen() {
  const theme = useTheme();
  const [samples, setSamples] = useState<SampleSummary[] | null>(null);
  const [selected, setSelected] = useState<SampleSummary | null>(null);
  const [profile, setProfile] = useState<SampleProfile | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [name, setName] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [recordError, setRecordError] = useState<string | null>(null);
  const recordingRequest = useRef<AbortController | null>(null);

  useEffect(() => () => recordingRequest.current?.abort(), []);

  useEffect(() => {
    const controller = new AbortController();
    async function loadSamples(): Promise<void> {
      try {
        const received = await getSamples(controller.signal);
        if (controller.signal.aborted) return;
        setSamples(received);
        setProfile(null);
        setProfileError(null);
        setSelected((previous) =>
          received.find((sample) => sameSample(previous, sample)) ?? received[0] ?? null,
        );
      } catch (error: unknown) {
        if (!controller.signal.aborted) {
          setListError(error instanceof Error ? error.message : 'Could not load samples.');
        }
      }
    }
    void loadSamples();
    return () => controller.abort();
  }, [refresh]);

  useEffect(() => {
    const controller = new AbortController();
    async function loadProfile(): Promise<void> {
      if (!selected) return;
      try {
        const received = await getSampleProfile(selected, controller.signal);
        if (!controller.signal.aborted) setProfile(received);
      } catch (error: unknown) {
        if (!controller.signal.aborted) {
          setProfileError(error instanceof Error ? error.message : 'Could not load this sample.');
        }
      }
    }
    void loadProfile();
    return () => controller.abort();
  }, [selected]);

  const currentProfile = profile && selected && sameSample(selected, profile) ? profile : null;

  function refreshSamples(): void {
    setSamples(null);
    setListError(null);
    setProfile(null);
    setProfileError(null);
    setRefresh((value) => value + 1);
  }

  function selectSample(sample: SampleSummary): void {
    if (sameSample(selected, sample)) return;
    setProfile(null);
    setProfileError(null);
    setSelected(sample);
  }

  async function recordSample(): Promise<void> {
    if (!name.trim() || recordingRequest.current) return;
    const controller = new AbortController();
    recordingRequest.current = controller;
    setIsRecording(true);
    setRecordError(null);
    try {
      const created = await createRecording(name, controller.signal);
      if (controller.signal.aborted) return;
      setSamples((previous) => [created, ...(previous ?? [])]);
      setSelected(created);
      setProfile(null);
      setProfileError(null);
      setListError(null);
      setName('');
    } catch (error: unknown) {
      if (!controller.signal.aborted) {
        setRecordError(error instanceof Error ? error.message : 'Could not save this recording.');
      }
    } finally {
      recordingRequest.current = null;
      if (!controller.signal.aborted) setIsRecording(false);
    }
  }

  const recordDisabled = isRecording || !name.trim() || (!samples && !listError);

  return (
    <ThemedView style={styles.screen}>
      <SafeAreaView style={styles.screen} edges={['top', 'left', 'right']}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <ThemedView style={styles.header}>
            <ThemedText type="subtitle" style={styles.heading}>Coffee sample</ThemedText>
            <Pressable
              accessibilityRole="button"
              disabled={isRecording}
              onPress={refreshSamples}
              style={({ pressed }) => [styles.refresh, pressed && styles.pressed]}>
              <ThemedText type="smallBold">Refresh</ThemedText>
            </Pressable>
          </ThemedView>

          <ThemedView style={styles.recordForm}>
            <ThemedText type="smallBold">Sample name</ThemedText>
            <ThemedView style={styles.recordRow}>
              <TextInput
                accessibilityLabel="Sample name"
                placeholder="My coffee"
                placeholderTextColor={theme.textSecondary}
                value={name}
                onChangeText={setName}
                maxLength={MAX_SAMPLE_NAME_LENGTH}
                editable={!isRecording}
                style={[styles.nameInput, { color: theme.text, backgroundColor: theme.backgroundElement }]}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: recordDisabled, busy: isRecording }}
                disabled={recordDisabled}
                onPress={() => void recordSample()}
                style={({ pressed }) => [
                  styles.recordButton,
                  { backgroundColor: theme.text },
                  (pressed || recordDisabled) && styles.pressed,
                ]}>
                <ThemedText type="smallBold" style={{ color: theme.background }}>
                  {isRecording ? 'Recording…' : 'Record'}
                </ThemedText>
              </Pressable>
            </ThemedView>
            <ThemedText type="small" themeColor="textSecondary">
              Generates a simulated recording for previewing the graphs.
            </ThemedText>
            {recordError ? <ThemedText accessibilityRole="alert">{recordError}</ThemedText> : null}
          </ThemedView>

          {listError ? <ThemedText accessibilityRole="alert">{listError}</ThemedText> : null}
          {!samples && !listError ? <ActivityIndicator accessibilityLabel="Loading samples" /> : null}
          {samples?.length === 0 ? (
            <ThemedText themeColor="textSecondary">
              No coffee samples yet. Enter a name and tap Record to create one.
            </ThemedText>
          ) : null}

          {samples && samples.length > 0 ? (
            <>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <ThemedView style={styles.samples}>
                  {samples.map((sample) => (
                    <Pressable
                      key={JSON.stringify([sample.device_id, sample.sample_id])}
                      accessibilityRole="button"
                      accessibilityState={{ selected: sameSample(selected, sample) }}
                      accessibilityLabel={sample.display_name + ', ' + sample.device_id}
                      onPress={() => selectSample(sample)}>
                      <ThemedView
                        type={sameSample(selected, sample) ? 'backgroundSelected' : 'backgroundElement'}
                        style={styles.sample}>
                        <ThemedText type="smallBold" numberOfLines={1}>
                          {sample.display_name}
                        </ThemedText>
                        <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                          {sample.is_simulated ? 'Simulated' : sample.device_id}
                        </ThemedText>
                      </ThemedView>
                    </Pressable>
                  ))}
                </ThemedView>
              </ScrollView>

              {profileError ? <ThemedText accessibilityRole="alert">{profileError}</ThemedText> : null}
              {selected && !currentProfile && !profileError ? (
                <ActivityIndicator accessibilityLabel="Loading coffee profile" />
              ) : null}

              {currentProfile ? (
                <>
                  <ThemedView>
                    <ThemedText style={styles.sampleName}>{currentProfile.display_name}</ThemedText>
                    <ThemedText type="small" themeColor="textSecondary">
                      {currentProfile.is_simulated ? 'Simulated recording' : currentProfile.device_id}
                    </ThemedText>
                    <ThemedText type="small" themeColor="textSecondary">
                      {currentProfile.recorded_at_utc ? 'Recorded: ' : 'Saved: '}
                      {new Date(currentProfile.recorded_at_utc ?? currentProfile.processed_at_utc).toLocaleString()}
                    </ThemedText>
                  </ThemedView>
                  <ThemedView style={styles.measurements}>
                    {[
                      { label: 'Temperature', value: currentProfile.temperature_c, unit: '°C' },
                      { label: 'Electrical signal', value: currentProfile.electrical_signal_mv, unit: 'mV' },
                    ].map(({ label, value, unit }) => (
                      <ThemedView key={label} type="backgroundElement" style={styles.card}>
                        <ThemedText type="small" themeColor="textSecondary">{label}</ThemedText>
                        <ThemedText style={styles.value}>
                          {value === null
                            ? 'Unavailable'
                            : value.toLocaleString(undefined, { maximumFractionDigits: 1 }) + ' ' + unit}
                        </ThemedText>
                      </ThemedView>
                    ))}
                  </ThemedView>
                  <OpticalChart optical={currentProfile.optical} />
                </>
              ) : null}
            </>
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    padding: Spacing.three,
    paddingBottom: BottomTabInset + Spacing.six,
    gap: Spacing.four,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  refresh: { padding: Spacing.two, minHeight: 44, justifyContent: 'center' },
  recordForm: { gap: Spacing.two },
  recordRow: { flexDirection: 'row', gap: Spacing.two },
  nameInput: { flex: 1, minWidth: 0, padding: Spacing.three, borderRadius: Spacing.two, fontSize: 16 },
  recordButton: { minWidth: 88, justifyContent: 'center', alignItems: 'center', padding: Spacing.three, borderRadius: Spacing.two },
  heading: { fontSize: 28, lineHeight: 36, flexShrink: 1 },
  pressed: { opacity: 0.6 },
  samples: { flexDirection: 'row', gap: Spacing.two },
  sample: { padding: Spacing.three, borderRadius: Spacing.three, maxWidth: 200 },
  sampleName: { fontSize: 24, fontWeight: '600', marginBottom: Spacing.one },
  measurements: { flexDirection: 'row', gap: Spacing.two },
  card: { flex: 1, padding: Spacing.three, borderRadius: Spacing.three, gap: Spacing.two },
  value: { fontSize: 22, lineHeight: 30, fontWeight: '600' },
});
