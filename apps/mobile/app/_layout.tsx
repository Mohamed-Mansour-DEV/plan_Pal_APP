import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { useTheme } from '../src/theme/useTheme';

/**
 * Root native stack. Tabs sit at the root; task entry and settings are pushed
 * on top so the platform back gesture, Android hardware back and the header
 * back button all return to the previous screen.
 */
export default function RootLayout() {
  const theme = useTheme();
  return (
    <SafeAreaProvider>
      <StatusBar style={theme.scheme === 'dark' ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: theme.color.surface },
          headerTintColor: theme.color.primary,
          headerTitleStyle: { color: theme.color['text-primary'], fontWeight: '600' },
          headerShadowVisible: false,
          contentStyle: { backgroundColor: theme.color.canvas },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false, title: 'Home' }} />
        <Stack.Screen name="task/new" options={{ title: 'New task', presentation: 'modal' }} />
        <Stack.Screen name="settings" options={{ title: 'Settings' }} />
        <Stack.Screen name="voice" options={{ title: 'Voice' }} />
      </Stack>
    </SafeAreaProvider>
  );
}
