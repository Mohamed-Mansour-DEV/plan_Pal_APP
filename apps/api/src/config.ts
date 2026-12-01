import { isIP } from 'node:net';

export type ApiConfig = Readonly<{
  environment: 'development' | 'test' | 'production';
  host: string;
  port: number;
  databaseUrl: string;
}>;

export class ConfigurationError extends Error {
  constructor(fields: string[]) {
    // Report names only. Never interpolate supplied environment values or credentials.
    super(`Invalid environment configuration: ${fields.join(', ')}.`);
    this.name = 'ConfigurationError';
  }
}

export function readApiConfig(env: Readonly<Record<string, string | undefined>>): ApiConfig {
  const errors: string[] = [];
  const environment = env.NODE_ENV;
  const host = env.API_HOST;
  const portText = env.API_PORT;
  const databaseUrl = env.DATABASE_URL;
  if (!['development', 'test', 'production'].includes(environment ?? '')) errors.push('NODE_ENV');
  if (!host || (isIP(host) === 0 && !/^[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?$/.test(host))) errors.push('API_HOST');
  if (!portText || !/^\d+$/.test(portText) || Number(portText) < 1 || Number(portText) > 65535) errors.push('API_PORT');
  try {
    const parsed = new URL(databaseUrl ?? '');
    if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || !parsed.hostname || parsed.pathname === '/') {
      errors.push('DATABASE_URL');
    }
  } catch {
    errors.push('DATABASE_URL');
  }
  if (errors.length) throw new ConfigurationError(errors);
  return Object.freeze({
    environment: environment as ApiConfig['environment'],
    host: host as string,
    port: Number(portText),
    databaseUrl: databaseUrl as string,
  });
}
