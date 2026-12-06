import { parseConfig, type RuntimeConfig } from '../../src/config.js';
import { DEVICE } from './tool-context.js';

export function testConfig(over: Record<string, unknown> = {}): RuntimeConfig {
  return parseConfig({
    supabase: { url: 'http://127.0.0.1:54321', anonKey: 'anon' },
    session: { accessToken: 'a', refreshToken: 'r' },
    device: { id: DEVICE },
    ...over,
  });
}
