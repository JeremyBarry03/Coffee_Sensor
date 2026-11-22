import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BrewButton } from './button';
import { ThemedText } from '~/components/themed-text';
import { Spacing } from '~/constants/theme';
import { useTheme } from '~/hooks/use-theme';

interface BrewSheetProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
}

export function BrewSheet({ title, onClose, children }: BrewSheetProps) {
  const theme = useTheme();

  return (
    <Modal animationType="fade" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.container}>
        <Pressable
          accessibilityElementsHidden
          importantForAccessibility="no"
          onPress={onClose}
          style={[StyleSheet.absoluteFill, styles.scrim]}
        />
        <SafeAreaView
          accessibilityViewIsModal
          edges={['bottom', 'left', 'right']}
          style={[styles.sheet, { backgroundColor: theme.surface }]}>
          <View style={styles.heading}>
            <ThemedText type="section" accessibilityRole="header" style={styles.title}>
              {title}
            </ThemedText>
            <BrewButton title="Close" onPress={onClose} tone="quiet" />
          </View>
          {children}
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: 'flex-end' },
  scrim: { backgroundColor: 'rgba(24, 17, 12, 0.55)' },
  sheet: {
    maxHeight: '86%',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.md,
    paddingBottom: Spacing.lg,
    gap: Spacing.md,
  },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { flexShrink: 1 },
});
