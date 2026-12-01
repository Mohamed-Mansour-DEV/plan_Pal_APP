// Interactive, loopback-only live-auth verification harness. It uses the real
// API/verifier/database and keeps a verified token only in process memory.
// No passwords, access tokens, refresh tokens or account IDs are printed/saved.
import readline from 'node:readline';
import { decodeJwt } from 'jose';
import { createApp } from '../../apps/api/src/app.ts';
import { readApiConfig } from '../../apps/api/src/config.ts';
import { PostgresDatabase } from '../../apps/api/src/database.ts';
import { identityConfig, IdentityError, SupabaseIdentity } from '../../apps/api/src/modules/identity/auth.ts';
import { readAllowedOrigins } from '../../apps/api/src/modules/identity/origins.ts';

const config = readApiConfig(process.env);
if (config.environment !== 'development' || config.host !== '127.0.0.1') throw new Error('Loopback development configuration required.');
const provider = identityConfig(process.env);
if (!provider) throw new Error('Configured Supabase project required.');
const verifier = new SupabaseIdentity(provider);
let captured;
let successes = 0;
const app = createApp({ database: new PostgresDatabase(config.databaseUrl), allowedOrigins: readAllowedOrigins(process.env.ALLOWED_ORIGINS),
  identity: { async verify(token) { const identity = await verifier.verify(token); captured = token; successes++; return identity; } },
});
await app.listen({ host: config.host, port: config.port });
console.log('Live identity harness started. Commands: status, replay, stop. Tokens stay in memory.');
const input = readline.createInterface({ input: process.stdin });
input.on('line', async line => {
  try {
    if (line.trim() === 'status') console.log(JSON.stringify({ verifiedRequests: successes, capturedVerifiedToken: Boolean(captured) }));
    if (line.trim() === 'replay') {
      if (!captured) { console.log(JSON.stringify({ replayAttempted: false })); return; }
      const tokenStillUnexpired = Number(decodeJwt(captured).exp) > Date.now()/1000;
      try { await verifier.verify(captured); console.log(JSON.stringify({ tokenStillUnexpired, revokedTokenRejected: false })); }
      catch (error) { console.log(JSON.stringify({ tokenStillUnexpired, revokedTokenRejected: error instanceof IdentityError && !error.unavailable, providerUnavailable: error instanceof IdentityError && error.unavailable })); }
    }
    if (line.trim() === 'stop') { captured = undefined; await app.close(); input.close(); }
  } catch { console.log('Live check failed; sensitive details suppressed.'); }
});
async function stop() { captured = undefined; await app.close(); input.close(); }
process.once('SIGINT', () => { void stop(); });
process.once('SIGTERM', () => { void stop(); });
