import type { ReactNode } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';

import { ThemedText } from '~/components/themed-text';
import { Spacing } from '~/constants/theme';
import { BREW_MEASUREMENTS, formatMeasurement, type Measurement } from '~/features/brews/presentation';
import { useTheme } from '~/hooks/use-theme';
import type { BrewMeasurements } from '~/services/coffee-api';

interface MeasurementTableProps {
  profiles: readonly (BrewMeasurements | null)[];
  measurements?: readonly Measurement[];
  headings?: readonly ReactNode[];
}

export function MeasurementTable({
  profiles,
  measurements = BREW_MEASUREMENTS,
  headings,
}: MeasurementTableProps) {
  const theme = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const comparison = profiles.length > 1;
  const stackLabel = comparison && (width < 360 || fontScale >= 1.35);
  const rowBorder = { borderColor: theme.divider };

  return (
    <View>
      {headings ? (
        <View style={styles.headings}>
          {stackLabel ? null : <View style={styles.labelColumn} />}
          <View style={styles.values}>
            {headings.map((heading, index) => <View key={index} style={styles.value}>{heading}</View>)}
          </View>
        </View>
      ) : null}
      <View style={[styles.table, rowBorder]}>
        {measurements.map((measurement) => (
          <View key={measurement.key} style={[styles.row, rowBorder]}>
            <View style={[styles.cells, stackLabel && styles.stacked]}>
              <ThemedText style={!stackLabel && styles.labelColumn}>{measurement.label}</ThemedText>
              <View style={[styles.values, !comparison && styles.singleValueCell]}>
                {profiles.map((profile, index) => (
                  <ThemedText
                    key={index}
                    style={[styles.value, !comparison && styles.singleValue]}>
                    {formatMeasurement(profile, measurement)}
                  </ThemedText>
                ))}
              </View>
            </View>
            {'description' in measurement ? (
              <ThemedText type="small" themeColor="textSecondary">{measurement.description}</ThemedText>
            ) : null}
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  table: { borderTopWidth: StyleSheet.hairlineWidth },
  headings: { flexDirection: 'row', marginBottom: Spacing.lg, gap: Spacing.sm },
  row: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: Spacing.sm,
    gap: Spacing.xs,
  },
  cells: { alignItems: 'center', flexDirection: 'row', gap: Spacing.sm },
  stacked: { flexDirection: 'column', alignItems: 'stretch', gap: Spacing.xs },
  labelColumn: { flex: 1 },
  values: { flex: 2, flexDirection: 'row', gap: Spacing.sm },
  value: { flex: 1 },
  singleValueCell: { flex: 1 },
  singleValue: { textAlign: 'right' },
});
