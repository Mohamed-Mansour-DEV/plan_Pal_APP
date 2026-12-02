import pg from 'pg';

const { Client } = pg;

export class DatabaseConfigurationError extends Error {
  constructor() {
    super('Missing or invalid environment configuration: DATABASE_URL.');
    this.name = 'DatabaseConfigurationError';
  }
}

export function readDatabaseUrl(env = process.env) {
  const value = env.DATABASE_URL?.trim();
  if (!value) throw new DatabaseConfigurationError();

  try {
    const parsed = new URL(value);
    if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || !parsed.hostname || parsed.pathname === '/') {
      throw new DatabaseConfigurationError();
    }
  } catch (error) {
    if (error instanceof DatabaseConfigurationError) throw error;
    throw new DatabaseConfigurationError();
  }

  return value;
}

export function createDatabaseClient() {
  return new Client({
    connectionString: readDatabaseUrl(),
    connectionTimeoutMillis: 5000,
    application_name: 'planpal-db-tooling',
  });
}

export function reportDatabaseFailure(operation, error) {
  const detail = error instanceof DatabaseConfigurationError ? ` ${error.message}` : '';
  process.stderr.write(`${operation} failed.${detail}\n`);
}
