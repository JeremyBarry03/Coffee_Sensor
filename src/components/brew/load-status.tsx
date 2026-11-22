import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { BrewButton } from './button';
import { ThemedText } from '~/components/themed-text';
import { Spacing } from '~/constants/theme';
import { useTheme } from '~/hooks/use-theme';

interface BrewLoadStatusProps {
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}

export function BrewLoadStatus({ loading, error, onRetry }: BrewLoadStatusProps) {
  const theme = useTheme();
  if (error) {
    return (
      <View style={styles.feedback}>
        <ThemedText accessibilityRole="alert" themeColor="error">{error}</ThemedText>
        <BrewButton title="Try again" onPress={onRetry} tone="quiet" />
      </View>
    );
  }
  return loading ? (
    <ActivityIndicator
      color={theme.accent}
      accessibilityLabel="Loading brew data"
      style={styles.feedback}
    />
  ) : null;
}

const styles = StyleSheet.create({
  feedback: { paddingVertical: Spacing.md, alignItems: 'flex-start' },
});
