import { presetOnlyAgent } from './agentProfile';

describe('presetOnlyAgent', () => {
  it('hides a stored custom image and falls back to the default dog', () => {
    const a = presetOnlyAgent({ name: '태리', image_url: 'https://x/p.jpg', preset_id: null });
    expect(a.image_url).toBeNull();
    expect(a.preset_id).toBe('dog-01');
  });
  it('keeps the chosen preset', () => {
    expect(presetOnlyAgent({ image_url: 'https://x/p.jpg', preset_id: 'dog-07' })).toEqual({ image_url: null, preset_id: 'dog-07' });
  });
});
