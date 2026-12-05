import { cloudflareTest } from '@cloudflare/vitest-pool-workers';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        bindings: {
          RELAY_HMAC_SECRET: 'test-hmac-secret-test-hmac-secret-0123',
          SUPABASE_URL: 'https://supabase.test',
          SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
        },
      },
    }),
  ],
  test: { include: ['test/**/*.test.ts'] },
});
