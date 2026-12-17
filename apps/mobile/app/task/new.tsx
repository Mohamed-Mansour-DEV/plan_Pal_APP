import { useRouter } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, MetaText } from '../../src/components/ui';
import { useTheme } from '../../src/theme/useTheme';

/**
 * Task entry sheet. It proves keyboard avoidance and safe-area handling for
 * the native forms that DC-037 connects to the API. Saving is disabled and
 * labelled as such: this build does not pretend to store a task.
 */
export default function NewTaskScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');

  const inputStyle = [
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
  ];
  const labelStyle = [theme.text.meta, { color: theme.color['text-secondary'], fontWeight: '600' as const }];

  return (
    <KeyboardAvoidingView
      testID="screen-new-task"
      style={{ flex: 1, backgroundColor: theme.color.canvas }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          padding: theme.space[3],
          paddingLeft: theme.space[3] + insets.left,
          paddingRight: theme.space[3] + insets.right,
          paddingBottom: theme.space[5] + insets.bottom,
          gap: theme.space[3],
        }}
      >
        <View style={{ gap: theme.space[1] }}>
          <Text style={labelStyle} nativeID="task-title-label">
            Title
          </Text>
          <TextInput
            accessibilityLabelledBy="task-title-label"
            accessibilityLabel="Title"
            autoFocus
            value={title}
            onChangeText={setTitle}
            placeholder="What needs doing?"
            placeholderTextColor={theme.color['text-secondary']}
            returnKeyType="next"
            style={inputStyle}
          />
        </View>
        <View style={{ gap: theme.space[1] }}>
          <Text style={labelStyle} nativeID="task-notes-label">
            Notes
          </Text>
          <TextInput
            accessibilityLabelledBy="task-notes-label"
            accessibilityLabel="Notes"
            value={notes}
            onChangeText={setNotes}
            multiline
            placeholderTextColor={theme.color['text-secondary']}
            style={[inputStyle, { minHeight: theme.touchTarget * 2, textAlignVertical: 'top' }]}
          />
        </View>
        <MetaText>Saving tasks is not available in this development build yet.</MetaText>
        <Button label="Add task" disabled onPress={() => undefined} />
        <Button label="Cancel" kind="secondary" onPress={() => router.back()} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
