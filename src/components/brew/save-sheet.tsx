import { useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { BrewButton } from './button';
import { BrewSheet } from './sheet';
import { ThemedText } from '~/components/themed-text';
import { Fonts, MIN_TOUCH_HEIGHT, Spacing } from '~/constants/theme';
import { formatMeasurement, TEMPERATURE_MEASUREMENT } from '~/features/brews/presentation';
import { useBrewMutation } from '~/hooks/use-brew-mutation';
import { useTheme } from '~/hooks/use-theme';
import type { BluetoothCapture } from '~/services/bluetooth-reading';
import {
  createRecording,
  MAX_SAMPLE_NAME_LENGTH,
  saveBluetoothSample,
  saveLiveSample,
  type SampleProfile,
  type SampleSummary,
} from '~/services/coffee-api';

export type BrewToSave = { kind: 'reading'; profile: SampleProfile }
  | { kind: 'bluetooth'; capture: BluetoothCapture }
  | { kind: 'demo' };

interface SaveBrewSheetProps {
  brew: BrewToSave;
  onClose: () => void;
  onSaved: (sample: SampleSummary) => void;
}

export function SaveBrewSheet({ brew, onClose, onSaved }: SaveBrewSheetProps) {
  const theme = useTheme();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { busy: saving, run } = useBrewMutation();
  const demo = brew.kind === 'demo';
  const reading = brew.kind === 'bluetooth' ? brew.capture.reading : brew.kind === 'reading' ? brew.profile : null;

  function save(signal: AbortSignal) {
    switch (brew.kind) {
      case 'reading': return saveLiveSample(brew.profile, name, signal);
      case 'bluetooth': return saveBluetoothSample(brew.capture, name, signal);
      case 'demo': return createRecording(name, signal);
    }
  }

  function submit() {
    if (!name.trim()) return;
    setError(null);
    return run(save, onSaved, (error) => {
      setError(error instanceof Error ? error.message : 'Could not save this brew.');
    });
  }

  return (
    <BrewSheet title={demo ? 'Create demo sample' : 'Save sample'} onClose={onClose}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.form}>
        <ThemedText themeColor="textSecondary">
          {reading
            ? `Selected temperature · ${formatMeasurement(reading, TEMPERATURE_MEASUREMENT)}`
            : 'This sample will use simulated readings.'}
        </ThemedText>
        <View style={styles.field}>
          <ThemedText type="small">Brew name</ThemedText>
          <TextInput
            accessibilityLabel="Brew name"
            autoCapitalize="sentences"
            editable={!saving}
            maxLength={MAX_SAMPLE_NAME_LENGTH}
            onChangeText={setName}
            onSubmitEditing={() => void submit()}
            placeholder="Morning pour-over"
            placeholderTextColor={theme.textSecondary}
            returnKeyType="done"
            style={[styles.input, { color: theme.text, borderColor: theme.divider }]}
            value={name}
          />
        </View>
        {error ? <ThemedText themeColor="error" accessibilityRole="alert">{error}</ThemedText> : null}
        <BrewButton
          title={saving ? 'Saving…' : (demo ? 'Create sample' : 'Save brew')}
          onPress={() => void submit()}
          disabled={!name.trim()}
          busy={saving}
        />
      </ScrollView>
    </BrewSheet>
  );
}

const styles = StyleSheet.create({
  form: { gap: Spacing.md },
  field: { gap: Spacing.xs },
  input: {
    fontFamily: Fonts.regular,
    fontSize: 17,
    minHeight: MIN_TOUCH_HEIGHT,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: Spacing.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
  },
});
