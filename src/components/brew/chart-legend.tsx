import { StyleSheet, View } from 'react-native';

import { ThemedText } from '~/components/themed-text';
import { Spacing } from '~/constants/theme';

interface ChartLegendEntry {
  label: string;
  color: string;
  marker: 'bar' | 'line' | 'dashed' | 'dot' | 'ring';
}

export function ChartDot({ color, marker }: { color: string; marker: 'dot' | 'ring' | 'overlap' }) {
  return (
    <View style={[styles.dot, { borderColor: color, backgroundColor: marker === 'dot' ? color : undefined }]}>
      {marker === 'overlap' ? <View style={[styles.innerDot, { backgroundColor: color }]} /> : null}
    </View>
  );
}

export function ChartLegend({ entries }: { entries: readonly ChartLegendEntry[] }) {
  return (
    <View style={styles.legend}>
      {entries.map(({ label, color, marker }, index) => (
        <View key={index} style={styles.item}>
          {marker === 'dot' || marker === 'ring' ? <ChartDot marker={marker} color={color} /> : (
            <View style={marker === 'bar'
              ? [styles.bar, { backgroundColor: color }]
              : [styles.line, { borderColor: color, borderStyle: marker === 'dashed' ? 'dashed' : 'solid' }]}
            />
          )}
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
  dot: { width: 12, height: 12, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  innerDot: { width: 4, height: 4, borderRadius: 2 },
  line: { width: 24, borderTopWidth: 1.8 },
  label: { flexShrink: 1 },
});
