import { useFonts } from 'expo-font';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { StyleSheet, View, useColorScheme } from 'react-native';

import { Colors, Fonts } from '~/constants/theme';

export default function RootLayout() {
  const dark = useColorScheme() === 'dark';
  const colors = dark ? Colors.dark : Colors.light;
  const [fontsLoaded, fontError] = useFonts({
    [Fonts.regular]: require('../../assets/fonts/Figtree-Regular.ttf'),
    [Fonts.medium]: require('../../assets/fonts/Figtree-Medium.ttf'),
    [Fonts.semibold]: require('../../assets/fonts/Figtree-SemiBold.ttf'),
  });
  const navigationTheme = dark ? DarkTheme : DefaultTheme;

  if (!fontsLoaded && !fontError) {
    return <View style={[styles.loading, { backgroundColor: colors.background }]} />;
  }

  return (
    <ThemeProvider
      value={{
        ...navigationTheme,
        colors: {
          ...navigationTheme.colors,
          background: colors.background,
          card: colors.background,
          border: colors.divider,
          primary: colors.accent,
          text: colors.text,
        },
      }}>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          title: 'Brew',
          headerTitleAlign: 'center',
          headerTitleStyle: { fontFamily: Fonts.semibold, fontSize: 20 },
          headerTintColor: colors.text,
          headerTransparent: false,
          headerShadowVisible: false,
          headerBackButtonDisplayMode: 'minimal',
        }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="brew" />
      </Stack>
    </ThemeProvider>
  );
}

const styles = StyleSheet.create({
  loading: { flex: 1 },
});
