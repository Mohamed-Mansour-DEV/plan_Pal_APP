import { createApp } from './app.js';
import { ConfigurationError, readApiConfig } from './config.js';
import { PostgresDatabase } from './database.js';
import { identityConfig, SupabaseIdentity } from './modules/identity/auth.js';
import { readAllowedOrigins } from './modules/identity/origins.js';

async function main() {
  const config = readApiConfig(process.env);
  const identity = identityConfig(process.env);
  const app = createApp({ database: new PostgresDatabase(config.databaseUrl),
    ...(identity ? { identity: new SupabaseIdentity(identity) } : {}),
    allowedOrigins: readAllowedOrigins(process.env.ALLOWED_ORIGINS),
  });
  const stop = () => { void app.close().catch(() => { process.exitCode = 1; }); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  await app.listen({ host: config.host, port: config.port });
  process.stdout.write('Plan Pal API started.\n');
}

void main().catch((error: unknown) => {
  process.stderr.write(error instanceof ConfigurationError ? `${error.message}\n` : 'API startup failed.\n');
  process.exitCode = 1;
});
