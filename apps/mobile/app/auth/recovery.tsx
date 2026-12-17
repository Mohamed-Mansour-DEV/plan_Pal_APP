import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform } from 'react-native';

import { BodyText, Button, Notice, Page, SectionTitle, TextField } from '../../src/components/ui';
import { MIN_NEW_PASSWORD } from '../../src/features/identity/config';
import { useIdentity } from '../../src/features/identity/IdentityProvider';
import { useTheme } from '../../src/theme/useTheme';

/**
 * Target of the verified recovery link https://<link domain>/auth/recovery?code=...
 * on both iOS (universal link) and Android (verified App Link).
 */
export default function RecoveryScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { identity, snapshot } = useIdentity();
  const params = useLocalSearchParams<{ code?: string; error?: string; error_description?: string }>();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const code = params.code;
  const linkError = params.error ?? params.error_description;
  const [exchanging, setExchanging] = useState(Boolean(identity && (code || linkError)));
  useEffect(() => {
    if (!identity || (!code && !linkError)) return;
    let active = true;
    identity
      .completeLink({ code, error: linkError })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : 'This link is invalid or has expired.');
      })
      .finally(() => {
        if (active) setExchanging(false);
      });
    return () => {
      active = false;
    };
  }, [identity, code, linkError]);

  if (exchanging || snapshot.status === 'loading') {
    return (
      <Page testID="screen-recovery-loading">
        <ActivityIndicator accessibilityLabel="Checking your reset link" color={theme.color.primary} />
      </Page>
    );
  }
  // A confirmation link that produced a normal sign-in goes to the app.
  if (snapshot.status === 'signedIn') return <Redirect href="/" />;

  if (!identity || snapshot.status !== 'recovering') {
    return (
      <Page testID="screen-recovery">
        <SectionTitle>Reset link not available</SectionTitle>
        {error ? <Notice tone="error">{error}</Notice> : <BodyText>Open the newest reset link from your email on this device.</BodyText>}
        <Button label="Back to sign in" kind="secondary" onPress={() => router.replace('/sign-in')} />
      </Page>
    );
  }
  const auth = identity;

  async function save() {
    if (busy) return;
    setError('');
    if (password.length < MIN_NEW_PASSWORD) return setError(`Use at least ${MIN_NEW_PASSWORD} characters for your password.`);
    setBusy(true);
    try {
      await auth.updatePassword(password);
      router.replace('/sign-in');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to complete this request. Please try again later.');
    } finally {
      setBusy(false);
      setPassword('');
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Page testID="screen-recovery">
        <SectionTitle>Choose a new password</SectionTitle>
        <TextField
          label="New password"
          nativeID="recovery-password"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="new-password"
          textContentType="newPassword"
          returnKeyType="go"
          onSubmitEditing={() => void save()}
          editable={!busy}
        />
        {error ? <Notice tone="error">{error}</Notice> : null}
        <Button label={busy ? 'Please wait…' : 'Save new password'} disabled={busy} onPress={() => void save()} />
        <Button
          label="Cancel"
          kind="secondary"
          onPress={() => {
            void auth.signOut().then(() => router.replace('/sign-in'));
          }}
        />
      </Page>
    </KeyboardAvoidingView>
  );
}
