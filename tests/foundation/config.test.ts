import { describe, expect, it } from 'vitest';
import { ConfigurationError, readApiConfig } from '../../apps/api/src/config.js';

const valid = {
  NODE_ENV: 'test',
  API_HOST: '127.0.0.1',
  API_PORT: '3001',
  DATABASE_URL: 'postgresql://planpal:local-only@127.0.0.1:5432/planpal',
};

describe('environment configuration boundary', () => {
  it('accepts the documented development configuration', () => {
    expect(readApiConfig(valid)).toEqual({
      environment: 'test',
      host: '127.0.0.1',
      port: 3001,
      databaseUrl: valid.DATABASE_URL,
    });
  });
  it('rejects every missing required field using its name only', () => {
    for (const field of ['NODE_ENV', 'API_HOST', 'API_PORT', 'DATABASE_URL']) {
      expect(() => readApiConfig({ ...valid, [field]: undefined })).toThrow(field);
    }
  });
  for (const port of ['0', '65536', '-1', '3.5', '3001x', '']) {
    it(`rejects invalid API_PORT ${JSON.stringify(port)}`, () => {
      expect(() => readApiConfig({ ...valid, API_PORT: port })).toThrow(ConfigurationError);
    });
  }
  it('does not echo malformed values or unrelated secrets', () => {
    const sentinel = 'synthetic-secret-must-not-appear';
    try {
      readApiConfig({ ...valid, API_PORT: sentinel, NODE_ENV: sentinel, OPENAI_API_KEY: sentinel });
      expect.unreachable('Invalid configuration must fail.');
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigurationError);
      expect(String(error)).not.toContain(sentinel);
    }
  });
  it('rejects malformed host input without interpolating it', () => {
    expect(() => readApiConfig({ ...valid, API_HOST: 'https://host.invalid/private-token' })).toThrow('API_HOST');
  });
  it('rejects malformed database URLs without interpolating them', () => {
    const sentinel = 'synthetic-private-database-value';
    expect(() => readApiConfig({ ...valid, DATABASE_URL: sentinel })).toThrow('DATABASE_URL');
    try {
      readApiConfig({ ...valid, DATABASE_URL: sentinel });
    } catch (error) {
      expect(String(error)).not.toContain(sentinel);
    }
  });
});
