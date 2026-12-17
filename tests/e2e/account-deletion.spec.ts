import { expect, test, type Page } from '@playwright/test';

// DC-040 browser checks. The API answers are route stubs; the real lifecycle
// (revocation, provider deletion, erasure, tombstones) runs against PostgreSQL in tests/deletion-db.
const owner = '10000000-0000-4000-8000-000000000040';
const receipt = { receipt_id: '30000000-0000-4000-8000-000000000040', state: 'completed', requested_at: '2026-12-16T10:00:00.000Z', completed_at: '2026-12-16T10:00:02.000Z' };
const json = (status: number, body: unknown) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function signedIn(page: Page) {
  await page.addInitScript(({ owner }) => {
    if (sessionStorage.getItem('dc040-fixture-initialized')) return;
    sessionStorage.setItem('dc040-fixture-initialized', 'true');
    const token = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' })) + '.' + btoa(JSON.stringify({ sub: owner, exp: Math.floor(Date.now() / 1000) + 3600 })) + '.test-signature';
    sessionStorage.setItem('planpal.auth', JSON.stringify({ access_token: token, refresh_token: 'browser-test-refresh', token_type: 'bearer',
      expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: owner, email: 'delete@example.test', aud: 'authenticated', role: 'authenticated' } }));
  }, { owner });
}

test('public request answers the same for every email and never needs a session', async ({ page }) => {
  const bodies: unknown[] = [];
  await page.route('**/api/v1/account/deletion-requests', async route => {
    expect(route.request().headers().authorization).toBeUndefined();
    bodies.push(route.request().postDataJSON());
    await route.fulfill(json(202, { message: 'If the request is eligible, verification instructions will be sent.' }));
  });
  await page.goto('/sign-in');
  await page.getByRole('link', { name: 'Delete an account' }).click();
  await expect(page).toHaveURL(/\/delete-account$/);
  await expect(page.getByRole('heading', { name: 'Delete your account' })).toBeVisible();
  await expect(page.getByText('If a backup is ever restored, the deletion is applied again')).toBeVisible();
  await page.getByLabel('Account email address').fill('someone@example.test');
  await page.getByRole('button', { name: 'Email me a confirmation link' }).click();
  await expect(page.getByRole('status')).toContainText('If the request is eligible, verification instructions will be sent.');
  expect(bodies).toEqual([{ email: 'someone@example.test' }]);
});

test('public request shows the rate limit and outage without detail', async ({ page }) => {
  let status = 429;
  await page.route('**/api/v1/account/deletion-requests', route => route.fulfill(json(status, { error: { code: 'X', message: 'x', requestId: 'r' } })));
  await page.goto('/delete-account');
  await page.getByLabel('Account email address').fill('someone@example.test');
  await page.getByRole('button', { name: 'Email me a confirmation link' }).click();
  await expect(page.getByRole('alert')).toHaveText('Too many requests. Wait a few minutes and try again.');
  status = 503;
  await page.getByRole('button', { name: 'Email me a confirmation link' }).click();
  await expect(page.getByRole('alert')).toHaveText('Account deletion is unavailable right now. Try again later.');
});

test('confirmation link removes its token from the address bar and replays with one key', async ({ page }) => {
  const bodies: { verification_token: string; idempotency_key: string }[] = [];
  let first = true;
  await page.route('**/api/v1/account/deletion-requests/verify', async route => {
    bodies.push(route.request().postDataJSON());
    // The first attempt fails in transit; the retry must reuse the same idempotency key.
    if (first) { first = false; await route.fulfill(json(503, { error: { code: 'PROVIDER_UNAVAILABLE', message: 'x', requestId: 'r' } })); return; }
    await route.fulfill(json(202, receipt));
  });
  await page.goto('/delete-account/confirm#token=emailed-verify-token');
  await expect(page).toHaveURL(/\/delete-account\/confirm$/);
  await page.getByRole('button', { name: 'Permanently delete my account' }).click();
  await expect(page.getByRole('alert')).toHaveText('Account deletion is unavailable right now. Try again later.');
  await page.getByRole('button', { name: 'Permanently delete my account' }).click();
  await expect(page.getByRole('heading', { name: 'Your account was deleted' })).toBeVisible();
  await expect(page.getByText(receipt.receipt_id)).toBeVisible();
  expect(bodies).toHaveLength(2);
  expect(bodies[0]!.verification_token).toBe('emailed-verify-token');
  expect(bodies[1]).toEqual(bodies[0]);
});

test('confirmation without a token or with a used link explains what to do', async ({ page }) => {
  await page.goto('/delete-account/confirm');
  await expect(page.getByRole('alert')).toContainText('This link is invalid or has expired.');
  await expect(page.getByRole('button', { name: 'Permanently delete my account' })).toHaveCount(0);
  await page.route('**/api/v1/account/deletion-requests/verify', route => route.fulfill(json(409, { error: { code: 'IDEMPOTENCY_KEY_REUSED', message: 'x', requestId: 'r' } })));
  // A hash-only change does not reload the page; start a fresh document.
  await page.goto('about:blank');
  await page.goto('/delete-account/confirm#token=used-token');
  await page.getByRole('button', { name: 'Permanently delete my account' }).click();
  await expect(page.getByRole('alert')).toContainText('This link was already used.');
});

test('receipt page reads status with the receipt-scoped token only', async ({ page }) => {
  await page.route(`**/api/v1/account/deletion-requests/${receipt.receipt_id}`, async route => {
    expect(route.request().headers().authorization).toBe('Bearer receipt-token');
    await route.fulfill(json(200, { ...receipt, state: 'processing', completed_at: null }));
  });
  await page.goto(`/delete-account/receipt?id=${receipt.receipt_id}#token=receipt-token`);
  await expect(page.getByText('Deletion is in progress. Your account can no longer be used.')).toBeVisible();
  await expect(page).not.toHaveURL(/token/);
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
});

test('in-app deletion needs a fresh password sign-in, then signs this browser out', async ({ page }) => {
  await signedIn(page);
  const profile = { owner_id: owner, version: 1, context_version: 1, timezone: 'UTC', planning_gap_minutes: 10, goals: [], responsibilities: [] };
  await page.route('**/api/v1/me', route => route.fulfill(json(200, profile)));
  const proofs: string[] = [];
  await page.route('https://dc007-auth.example.test/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password') {
      const { password } = route.request().postDataJSON() as { password: string };
      if (password !== 'correct horse battery') { await route.fulfill(json(400, { error: 'invalid_grant', error_description: 'Invalid login credentials' })); return; }
      await route.fulfill(json(200, { access_token: 'fresh-proof-token', refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { id: owner, email: 'delete@example.test', aud: 'authenticated', role: 'authenticated' } }));
      return;
    }
    await route.fulfill(json(200, {}));
  });
  await page.route('**/api/v1/account/deletion', async route => {
    const body = route.request().postDataJSON() as { reauthentication_token: string; idempotency_key: string };
    proofs.push(body.reauthentication_token);
    expect(route.request().headers().authorization).toMatch(/^Bearer /);
    expect(body.idempotency_key).toMatch(/^[A-Za-z0-9._:-]+$/);
    await route.fulfill(json(202, receipt));
  });
  await page.goto('/account');
  await page.getByRole('button', { name: 'Delete account…' }).click();
  const submit = page.getByRole('button', { name: 'Permanently delete account' });
  await expect(submit).toBeDisabled();
  await page.getByLabel('Enter your password to confirm it is you').fill('wrong password');
  await page.getByLabel('I understand this permanently deletes my account and data').check();
  await submit.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Nothing was deleted' })).toHaveText('Your password could not be confirmed. Nothing was deleted.');
  expect(proofs).toHaveLength(0);
  await page.getByLabel('Enter your password to confirm it is you').fill('correct horse battery');
  await submit.click();
  await expect(page).toHaveURL(/\/account-deleted$/);
  await expect(page.getByRole('heading', { name: 'Your account was deleted' })).toBeVisible();
  expect(proofs).toEqual(['fresh-proof-token']);
  expect(await page.evaluate(() => sessionStorage.getItem('planpal.auth'))).toBeNull();
});
