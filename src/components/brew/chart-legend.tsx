import { StyleSheet, View } from 'react-native';

import { ThemedText } from '~/components/themed-text';
import { Spacing } from '~/constants/theme';

interface ChartLegendEntry {
  label: string;
  color: string;
  marker: 'bar' | 'line' | 'dashed';
}

export function ChartLegend({ entries }: { entries: readonly ChartLegendEntry[] }) {
  return (
    <View style={styles.legend}>
      {entries.map(({ label, color, marker }, index) => (
        <View key={index} style={styles.item}>
          <View style={marker === 'bar'
            ? [styles.bar, { backgroundColor: color }]
            : [styles.line, { borderColor: color, borderStyle: marker === 'dashed' ? 'dashed' : 'solid' }]
          } />
          <ThemedText type="small" style={styles.label}>{label}</ThemedText>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.md, marginTop: Spacing.md },
  item: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, maxWidth: '100%' },
  bar: { width: 14, height: 10, borderRadius: 2 },
  line: { width: 24, borderTopWidth: 1.8 },
  label: { flexShrink: 1 },
});
