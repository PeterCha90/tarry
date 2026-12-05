/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  roots: ['<rootDir>/src'],
  testMatch: ['**/*.test.ts', '**/*.test.tsx'],
  globalSetup: '<rootDir>/jest/global-setup.cjs',
  // a cold Babel cache makes the first run slow
  testTimeout: 30000,
  // The workspace packages are ESM ("type": "module") and Jest runs CommonJS, so map them to
  // their TypeScript sources. '@tarry/shared' is mapped to the pure subset the renderer uses
  // (its crypto dependencies are ESM-only).
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1',
    '^@tarry/a2ui$': '<rootDir>/../a2ui/src/index.ts',
    '^@tarry/shared$': '<rootDir>/jest/shared-subset.ts',
    '^@tarry/shared/tokens$': '<rootDir>/../shared/src/tokens/index.ts',
  },
};
