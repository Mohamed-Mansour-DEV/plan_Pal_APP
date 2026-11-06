import { createApp } from './app.js';
import { ConfigurationError, readApiConfig } from './config.js';
import { PostgresDatabase } from './database.js';

async function main() {
  const config = readApiConfig(process.env);
  const app = createApp({ database: new PostgresDatabase(config.databaseUrl) });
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
