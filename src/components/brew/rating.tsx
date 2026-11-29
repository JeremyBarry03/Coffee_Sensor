import { SymbolView } from 'expo-symbols';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { BrewButton } from './button';
import { ThemedText } from '~/components/themed-text';
import { Fonts, MIN_TOUCH_HEIGHT, Spacing } from '~/constants/theme';
import { useTheme } from '~/hooks/use-theme';
import { saveSampleRating, type SampleIdentity } from '~/services/coffee-api';

const MIN_SCORE = 1;
const MAX_SCORE = 10;
const STARTING_SCORE = 5;
const SCORE_WIDTH = 52;
const SCORES = Array.from({ length: MAX_SCORE }, (_, index) => index + MIN_SCORE);

const clampScore = (score: number) => Math.min(MAX_SCORE, Math.max(MIN_SCORE, score));
const scoreOffset = (score: number) => (score - MIN_SCORE) * SCORE_WIDTH;

interface RatingRulerProps {
  initialScore: number;
  score: number;
  editable: boolean;
  disabled: boolean;
  onChange: (score: number) => void;
}

function RatingRuler({ initialScore, score, editable, disabled, onChange }: RatingRulerProps) {
  const theme = useTheme();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [width, setWidth] = useState(0);
  const [offset] = useState(() => ({ x: scoreOffset(initialScore), y: 0 }));
  // Matching end insets let both 1 and 10 line up with the fixed center marker.
  const sideInset = Math.max(0, (width - SCORE_WIDTH) / 2);

  return (
    <View>
      <View
        accessible
        accessibilityRole={editable ? 'adjustable' : 'text'}
        accessibilityLabel={editable ? 'Choose a brew rating' : `Saved rating ${score} out of ${MAX_SCORE}`}
        accessibilityState={{ disabled }}
        accessibilityValue={editable ? { min: MIN_SCORE, max: MAX_SCORE, now: score } : undefined}
        accessibilityActions={editable ? [{ name: 'increment' }, { name: 'decrement' }] : undefined}
        onAccessibilityAction={({ nativeEvent }) => {
          if (!editable || disabled) return;
          const next = clampScore(score + (nativeEvent.actionName === 'increment' ? 1 : -1));
          scroll.current?.scrollTo({ x: scoreOffset(next), animated: false });
          onChange(next);
        }}
        onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
        style={styles.ruler}>
        <View style={[styles.marker, { borderTopColor: theme.text }]} />
        {width > 0 ? (
          <ScrollView
            ref={scroll}
            horizontal
            scrollEnabled={editable && !disabled}
            directionalLockEnabled
            showsHorizontalScrollIndicator={false}
            bounces={false}
            contentInsetAdjustmentBehavior="never"
            snapToInterval={SCORE_WIDTH}
            decelerationRate="fast"
            contentOffset={offset}
            contentContainerStyle={{ paddingHorizontal: sideInset }}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            scrollEventThrottle={16}
            onScroll={({ nativeEvent }) => {
              if (editable && !disabled) {
                const next = clampScore(Math.round(nativeEvent.contentOffset.x / SCORE_WIDTH) + MIN_SCORE);
                if (next !== score) onChange(next);
              }
            }}>
            {SCORES.map((value) => (
              <View key={value} style={styles.increment}>
                <ThemedText type="section" style={styles.number}>
                  {value}
                </ThemedText>
                <View style={styles.ticks}>
                  <View style={[styles.minorTick, { backgroundColor: theme.accent }]} />
                  <View style={[styles.minorTick, { backgroundColor: theme.accent }]} />
                  <View style={[styles.majorTick, { backgroundColor: theme.text }]} />
                  <View style={[styles.minorTick, { backgroundColor: theme.accent }]} />
                  <View style={[styles.minorTick, { backgroundColor: theme.accent }]} />
                </View>
              </View>
            ))}
          </ScrollView>
        ) : null}
      </View>
    </View>
  );
}

export function BrewRating({ sample, rating }: { sample: SampleIdentity; rating: number | null }) {
  const theme = useTheme();
  const [updatedRating, setUpdatedRating] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(rating ?? STARTING_SCORE);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const saved = updatedRating ?? rating;
  const canChooseRating = saved === null || editing;

  useEffect(() => () => request.current?.abort(), []);

  async function save() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setSaving(true);
    setError(null);

    try {
      const updated = await saveSampleRating(sample, draft, controller.signal);
      if (!controller.signal.aborted) {
        setUpdatedRating(updated.rating);
        setEditing(false);
      }
    } catch {
      if (!controller.signal.aborted) setError('Could not save your rating. Try again.');
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  return (
    <View style={[styles.card, { backgroundColor: theme.surface }]}>
      <View style={styles.heading}>
        <ThemedText type="section" accessibilityRole="header" style={styles.title}>
          How was your brew?
        </ThemedText>
        {!canChooseRating && saved !== null ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Edit brew rating"
            onPress={() => {
              setDraft(saved);
              setEditing(true);
            }}
            style={({ pressed }) => [styles.edit, pressed && styles.pressed]}>
            <SymbolView name={{ ios: 'pencil', android: 'edit', web: 'edit' }} size={16} tintColor={theme.accent} />
          </Pressable>
        ) : null}
      </View>
      <RatingRuler
        key={canChooseRating ? 'editing' : saved}
        initialScore={saved ?? STARTING_SCORE}
        score={canChooseRating ? draft : saved ?? STARTING_SCORE}
        editable={canChooseRating}
        disabled={saving}
        onChange={setDraft}
      />
      {canChooseRating ? (
        <View style={styles.controls}>
          {editing ? (
            <BrewButton
              title="Cancel"
              tone="quiet"
              disabled={saving}
              onPress={() => {
                setError(null);
                setEditing(false);
              }}
            />
          ) : null}
          <BrewButton title={saving ? 'Saving…' : 'Save rating'} busy={saving} onPress={() => void save()} />
        </View>
      ) : null}
      {error ? <ThemedText type="small" themeColor="error" accessibilityRole="alert" style={styles.error}>{error}</ThemedText> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 20, paddingVertical: Spacing.md, gap: Spacing.md, overflow: 'hidden' },
  heading: { minHeight: MIN_TOUCH_HEIGHT, justifyContent: 'center', paddingHorizontal: MIN_TOUCH_HEIGHT },
  title: { textAlign: 'center', fontFamily: Fonts.semibold },
  edit: {
    position: 'absolute',
    right: Spacing.xs,
    top: 0,
    bottom: 0,
    width: MIN_TOUCH_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.65 },
  ruler: { minHeight: 73, gap: Spacing.sm, marginHorizontal: Spacing.sm },
  marker: {
    alignSelf: 'center',
    width: 0,
    height: 0,
    borderLeftWidth: 7,
    borderRightWidth: 7,
    borderTopWidth: 10,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
  increment: { width: SCORE_WIDTH, alignItems: 'center', gap: Spacing.xs },
  number: { fontVariant: ['tabular-nums'], lineHeight: 29 },
  ticks: { width: '100%', height: 22, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-around' },
  minorTick: { width: StyleSheet.hairlineWidth, height: 9 },
  majorTick: { width: 1, height: 22 },
  controls: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm, justifyContent: 'center', paddingHorizontal: Spacing.md },
  error: { textAlign: 'center', paddingHorizontal: Spacing.md },
});
