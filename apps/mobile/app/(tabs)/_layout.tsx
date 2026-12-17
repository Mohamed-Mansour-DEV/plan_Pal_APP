import Ionicons from '@expo/vector-icons/Ionicons';
import { Link, Tabs } from 'expo-router';
import type { ComponentProps } from 'react';
import { Pressable } from 'react-native';

import { useTheme } from '../../src/theme/useTheme';

type IconName = ComponentProps<typeof Ionicons>['name'];

/** Mobile bottom navigation from the visual contract: Today, Tasks, Matrix, Plan. */
const TABS: ReadonlyArray<{ name: string; title: string; icon: IconName }> = [
  { name: 'index', title: 'Today', icon: 'today-outline' },
  { name: 'tasks', title: 'Tasks', icon: 'list-outline' },
  { name: 'matrix', title: 'Matrix', icon: 'grid-outline' },
  { name: 'plan', title: 'Plan', icon: 'calendar-outline' },
];

function SettingsButton() {
  const theme = useTheme();
  return (
    <Link href="/settings" asChild>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Settings"
        hitSlop={8}
        style={{ minWidth: theme.touchTarget, minHeight: theme.touchTarget, alignItems: 'center', justifyContent: 'center' }}
      >
        <Ionicons name="settings-outline" size={22} color={theme.color['text-primary']} />
      </Pressable>
    </Link>
  );
}

export default function TabsLayout() {
  const theme = useTheme();
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: theme.color.surface },
        headerTitleStyle: { color: theme.color['text-primary'], fontWeight: '600' },
        headerShadowVisible: false,
        headerRight: () => <SettingsButton />,
        tabBarActiveTintColor: theme.color.primary,
        tabBarInactiveTintColor: theme.color['text-secondary'],
        tabBarStyle: { backgroundColor: theme.color.surface, borderTopColor: theme.color.divider },
        tabBarLabelStyle: { fontSize: theme.text.meta.fontSize },
        sceneStyle: { backgroundColor: theme.color.canvas },
      }}
    >
      {TABS.map((tab) => (
        <Tabs.Screen
          key={tab.name}
          name={tab.name}
          options={{
            title: tab.title,
            tabBarAccessibilityLabel: tab.title,
            tabBarIcon: ({ focused, size }) => (
              <Ionicons
                name={tab.icon}
                size={size}
                color={focused ? theme.color.primary : theme.color['text-secondary']}
              />
            ),
          }}
        />
      ))}
    </Tabs>
  );
}
