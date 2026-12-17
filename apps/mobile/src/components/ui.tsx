import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '../theme/useTheme';

/**
 * Scrollable page body. Navigation headers and the tab bar own the top and
 * bottom insets; this adds the left/right safe-area insets for landscape and
 * notched devices plus token spacing.
 */
export function Page({ children, testID }: { children: ReactNode; testID?: string }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      testID={testID}
      style={{ backgroundColor: theme.color.canvas }}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{
        paddingTop: theme.space[3],
        paddingBottom: theme.space[5],
        paddingLeft: theme.space[3] + insets.left,
        paddingRight: theme.space[3] + insets.right,
        gap: theme.space[3],
      }}
    >
      {children}
    </ScrollView>
  );
}

/** Flat surface with the 8 px surface radius. No shadow (DC-004). */
export function Surface({ children, edgeColor }: { children: ReactNode; edgeColor?: string }) {
  const theme = useTheme();
  return (
    <View
      style={[
        styles.surface,
        {
          backgroundColor: theme.color.surface,
          borderRadius: theme.radius.surface,
          padding: theme.space[3],
          gap: theme.space[1],
          borderColor: theme.color.divider,
        },
        edgeColor ? { borderLeftWidth: 4, borderLeftColor: edgeColor } : null,
      ]}
    >
      {children}
    </View>
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return (
    <Text accessibilityRole="header" style={[theme.text.section, { color: theme.color['text-primary'] }]}>
      {children}
    </Text>
  );
}

export function BodyText({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return <Text style={[theme.text.body, { color: theme.color['text-primary'] }]}>{children}</Text>;
}

export function MetaText({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return <Text style={[theme.text.meta, { color: theme.color['text-secondary'] }]}>{children}</Text>;
}

/**
 * Empty state that names the next useful action. In this foundation build the
 * native screens are not yet connected to account data; the notice says so
 * instead of showing invented content.
 */
export function EmptyState({ title, next }: { title: string; next: string }) {
  return (
    <Surface>
      <SectionTitle>{title}</SectionTitle>
      <BodyText>{next}</BodyText>
      <MetaText>Task data is not connected in this development build yet.</MetaText>
    </Surface>
  );
}

type ButtonKind = 'primary' | 'secondary';

export function Button({
  label,
  onPress,
  kind = 'primary',
  disabled = false,
  accessibilityHint,
}: {
  label: string;
  onPress: () => void;
  kind?: ButtonKind;
  disabled?: boolean;
  accessibilityHint?: string;
}) {
  const theme = useTheme();
  const primary = kind === 'primary';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      {...(accessibilityHint ? { accessibilityHint } : {})}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          minHeight: theme.touchTarget,
          borderRadius: theme.radius.control,
          paddingHorizontal: theme.space[3],
          backgroundColor: primary ? theme.color.primary : theme.color.surface,
          borderColor: primary ? theme.color.primary : theme.color['control-border'],
          opacity: disabled ? 0.5 : pressed ? 0.85 : 1,
        },
      ]}
    >
      <Text
        style={[
          theme.text.body,
          { fontWeight: '600', color: primary ? theme.color['primary-on-fill'] : theme.color['text-primary'] },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  surface: { borderWidth: StyleSheet.hairlineWidth },
  button: { alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
});
