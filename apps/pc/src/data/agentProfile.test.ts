import type { AgentProfile } from '@tarry/shared';
import { describe, expect, it } from 'vitest';
import { presetOnlyAgent } from './agentProfile';

const base: AgentProfile = { user_id: 'u', name: '태리', image_url: 'https://x/p.jpg', preset_id: null, updated_at: '2026-01-01T00:00:00Z' };

describe('presetOnlyAgent', () => {
  it('hides a stored custom image and falls back to the default dog', () => {
    expect(presetOnlyAgent(base)).toMatchObject({ image_url: null, preset_id: 'dog-01' });
  });
  it('keeps the chosen preset', () => {
    expect(presetOnlyAgent({ ...base, preset_id: 'dog-07' })).toMatchObject({ image_url: null, preset_id: 'dog-07' });
  });
});
