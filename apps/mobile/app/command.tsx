import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable } from 'react-native';

import { OfflineBanner } from '../src/components/Offline';
import { BodyText, Button, MetaText, Notice, Page, SectionTitle, Surface, TextField } from '../src/components/ui';
import { describeError } from '../src/features/api/errors';
import type { CommandDraft } from '../src/features/api/types';
import { useApi } from '../src/features/api/useApi';
import { describePayload, intentLabel, resultMessage } from '../src/features/command/describe';
import { useConnection } from '../src/features/offline/connection';
import { newIdempotencyKey } from '../src/features/planner/time';
import { parseTitle } from '../src/features/tasks/form';
import { useTheme } from '../src/theme/useTheme';

function deviceTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** Type a command, check what was understood, then confirm. Nothing changes until Confirm. */
export default function CommandScreen() {
  const api = useApi();
  const { online } = useConnection();
  const router = useRouter();
  const theme = useTheme();
  const [text, setText] = useState('');
  const [draft, setDraft] = useState<CommandDraft | null>(null);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const keyRef = useRef(newIdempotencyKey());

  function adopt(next: CommandDraft) {
    setDraft(next);
    const nextTitle = next.intent === 'create_task' && next.payload && typeof next.payload['title'] === 'string' ? next.payload['title'] : '';
    setTitle(nextTitle);
  }

  async function guard(action: () => Promise<void>) {
    if (!api || busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setBusy(false);
    }
  }

  const interpret = () =>
    guard(async () => {
      if (!api) return;
      const trimmed = text.trim();
      if (trimmed === '') {
        setError('Type what you want to do.');
        return;
      }
      setDone(null);
      keyRef.current = newIdempotencyKey();
      adopt(await api.interpretCommand(trimmed, deviceTimezone()));
    });

  const choose = (taskId: string) =>
    guard(async () => {
      if (!api || !draft) return;
      adopt(await api.patchCommand(draft, { selected_task_id: taskId }));
    });

  const confirm = () =>
    guard(async () => {
      if (!api || !draft) return;
      let current = draft;
      const original = draft.payload && typeof draft.payload['title'] === 'string' ? draft.payload['title'] : '';
      if (draft.intent === 'create_task' && draft.payload && title !== original) {
        const parsed = parseTitle(title);
        if (!parsed.ok) {
          setError(parsed.message);
          return;
        }
        current = await api.patchCommand(draft, { edited_payload: { ...draft.payload, title: parsed.value } });
        setDraft(current);
      }
      const result = await api.confirmCommand(current, keyRef.current);
      setDone(resultMessage(result));
      setDraft(null);
      setText('');
    });

  function discard() {
    setDraft(null);
    setError(null);
  }

  const lines = draft ? describePayload(draft) : [];
  const canConfirm = draft !== null && draft.payload !== null && !busy && online;

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Page testID="screen-command">
        <OfflineBanner>Commands need a connection. Nothing is sent or interpreted while you are offline.</OfflineBanner>
        {draft === null ? (
          <>
            <SectionTitle>What do you want to do?</SectionTitle>
            <TextField
              label="Command"
              nativeID="command-text"
              value={text}
              onChangeText={setText}
              autoCapitalize="sentences"
              returnKeyType="go"
              onSubmitEditing={() => void interpret()}
              editable={!busy}
            />
            <MetaText>For example: Add a task to submit the assignment tomorrow.</MetaText>
            {error ? <Notice tone="error">{error}</Notice> : null}
            {done ? <Notice tone="info">{done}</Notice> : null}
            <Button label="Interpret command" onPress={() => void interpret()} disabled={busy || !api || !online || text.trim() === ''} />
            <Button label="Close" kind="secondary" onPress={() => router.back()} />
          </>
        ) : (
          <>
            <Surface>
              <SectionTitle>{intentLabel(draft.intent)}</SectionTitle>
              <MetaText>Nothing changes until you confirm.</MetaText>
              {lines.map((line) => (
                <BodyText key={line}>{line}</BodyText>
              ))}
              {draft.payload === null ? <BodyText>I need a bit more detail.</BodyText> : null}
            </Surface>

            {draft.clarification_questions.map((question) => (
              <Notice key={question.id} tone="info">
                {question.question}
              </Notice>
            ))}

            {draft.candidates.length > 0 && draft.payload === null ? (
              <>
                <SectionTitle>Which task?</SectionTitle>
                {draft.candidates.map((candidate) => (
                  <Pressable
                    key={candidate.task_id}
                    accessibilityRole="button"
                    accessibilityLabel={candidate.title}
                    accessibilityHint="Uses this task"
                    disabled={busy || !online}
                    onPress={() => void choose(candidate.task_id)}
                    style={{ minHeight: theme.touchTarget, justifyContent: 'center' }}
                  >
                    <BodyText>{candidate.title}</BodyText>
                  </Pressable>
                ))}
              </>
            ) : null}

            {draft.intent === 'create_task' && draft.payload ? (
              <TextField label="Title" nativeID="command-title" value={title} onChangeText={setTitle} editable={!busy} />
            ) : null}

            {error ? <Notice tone="error">{error}</Notice> : null}
            <Button label="Confirm" onPress={() => void confirm()} disabled={!canConfirm} />
            <Button label="Change command" kind="secondary" onPress={discard} disabled={busy} />
          </>
        )}
      </Page>
    </KeyboardAvoidingView>
  );
}
