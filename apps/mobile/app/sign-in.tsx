import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform } from 'react-native';

import { BodyText, Button, MetaText, Notice, Page, SectionTitle, Surface, TextField } from '../src/components/ui';
import { MIN_NEW_PASSWORD } from '../src/features/identity/config';
import { useIdentity } from '../src/features/identity/IdentityProvider';
import { useTheme } from '../src/theme/useTheme';

type Mode = 'signin' | 'signup' | 'recovery';

const TITLES: Record<Mode, string> = { signin: 'Welcome back', signup: 'Create your account', recovery: 'Reset your password' };
const ACTIONS: Record<Mode, string> = { signin: 'Sign in', signup: 'Create account', recovery: 'Send reset link' };

/**
 * Sign-in, sign-up and recovery request. Also receives the verified
 * email-confirmation link (https://<link domain>/sign-in?code=...).
 */
export default function SignInScreen() {
  const theme = useTheme();
  const { identity, snapshot } = useIdentity();
  const params = useLocalSearchParams<{ code?: string; error?: string; error_description?: string }>();
  const [mode, setMode] = useState<Mode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const linkCode = params.code;
  const linkError = params.error ?? params.error_description;
  useEffect(() => {
    if (!identity || (!linkCode && !linkError)) return;
    let active = true;
    setBusy(true);
    identity
      .completeLink({ code: linkCode, error: linkError })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : 'This link is invalid or has expired.');
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [identity, linkCode, linkError]);

  if (snapshot.status === 'loading') {
    return (
      <Page testID="screen-sign-in-loading">
        <ActivityIndicator accessibilityLabel="Restoring your session" color={theme.color.primary} />
      </Page>
    );
  }

  if (!identity) {
    return (
      <Page testID="screen-sign-in">
        <Surface>
          <SectionTitle>Sign-in is not configured</SectionTitle>
          <BodyText>This build has no identity settings. The project owner supplies them when building the app.</BodyText>
        </Surface>
      </Page>
    );
  }
  const auth = identity;

  function switchMode(next: Mode) {
    setMode(next);
    setPassword('');
    setError('');
    setMessage('');
  }

  async function submit() {
    if (busy) return;
    setError('');
    setMessage('');
    if (!email.trim()) return setError('Enter your email address.');
    if (mode !== 'recovery' && !password) return setError('Enter your password.');
    if (mode === 'signup' && password.length < MIN_NEW_PASSWORD) {
      return setError(`Use at least ${MIN_NEW_PASSWORD} characters for your password.`);
    }
    setBusy(true);
    try {
      if (mode === 'signin') await auth.signIn(email, password);
      else if (mode === 'signup') {
        await auth.signUp(email, password);
        setMessage('Check your email to confirm your account before signing in.');
      } else {
        await auth.requestRecovery(email);
        setMessage('If an account matches this email, you will receive a password reset link.');
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to complete this request. Please try again later.');
    } finally {
      setBusy(false);
      setPassword('');
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Page testID="screen-sign-in">
        <SectionTitle>{TITLES[mode]}</SectionTitle>
        {snapshot.notice ? <Notice tone="info">{snapshot.notice}</Notice> : null}
        <TextField
          label="Email"
          nativeID="sign-in-email"
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          autoComplete="email"
          textContentType="username"
          keyboardType="email-address"
          returnKeyType={mode === 'recovery' ? 'send' : 'next'}
          editable={!busy}
        />
        {mode !== 'recovery' ? (
          <TextField
            label="Password"
            nativeID="sign-in-password"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoCapitalize="none"
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            textContentType={mode === 'signup' ? 'newPassword' : 'password'}
            returnKeyType="go"
            onSubmitEditing={() => void submit()}
            editable={!busy}
          />
        ) : null}
        {mode === 'recovery' && !auth.recoveryAvailable ? (
          <MetaText>Password reset links are not configured for this build yet.</MetaText>
        ) : null}
        {error ? <Notice tone="error">{error}</Notice> : null}
        {message ? <Notice tone="info">{message}</Notice> : null}
        <Button label={busy ? 'Please wait…' : ACTIONS[mode]} disabled={busy} onPress={() => void submit()} />
        {mode === 'signin' ? (
          <>
            <Button label="Forgot password?" kind="secondary" onPress={() => switchMode('recovery')} />
            <Button label="Create an account" kind="secondary" onPress={() => switchMode('signup')} />
          </>
        ) : (
          <Button label="Back to sign in" kind="secondary" onPress={() => switchMode('signin')} />
        )}
      </Page>
    </KeyboardAvoidingView>
  );
}
