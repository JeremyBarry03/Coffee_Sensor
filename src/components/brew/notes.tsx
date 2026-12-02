import { useEffect, useRef, useState } from 'react';
import { Keyboard, StyleSheet, TextInput, View } from 'react-native';

import { BrewButton } from './button';
import { ThemedText } from '~/components/themed-text';
import { Fonts, Spacing } from '~/constants/theme';
import { useTheme } from '~/hooks/use-theme';
import { MAX_SAMPLE_NOTES_LENGTH, saveSampleNotes, type SampleIdentity } from '~/services/coffee-api';

export function BrewNotes({ sample, notes }: { sample: SampleIdentity; notes: string }) {
  const theme = useTheme();
  const [draft, setDraft] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<{ profileNotes: string; savedNotes: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  // A fresh profile supersedes the local save receipt when the server value changes.
  if (confirmation && confirmation.profileNotes !== notes) setConfirmation(null);
  const saved = confirmation?.savedNotes ?? notes;
  const value = draft ?? saved;
  const hasChanges = value !== saved;

  async function save() {
    if (!hasChanges || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    Keyboard.dismiss();
    setSaving(true);
    setError(null);

    try {
      const updated = await saveSampleNotes(sample, value, controller.signal);
      if (!controller.signal.aborted) {
        setConfirmation({ profileNotes: notes, savedNotes: updated.notes });
        setDraft(null);
      }
    } catch {
      if (!controller.signal.aborted) setError('Could not save your notes. Try again.');
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  return (
    <View style={styles.section}>
      <ThemedText type="section" accessibilityRole="header">Notes</ThemedText>
      <TextInput
        accessibilityLabel="Brew notes"
        autoCapitalize="sentences"
        editable={!saving}
        maxLength={MAX_SAMPLE_NOTES_LENGTH}
        multiline
        onChangeText={(text) => {
          setDraft(text);
          setError(null);
        }}
        placeholder="Flavor, aroma, or what you’d change next time"
        placeholderTextColor={theme.textSecondary}
        textAlignVertical="top"
        underlineColorAndroid="transparent"
        style={[styles.input, { backgroundColor: theme.surface, borderColor: theme.divider, color: theme.text }]}
        value={value}
      />
      <View style={styles.controls}>
        <BrewButton
          title={saving ? 'Saving…' : 'Save notes'}
          onPress={() => void save()}
          disabled={!hasChanges}
          busy={saving}
        />
        {confirmation && draft === null ? (
          <ThemedText type="small" themeColor="textSecondary" accessibilityRole="alert">Saved</ThemedText>
        ) : null}
      </View>
      {error ? <ThemedText type="small" themeColor="error" accessibilityRole="alert">{error}</ThemedText> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: Spacing.sm },
  input: {
    height: 128,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    fontFamily: Fonts.regular,
    fontSize: 17,
  },
  controls: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: Spacing.md },
});
