import { Link } from 'expo-router';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';

import { BrewHistoryChart } from '~/components/brew/history-chart';
import { BrewListRow } from '~/components/brew/list-row';
import { BrewLoadStatus } from '~/components/brew/load-status';
import { BrewHeading, brewScreenStyles } from '~/components/brew/screen';
import { ThemedText } from '~/components/themed-text';
import { ThemedView } from '~/components/themed-view';
import { Spacing } from '~/constants/theme';
import { brewDetailHref, sampleKey } from '~/features/brews/presentation';
import { useBrewRequest } from '~/hooks/use-brew-request';
import { useTheme } from '~/hooks/use-theme';
import { getSamples } from '~/services/coffee-api';

export default function HistoryScreen() {
  const theme = useTheme();
  const { data, loading, error, refresh } = useBrewRequest(getSamples);

  return (
    <ThemedView style={brewScreenStyles.fill}>
      <FlatList
        data={data ?? undefined}
        keyExtractor={sampleKey}
        contentContainerStyle={brewScreenStyles.content}
        onRefresh={refresh}
        refreshing={data !== null && loading}
        ListHeaderComponent={
          <View style={styles.heading}>
            <BrewHeading>Brew history</BrewHeading>
            <BrewLoadStatus loading={data === null && loading} error={error} onRetry={refresh} />
            {data ? <BrewHistoryChart samples={data} /> : null}
          </View>
        }
        ListEmptyComponent={data?.length === 0 && !error ? (
          <ThemedText themeColor="textSecondary">Save a sample from Live to start your brew history.</ThemedText>
        ) : undefined}
        renderItem={({ item }) => (
          <Link
            href={brewDetailHref(item, item.latest_reading_id)}
            asChild>
            <Pressable
              accessibilityRole="link"
              style={({ pressed }) => pressed && { backgroundColor: theme.surface }}>
              <BrewListRow sample={item} indicator="›" />
            </Pressable>
          </Link>
        )}
      />
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  heading: { gap: Spacing.md, marginBottom: Spacing.md },
});
