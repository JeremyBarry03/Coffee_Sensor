import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View, type ScrollViewProps } from 'react-native';

import { ThemedText } from '~/components/themed-text';
import { MAX_CONTENT_WIDTH, Spacing } from '~/constants/theme';
import { useTheme } from '~/hooks/use-theme';

interface BrewScreenProps extends Pick<ScrollViewProps, 'refreshControl' | 'automaticallyAdjustKeyboardInsets'> {
  title: string;
  children: ReactNode;
}

export function BrewHeading({ children }: { children: string }) {
  return <ThemedText type="title" accessibilityRole="header">{children}</ThemedText>;
}

export function BrewScreen({ title, children, refreshControl, automaticallyAdjustKeyboardInsets }: BrewScreenProps) {
  const theme = useTheme();
  return (
    <View style={[brewScreenStyles.fill, { backgroundColor: theme.background }]}>
      <ScrollView
        automaticallyAdjustKeyboardInsets={automaticallyAdjustKeyboardInsets}
        contentContainerStyle={brewScreenStyles.content}
        refreshControl={refreshControl}
        keyboardShouldPersistTaps="handled">
        <View style={styles.heading}><BrewHeading>{title}</BrewHeading></View>
        {children}
      </ScrollView>
    </View>
  );
}

export const brewScreenStyles = StyleSheet.create({
  fill: { flex: 1 },
  content: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.md,
    paddingBottom: Spacing.xl,
  },
});

const styles = StyleSheet.create({
  heading: { marginBottom: Spacing.sm },
});
