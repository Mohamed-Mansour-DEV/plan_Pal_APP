import { expect, test } from 'vitest';

test('proves GitHub Actions rejects a failing test', () => {
  expect('deliberate failure').toBe('passing result');
});
