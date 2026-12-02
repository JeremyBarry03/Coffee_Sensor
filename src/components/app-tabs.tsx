import { Tabs } from 'expo-router';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ThemedText } from '~/components/themed-text';
import { BODY_LINE_HEIGHT, MIN_TOUCH_HEIGHT, Spacing } from '~/constants/theme';
import { useTheme } from '~/hooks/use-theme';

const TABS = [
  { name: 'index', title: 'Live' },
  { name: 'history', title: 'History' },
  { name: 'compare', title: 'Compare' },
  { name: 'perfect-cup', title: 'Perfect Cup' },
] as const;

export default function AppTabs() {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const { bottom } = useSafeAreaInsets();
  const tabHeight = Math.max(MIN_TOUCH_HEIGHT, Math.ceil(BODY_LINE_HEIGHT * fontScale) + Spacing.md);

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: {
          backgroundColor: theme.background,
          borderTopColor: theme.divider,
          borderTopWidth: StyleSheet.hairlineWidth,
          height: tabHeight + bottom,
          elevation: 0,
        },
      }}>
      {TABS.map(({ name, title }) => (
        <Tabs.Screen
          key={name}
          name={name}
          options={{
            title,
            tabBarAccessibilityLabel: title,
            tabBarButton: ({
              'aria-label': label,
              'aria-selected': selected,
              role,
              onPress,
              onLongPress,
              style,
            }) => (
              <Pressable
                role={role}
                accessibilityLabel={label}
                aria-selected={selected}
                accessibilityLargeContentTitle={title}
                accessibilityShowsLargeContentViewer
                onPress={onPress}
                onLongPress={onLongPress}
                style={({ pressed }) => [style, styles.button, pressed && styles.pressed]}>
                <View style={[styles.label, { borderBottomColor: selected ? theme.text : 'transparent' }]}>
                  <ThemedText
                    type={selected ? 'emphasis' : 'body'}
                    themeColor={selected ? 'text' : 'textSecondary'}
                    numberOfLines={1}
                    adjustsFontSizeToFit>
                    {title}
                  </ThemedText>
                </View>
              </Pressable>
            ),
          }}
        />
      ))}
    </Tabs>
  );
}

const styles = StyleSheet.create({
  button: { alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.68 },
  label: { borderBottomWidth: 2, paddingBottom: Spacing.xs, paddingHorizontal: Spacing.sm },
});
