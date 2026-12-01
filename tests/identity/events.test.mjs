import { expect, it, vi } from 'vitest';
import { AuthEvents } from '../../apps/web/src/features/identity/events.ts';
const session = { user: { id: 'synthetic-account' }, access_token: 'synthetic-token' };

it('delivers a recovery callback that completed before the screen mounted', () => {
  const events = new AuthEvents();
  events.accept('PASSWORD_RECOVERY', session);
  events.accept('TOKEN_REFRESHED', session);
  const screen = vi.fn();
  events.subscribe(screen);
  expect(screen).toHaveBeenLastCalledWith(session, true);
});
it('does not retain a recovered account after logout or a different sign-in', () => {
  const events = new AuthEvents(); const screen = vi.fn(); events.subscribe(screen);
  events.accept('PASSWORD_RECOVERY', session); events.accept('SIGNED_OUT', null);
  expect(screen).toHaveBeenLastCalledWith(null, false);
  const next = { ...session, user: { id: 'other-account' } };
  events.accept('SIGNED_IN', next); expect(screen).toHaveBeenLastCalledWith(next, false);
});
it('unsubscribes unmounted screens and initializes a remounted screen safely', () => {
  const events = new AuthEvents(); const old = vi.fn(); const unsubscribe = events.subscribe(old);
  unsubscribe(); events.accept('SIGNED_IN', session);
  expect(old).toHaveBeenCalledTimes(1);
  const current = vi.fn(); events.subscribe(current); expect(current).toHaveBeenLastCalledWith(session, false);
});

it('keeps remounted screens signed out despite late provider events', () => {
  const events = new AuthEvents(); events.accept('SIGNED_IN', session); events.signOut();
  events.accept('TOKEN_REFRESHED', session);
  const remounted = vi.fn(); events.subscribe(remounted);
  expect(remounted).toHaveBeenLastCalledWith(null, false);
  events.allowSignIn(); events.accept('SIGNED_IN', session);
  expect(remounted).toHaveBeenLastCalledWith(session, false);
});
