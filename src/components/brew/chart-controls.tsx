import { Link } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '~/components/themed-text';
import { MIN_TOUCH_HEIGHT, Spacing } from '~/constants/theme';
import { brewDetailHref } from '~/features/brews/presentation';
import { useTheme } from '~/hooks/use-theme';
import type { SampleProfile } from '~/services/coffee-api';

interface MetricOption { key: string; label: string }

interface MetricTabsProps<Option extends MetricOption> {
  options: readonly Option[];
  selected: Option['key'];
  onSelect: (option: Option) => void;
}

export function BrewMetricTabs<Option extends MetricOption>({ options, selected, onSelect }: MetricTabsProps<Option>) {
  const theme = useTheme();
  return (
    <View style={styles.tabs} accessibilityRole="tablist">
      {options.map((option) => {
        const active = option.key === selected;
        return (
          <Pressable
            key={option.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => onSelect(option)}
            style={({ pressed }) => [styles.tab, {
              backgroundColor: active ? theme.text : theme.background,
              borderColor: active ? theme.text : theme.divider,
            }, pressed && styles.pressed]}>
            <ThemedText type="small" themeColor={active ? 'background' : 'text'} style={styles.tabLabel}>
              {option.label}
            </ThemedText>
          </Pressable>
        );
      })}
    </View>
  );
}

export function BrewChartSelection({ profile, caption }: { profile: SampleProfile; caption: string }) {
  const theme = useTheme();
  return (
    <View style={[styles.selection, { borderColor: theme.divider }]}>
      <View style={styles.selectionText}>
        <ThemedText type="emphasis">{profile.display_name}</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">{caption}</ThemedText>
      </View>
      <Link href={brewDetailHref(profile, profile.reading_id)} asChild>
        <Pressable accessibilityRole="link" accessibilityLabel={`View ${profile.display_name}`} style={styles.openLink}>
          <ThemedText type="emphasis" themeColor="accent">View brew</ThemedText>
        </Pressable>
      </Link>
    </View>
  );
}

const styles = StyleSheet.create({
  tabs: { flexDirection: 'row', gap: Spacing.sm },
  tab: {
    flex: 1, minWidth: 0, minHeight: MIN_TOUCH_HEIGHT, justifyContent: 'center', padding: Spacing.xs,
    borderWidth: StyleSheet.hairlineWidth, borderRadius: 8,
  },
  tabLabel: { textAlign: 'center' },
  pressed: { opacity: 0.72 },
  selection: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth, paddingTop: Spacing.xs,
  },
  selectionText: { flex: 1 },
  openLink: { minHeight: MIN_TOUCH_HEIGHT, flexShrink: 1, justifyContent: 'center', paddingVertical: Spacing.xs },
});
