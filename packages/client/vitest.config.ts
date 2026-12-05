import { defineConfig } from 'vitest/config';

// Unit tests (mocked supabase) run in node; `*.test.tsx` hook tests run in jsdom.
// Integration tests (test/integration/*) hit the local Supabase stack and skip themselves when it is unreachable.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'test/**/*.test.ts'],
    environmentMatchGlobs: [['src/react/**/*.test.tsx', 'jsdom']],
    testTimeout: 20_000,
    hookTimeout: 30_000,
    fileParallelism: false,
  },
});
