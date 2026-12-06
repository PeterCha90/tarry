import { defineConfig } from 'vitest/config';

// Unit tests (mocked supabase) run in node. React tests opt into jsdom with `// @vitest-environment jsdom`.
// test/integration/* talks to the local Supabase stack and skips itself when it is unreachable.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
    testTimeout: 20_000,
    hookTimeout: 30_000,
    fileParallelism: false,
  },
});
