/**
 * Jest configuration for native unit and navigation tests (DC-035).
 * Every suite runs once with the iOS preset and once with the Android preset.
 */
const shared = {
  roots: ['<rootDir>/src'],
  testMatch: ['**/__tests__/**/*.test.ts?(x)'],
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
};

module.exports = {
  projects: [
    { ...shared, preset: 'jest-expo/ios', displayName: { name: 'ios', color: 'blue' } },
    { ...shared, preset: 'jest-expo/android', displayName: { name: 'android', color: 'green' } },
  ],
};
