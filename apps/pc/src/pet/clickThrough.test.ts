import { describe, expect, it, vi } from 'vitest';
import { createClickThrough } from './clickThrough';

const sent = vi.hoisted(() => [] as boolean[]);
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ setIgnoreCursorEvents: async (on: boolean) => void sent.push(on) }) }));

describe('letting clicks through', () => {
  it('does not know how the window is at first, so that whatever is asked first is sent', async () => {
    for (const first of [false, true]) {
      sent.length = 0;
      const through = createClickThrough();
      expect(sent).toEqual([]);
      through.set(first);
      await Promise.resolve();
      expect(sent).toEqual([first]);
    }
  });

  it('then sends only what changes', async () => {
    sent.length = 0;
    const through = createClickThrough();
    for (const on of [true, true, false, false]) {
      through.set(on);
      await new Promise((r) => setTimeout(r));
    }
    expect(sent).toEqual([true, false]);
  });
});
