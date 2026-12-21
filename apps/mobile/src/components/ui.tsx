import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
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
export function EmptyState({ title, next, note }: { title: string; next: string; note?: string | null }) {
  return (
    <Surface>
      <SectionTitle>{title}</SectionTitle>
      <BodyText>{next}</BodyText>
      {note === null ? null : <MetaText>{note ?? 'Task data is not connected in this development build yet.'}</MetaText>}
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

/** Labelled single-line input with token colours and a 44 pt touch target (DC-036 forms). */
export function TextField({
  label,
  nativeID,
  ...input
}: { label: string; nativeID: string } & Pick<
  TextInputProps,
  'value' | 'onChangeText' | 'secureTextEntry' | 'autoComplete' | 'textContentType' | 'keyboardType' | 'autoCapitalize' | 'onSubmitEditing' | 'returnKeyType' | 'editable'
>) {
  const theme = useTheme();
  return (
    <View style={{ gap: theme.space[1] }}>
      <Text style={[theme.text.meta, { color: theme.color['text-secondary'], fontWeight: '600' }]} nativeID={nativeID}>
        {label}
      </Text>
      <TextInput
        {...input}
        accessibilityLabel={label}
        accessibilityLabelledBy={nativeID}
        autoCorrect={false}
        placeholderTextColor={theme.color['text-secondary']}
        style={[
          theme.text.body,
          {
            color: theme.color['text-primary'],
            backgroundColor: theme.color.surface,
            borderColor: theme.color['control-border'],
            borderWidth: 1,
            borderRadius: theme.radius.control,
            minHeight: theme.touchTarget,
            paddingHorizontal: theme.space[3],
            paddingVertical: theme.space[2],
          },
        ]}
      />
    </View>
  );
}

/** Status or error line announced to screen readers. */
export function Notice({ children, tone }: { children: ReactNode; tone: 'error' | 'info' }) {
  const theme = useTheme();
  return (
    <Text
      accessibilityRole={tone === 'error' ? 'alert' : 'text'}
      accessibilityLiveRegion="polite"
      style={[theme.text.body, { color: tone === 'error' ? theme.color.danger : theme.color['text-primary'] }]}
    >
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  surface: { borderWidth: StyleSheet.hairlineWidth },
  button: { alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
});

/** Wrap rather than truncate actions on narrow phones and at larger text sizes. */
export function ActionRow({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: theme.space[1] }}>{children}</View>;
}

export function Choice({ label, title, active = false, disabled = false, onPress }: {
  label: string; title?: string; active?: boolean; disabled?: boolean; onPress: () => void;
}) {
  const t = useTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: active, disabled }}
    disabled={disabled} onPress={onPress} style={({ pressed }) => ({
      justifyContent: 'center', alignItems: 'center', minHeight: t.touchTarget, minWidth: t.touchTarget,
      maxWidth: '100%', paddingHorizontal: t.space[2], paddingVertical: t.space[1], borderRadius: t.radius.control,
      backgroundColor: active || pressed ? t.color['selected-surface'] : t.color.surface,
      borderWidth: 1, borderColor: active ? t.color.primary : t.color.divider,
    })}>
    <Text style={[t.text.meta, { fontWeight: '600', color: disabled ? t.color['text-secondary'] : t.color.primary }]}>{title ?? label}</Text>
  </Pressable>;
}
