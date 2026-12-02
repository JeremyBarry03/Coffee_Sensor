import { useEffect, useRef, useState } from 'react';
import { Keyboard, StyleSheet, TextInput, View } from 'react-native';

import { BrewButton } from './button';
import { ThemedText } from '~/components/themed-text';
import { Fonts, Spacing } from '~/constants/theme';
import { useTheme } from '~/hooks/use-theme';
import { MAX_SAMPLE_NOTES_LENGTH, saveSampleNotes, type SampleIdentity } from '~/services/coffee-api';

interface BrewNotesProps {
  sample: SampleIdentity;
  notes: string;
  onSaved: (notes: string) => void;
}

export function BrewNotes({ sample, notes, onSaved }: BrewNotesProps) {
  const theme = useTheme();
  const [draft, setDraft] = useState<string | null>(null);
  const [status, setStatus] = useState<'saving' | 'saved' | 'error' | null>(null);
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  const value = draft ?? notes;
  const hasChanges = value !== notes;
  const saving = status === 'saving';

  async function save() {
    if (!hasChanges || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    Keyboard.dismiss();
    setStatus('saving');

    try {
      const updated = await saveSampleNotes(sample, value, controller.signal);
      if (!controller.signal.aborted) {
        onSaved(updated.notes);
        setDraft(null);
        setStatus('saved');
      }
    } catch {
      if (!controller.signal.aborted) setStatus('error');
    } finally {
      request.current = null;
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
          setStatus(null);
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
        {status === 'saved' ? (
          <ThemedText type="small" themeColor="textSecondary" accessibilityRole="alert">Saved</ThemedText>
        ) : null}
      </View>
      {status === 'error' ? (
        <ThemedText type="small" themeColor="error" accessibilityRole="alert">
          Could not save your notes. Try again.
        </ThemedText>
      ) : null}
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
