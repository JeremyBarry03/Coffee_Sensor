import { Link } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import Swipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import Svg, { Circle, Path } from 'react-native-svg';

import { BrewButton } from '~/components/brew/button';
import { BrewHistoryChart } from '~/components/brew/history-chart';
import { BrewListRow } from '~/components/brew/list-row';
import { BrewLoadStatus } from '~/components/brew/load-status';
import { BrewHeading, brewScreenStyles } from '~/components/brew/screen';
import { BrewSheet } from '~/components/brew/sheet';
import { ThemedText } from '~/components/themed-text';
import { MIN_TOUCH_HEIGHT, Spacing } from '~/constants/theme';
import { brewDetailHref, sampleKey } from '~/features/brews/presentation';
import { useBrewRequest } from '~/hooks/use-brew-request';
import { useTheme } from '~/hooks/use-theme';
import { deleteSample, getSamples, type SampleSummary } from '~/services/coffee-api';

const KEEP_VISIBLE_BREW = { minIndexForVisible: 1 };

function HistoryBrewRow({ sample, onDelete }: { sample: SampleSummary; onDelete: () => void }) {
  const theme = useTheme();
  const [deleteRevealed, setDeleteRevealed] = useState(false);

  return (
    <Swipeable
      overshootLeft={false}
      childrenContainerStyle={{ backgroundColor: theme.background }}
      onSwipeableOpen={() => setDeleteRevealed(true)}
      onSwipeableWillClose={() => setDeleteRevealed(false)}
      renderLeftActions={(_progress, _translation, swipeable) => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Delete ${sample.display_name}`}
          accessibilityElementsHidden={!deleteRevealed}
          importantForAccessibility={deleteRevealed ? 'auto' : 'no-hide-descendants'}
          disabled={!deleteRevealed}
          onPress={() => {
            swipeable.close();
            onDelete();
          }}
          style={[styles.deleteAction, !deleteRevealed && styles.hiddenAction]}>
          <Svg width={24} height={24} viewBox="0 0 24 24" accessible={false}>
            <Path
              d="M3 6h18M9 6V3h6v3M5 6l1 14a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1l1-14"
              fill="none" stroke={theme.accent} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round"
            />
          </Svg>
          <ThemedText type="small" themeColor="accent">Delete</ThemedText>
        </Pressable>
      )}>
      <Link href={brewDetailHref(sample, sample.latest_reading_id)} asChild>
        <Pressable
          accessibilityRole="link"
          accessibilityActions={[{ name: 'delete', label: 'Delete brew' }]}
          onAccessibilityAction={({ nativeEvent }) => {
            if (nativeEvent.actionName === 'delete') onDelete();
          }}
          style={({ pressed }) => pressed && { backgroundColor: theme.surface }}>
          <BrewListRow sample={sample} indicator="›" />
        </Pressable>
      </Link>
    </Swipeable>
  );
}

export default function HistoryScreen() {
  const theme = useTheme();
  const { data, loading, error, refresh, refreshing, updateData } = useBrewRequest(getSamples);
  const [showMetricsInfo, setShowMetricsInfo] = useState(false);
  const [pending, setPending] = useState<SampleSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  function openDelete(sample: SampleSummary) {
    setDeleteFailed(false);
    setPending(sample);
  }

  function cancelDelete() {
    if (!request.current) setPending(null);
  }

  async function confirmDelete() {
    if (!pending || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setDeleting(true);
    setDeleteFailed(false);

    try {
      await deleteSample(pending, controller.signal);
      if (controller.signal.aborted) return;
      const key = sampleKey(pending);
      updateData((samples) => samples.filter((sample) => sampleKey(sample) !== key));
      refresh('background');
      setPending(null);
    } catch {
      if (!controller.signal.aborted) setDeleteFailed(true);
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setDeleting(false);
    }
  }

  return (
    <GestureHandlerRootView style={[brewScreenStyles.fill, { backgroundColor: theme.background }]}>
      <FlatList
        data={data ?? undefined}
        keyExtractor={sampleKey}
        contentContainerStyle={brewScreenStyles.content}
        onRefresh={refresh}
        refreshing={refreshing}
        maintainVisibleContentPosition={KEEP_VISIBLE_BREW}
        ListHeaderComponent={
          <View style={styles.heading}>
            <View style={styles.titleRow}>
              <View style={styles.title}><BrewHeading>Brew history</BrewHeading></View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="About TDS and light through brew"
                onPress={() => setShowMetricsInfo(true)}
                style={({ pressed }) => [styles.infoButton, pressed && { backgroundColor: theme.surface }]}>
                <Svg width={22} height={22} viewBox="0 0 24 24" accessible={false}>
                  <Circle cx={12} cy={12} r={9} fill="none" stroke={theme.accent} strokeWidth={1.5} />
                  <Circle cx={12} cy={8} r={1} fill={theme.accent} />
                  <Path d="M12 11.5v5" stroke={theme.accent} strokeWidth={1.5} strokeLinecap="round" />
                </Svg>
              </Pressable>
            </View>
            <BrewLoadStatus loading={data === null && loading} error={error} onRetry={refresh} />
            {data ? <BrewHistoryChart samples={data} /> : null}
          </View>
        }
        ListEmptyComponent={data?.length === 0 && !error ? (
          <ThemedText themeColor="textSecondary">Save a sample from Live to start your brew history.</ThemedText>
        ) : undefined}
        renderItem={({ item }) => (
          <HistoryBrewRow sample={item} onDelete={() => openDelete(item)} />
        )}
      />
      {showMetricsInfo ? (
        <BrewSheet title="About brew measurements" onClose={() => setShowMetricsInfo(false)}>
          <ScrollView contentContainerStyle={styles.infoContent}>
            <View style={styles.infoSection}>
              <ThemedText type="emphasis" accessibilityRole="header">TDS (Total dissolved solids)</ThemedText>
              <ThemedText themeColor="textSecondary">
                TDS is the percentage of the brew’s weight made up of dissolved solids. A TDS of 1.25% means
                1.25 g of dissolved solids per 100 g of brew. The app estimates TDS using a reference brew and its known dilutions.
              </ThemedText>
            </View>
            <View style={styles.infoSection}>
              <ThemedText type="emphasis" accessibilityRole="header">Light Through Brew</ThemedText>
              <ThemedText themeColor="textSecondary">
                This compares how much light the sensor detects through the brew and through plain water at the same settings.
                At 50%, the sensor detected half as much light through the brew as it did through water. Lower values mean less light reached the sensor.
              </ThemedText>
            </View>
          </ScrollView>
        </BrewSheet>
      ) : null}
      {pending ? (
        <BrewSheet title={`Delete ${pending.display_name}?`} onClose={cancelDelete} showCloseButton={false}>
          <ThemedText style={styles.confirmation}>
            This removes the brew, its readings, and its rating from History.
          </ThemedText>
          {deleteFailed ? (
            <ThemedText themeColor="error" accessibilityRole="alert">Couldn’t delete brew. Try again.</ThemedText>
          ) : null}
          <BrewButton
            title={deleting ? 'Deleting…' : 'Delete brew'} tone="outline" busy={deleting}
            onPress={() => void confirmDelete()}
          />
          <BrewButton title="Cancel" tone="quiet" disabled={deleting} onPress={cancelDelete} />
        </BrewSheet>
      ) : null}
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  heading: { gap: Spacing.md, marginBottom: Spacing.md },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  title: { flex: 1 },
  infoButton: {
    width: MIN_TOUCH_HEIGHT, minHeight: MIN_TOUCH_HEIGHT, borderRadius: MIN_TOUCH_HEIGHT / 2,
    alignItems: 'center', justifyContent: 'center',
  },
  infoContent: { gap: Spacing.md },
  infoSection: { gap: Spacing.xs },
  deleteAction: { minWidth: MIN_TOUCH_HEIGHT, paddingHorizontal: Spacing.sm, justifyContent: 'center', alignItems: 'center' },
  hiddenAction: { opacity: 0 },
  confirmation: { textAlign: 'center' },
});
