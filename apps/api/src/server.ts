import { createApp } from './app.js';
import { every, samplePool, sampleQueue } from './observability/gauges.js';
import { configureLogging, installCrashReporter } from './observability/log.js';
import { observedFetch } from './observability/provider.js';
import { ConfigurationError, readApiConfig } from './config.js';
import { PostgresDatabase } from './database.js';
import { identityConfig, SupabaseIdentity } from './modules/identity/auth.js';
import { readAllowedOrigins } from './modules/identity/origins.js';
import OpenAI from 'openai';
import { transcriptionConfig } from './modules/transcription/config.js';
import { createOpenAITranscriber } from './modules/transcription/provider.js';
import { classificationJobsConfig } from './modules/jobs/config.js';
import { commandsConfig } from './modules/commands/config.js';
import { createOpenAIInterpreter } from './modules/commands/provider.js';

async function main() {
  configureLogging({ service: 'api' });
  installCrashReporter();
  const config = readApiConfig(process.env);
  const identity = identityConfig(process.env);
  const voice = transcriptionConfig(process.env); // DC-020: undefined (off) unless TRANSCRIPTION_ENABLED=true
  const commands = commandsConfig(process.env); // DC-021: undefined (off) unless COMMANDS_ENABLED=true
  const classification = classificationJobsConfig(process.env); // DC-045: undefined (off) unless CLASSIFICATION_ENABLED=true
  const database = new PostgresDatabase(config.databaseUrl);
  const app = createApp({ database,
    ...(identity ? { identity: new SupabaseIdentity(identity) } : {}),
    allowedOrigins: readAllowedOrigins(process.env.ALLOWED_ORIGINS),
    ...(voice ? { transcription: {
      provider: createOpenAITranscriber(new OpenAI({ apiKey: voice.apiKey, maxRetries: 0, fetch: observedFetch('transcription') })),
      model: voice.model, allowedOwners: voice.allowedOwners,
    } } : {}),
    ...(classification ? { classification } : {}),
    ...(commands ? { commands: {
      provider: createOpenAIInterpreter(new OpenAI({ apiKey: commands.apiKey, maxRetries: 0, fetch: observedFetch('commands') })),
      model: commands.model, allowedOwners: commands.allowedOwners,
    } } : {}),
  });
  const stop = () => { void app.close().catch(() => { process.exitCode = 1; }); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  await app.listen({ host: config.host, port: config.port });
  process.stdout.write('Plan Pal API started.\n');
  // DC-047: sampled by the API so queue lag stays visible even when every worker is down.
  every(async () => { samplePool(database); await sampleQueue(database); });
}

void main().catch((error: unknown) => {
  process.stderr.write(error instanceof ConfigurationError ? `${error.message}\n` : 'API startup failed.\n');
  process.exitCode = 1;
});
