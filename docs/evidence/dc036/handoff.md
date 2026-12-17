# DC-036 — Native identity and recovery

Owner B implementation by one session. Reviewer A. Dependencies DC-003 and DC-035 at base `19beca25d15b24e8814e6680f00aabbe11757106` (branch `arda-dc-035`). The tested revision, changed paths and command results are in [verification.json](verification.json). Local paths in logs are replaced with `<repo>`.

## Behavior

`apps/mobile/src/features/identity` is the native identity adapter. It uses the same Supabase Auth project, email/password flow, PKCE and `@supabase/supabase-js` 2.119.0 as the web companion (DC-003). Screens never call the SDK directly: `NativeIdentity` wraps it, and `AuthEvents` and `AccountSession` follow the web rules.

- **Secure storage.** The session, PKCE verifiers and a recovery marker are stored only through `expo-secure-store` (iOS Keychain, Android Keystore). Items use `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`: they stay on this device, and token refresh still works after the first unlock. The adapter refuses any key it does not own. The `expo-secure-store` config plugin excludes these items from Android backups.
- **Refresh and expiry.** Tokens refresh only while the app is in the foreground (`AppState`, Supabase's React Native guidance). On cold launch the stored session is read, supabase-js refreshes an expired access token, and `GET /api/v1/identity/session` confirms it. If the refresh is rejected, the session is removed. Any API 401 (expired, revoked or deleted account) signs out and clears local data. The app checks again whenever it returns to the foreground.
- **Logout and account switching.** Settings shows the signed-in email, **Sign out** and **Switch account**. Both clear local data first, without waiting for the network: the screen, the account cache, in-flight requests and every secure item. Then supabase-js asks the server to revoke the session (`scope: local`). Cache entries are tagged with their owner and returned only to that owner. A late response from the previous account is discarded (request epoch).
- **Recovery.** Reset and confirmation emails link to `https://<PLAN_PAL_LINK_DOMAIN>/auth/recovery` and `/sign-in`, the same paths as the web companion. The app never uses the `planpal://` scheme for these links. When the domain is set, `app.config.ts` adds `applinks:<domain>` on iOS and an `autoVerify` intent filter for those two paths on Android. The recovery link opens `app/auth/recovery`, which exchanges the PKCE code. A recovery session can only set a new password: it cannot open app screens and never calls the API. After the new password is saved, the app signs out. If the app closes mid-recovery, the session is not restored. Invalid, expired, replayed and provider-error links are refused with one generic message.
- **Gate.** `app/_layout.tsx` uses `Stack.Protected`: tabs, task entry and settings need a confirmed session; sign-in is for signed-out users. Without owner identity settings the app shows "Sign-in is not configured" and does not guess a project.
- **API.** `SupabaseIdentity.revokeAllSessions(token)` (`SessionRevoker`) calls Supabase `POST /auth/v1/logout?scope=global` for account deletion. That removes every `auth.sessions` row of the account. The existing per-request `planpal_session_active()` check then rejects the account's other phones and browsers at once, even with unexpired JWTs. Anything but 200/204 throws `IdentityError`, so deletion must stop. Native requests send no `Origin` header and pass the boundary unchanged.

No product rule, API route or contract, schema, migration or visual token changed. Form fields and notices use DC-004 tokens (`danger`, `control-border`, touch target). The new-password minimum stays 12 characters, as on web.

## Verification

| Check | Result |
| --- | --- |
| Root `lint`, `typecheck`, `test`, `build` | Pass. Test files 31 passed, 1 skipped (32). Tests 554 passed, 3 skipped (557). |
| `npm run test:identity` | 6 files, 72 tests passed, including the new `tests/identity/revocation.test.mjs` (4). |
| `npm run test:identity:db` | 1 file, 35 tests passed against the local PostgreSQL. |
| `npm run mobile:install` | Clean `npm ci` of the mobile lockfile, 1105 packages. |
| `npm run typecheck:mobile` | Pass under the strict flags. |
| Mobile Jest, iOS and Android presets | 16 suites. 113 passed, 3 skipped (116). See [mobile-test-results.json](logs/mobile-test-results.json). |
| `expo install --check` | Dependencies are up to date for SDK 58. |
| expo-doctor 1.21.9 | 20/20 checks passed. |
| `expo export` for iOS and Android | Hermes bundles built for both platforms, 3.3 MB each. |
| `verify:mobile:native` on Windows | Android prebuild twice gives the same 36 files and SHA-256. Fingerprint unchanged. |
| `verify-native-build.mjs` in a `node:24` Linux container | Android (same SHA-256 as Windows) and iOS (18 files) are each identical across two clean prebuilds. With the synthetic `PLAN_PAL_LINK_DOMAIN=links.example.test`, the Android manifest has one `autoVerify` filter for `/auth/recovery` and `/sign-in`, the iOS entitlements have `applinks:links.example.test`, and the secure-store backup rules are present. See [the log](logs/mobile-verify-native-linux.log) and [script](logs/container-verify.sh). |

Mobile tests added, counted per preset (iOS + Android): config 4+4, storage 4+4, identity 15+15, supabase 5+5, identity-navigation 11+11. The DC-035 navigation tests start signed in through the real adapter with Supabase mocked; their assertions are unchanged.

## Acceptance mapping

| Acceptance item | Proof |
| --- | --- |
| Cold launch restores valid session | `supabase.test.ts`: real supabase-js reads the secure store and opens with no sign-in; an expired access token is refreshed first. `identity.test.ts` and `identity-navigation.test.tsx`: cold launch opens Today and calls the API with the stored token. |
| Expired session cannot access API | `supabase.test.ts`: a rejected refresh removes the session with no API call. `identity.test.ts`: after a 401, the next request fails locally without a network call. `identity-navigation.test.tsx`: a rejected stored session returns to sign-in with the expiry message and an empty store. `revocation.test.mjs`: revoked sessions get 401 even with unexpired JWTs. |
| Recovery link routes correctly on both OSs | `identity-navigation.test.tsx` under both presets: `/auth/recovery?code=…` opens "Choose a new password", saves, and returns to sign-in. Replayed or invalid links are refused, and a recovery session cannot open Today. `supabase.test.ts`: the PKCE verifier is stored securely, and the `redirect_to` is the HTTPS link. `config.test.ts` and the container prebuild: iOS `applinks:` and the Android `autoVerify` filter. Real device link verification is owner-blocked. |
| Logout clears cached sensitive data | `identity.test.ts`, `supabase.test.ts` and `identity-navigation.test.tsx`: cache, secure store (session, verifiers, user, marker) and API access are cleared, also when the server is offline. Late SDK events cannot restore the session. |
| Foreign account data never appears | `identity.test.ts`: on an account switch, an in-flight response from account A is rejected, and A's cache is unreadable and cannot be written for B. A user change without logout also clears the cache. `identity-navigation.test.tsx`: Switch account, then sign in as B. |
| Server-side deletion session revocation | `revocation.test.mjs`: global sign-out sends the token and publishable key, every session is then rejected, and provider errors or outages fail closed. |

## Owner-blocked and not run

- **Supabase project.** Supply `PLAN_PAL_SUPABASE_URL`, `PLAN_PAL_SUPABASE_PUBLISHABLE_KEY` and `PLAN_PAL_API_URL` at build time. Allow `https://<domain>/auth/recovery` and `https://<domain>/sign-in` as Supabase redirect URLs. No real sign-in, email or refresh ran: the SDK and HTTP are simulated.
- **Verified link domain.** Set `PLAN_PAL_LINK_DOMAIN`. Serve `/.well-known/apple-app-site-association` with the real Apple team ID and bundle ID. Serve `/.well-known/assetlinks.json` with the real package name and signing-certificate SHA-256. Templates are in `apps/mobile/README.md`. Until then, the app offers no password reset, and sign-up confirmation emails use the Supabase project's default Site URL.
- **Devices.** No physical iPhone or Android phone was used to test cold launch with Keychain/Keystore, link verification (`adb shell pm get-app-links`) or opening a reset email on each OS. Native compilation (Gradle, Xcode) and EAS builds are still blocked as in DC-035.
- **Account deletion.** The in-app and public deletion endpoints belong to the deletion ticket. DC-036 adds the revocation primitive and its tests only. The public email/token path has no user token, so it needs an admin-side revocation there.
- **CI.** Not run; the branch was not pushed.

## Decisions for shared review

- The adapter uses supabase-js on device, as the web does, and not a custom token client. `react-native-url-polyfill` 4.0.0 gives supabase-js a full WHATWG `URL` on React Native. It is pure JavaScript, has no dependencies and is not an Expo SDK module, so `expo install --check` does not track it.
- Values are not split into chunks for `expo-secure-store`. Its SDK 58 API documents no size limit. Check session size on a physical Android device.
- Link paths reuse the web routes (`/auth/recovery`, `/sign-in`), so a phone without the app falls back to the web flow. PKCE codes only work on the device that started the request.
- Recovery sessions are treated as signed out for the app and the API until the new password is saved. Cancelling signs out.
- Deep links to app screens opened while signed out land on Today after sign-in. The original target is not kept (not in scope).
- `revokeAllSessions` uses the deleting user's token and the publishable key, not a service-role key, so the API holds no admin credential. The deletion ticket should confirm this order: verify, revoke, then erase.

## Dependencies added (apps/mobile only, exact)

Runtime: expo-secure-store 58.0.4 (SDK 58 bundled version, via `npx expo install`), @supabase/supabase-js 2.119.0 (same as `apps/web`), react-native-url-polyfill 4.0.0.

No development dependencies were added. The root `package-lock.json` is unchanged. `docs/architecture/version-manifest.md` records the additions.
