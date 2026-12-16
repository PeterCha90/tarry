import { describe, expect, it } from 'vitest';
import { parseFromEditor, toInjectedScript, type ToEditor } from '../src/bridge.js';

describe('bridge', () => {
  it('builds an injectable script whose payload survives quotes, newlines and line separators', () => {
    const content = 'say "hi"\n\'x\' \\   </script>';
    const msg: ToEditor = { type: 'set', content };
    const script = toInjectedScript(msg);
    expect(script.endsWith('true;')).toBe(true);
    // Evaluate the script against a fake receiver to prove it round-trips.
    let received: unknown;
    const window = { __notepad: { receive: (json: string) => (received = JSON.parse(json)) } };
    new Function('window', script)(window);
    expect(received).toEqual(msg);
  });

  it('parses what the page posts and rejects the rest', () => {
    expect(parseFromEditor('{"type":"ready"}')).toEqual({ type: 'ready' });
    expect(parseFromEditor('{"type":"change","content":"a"}')).toEqual({ type: 'change', content: 'a' });
    expect(parseFromEditor('{"type":"change"}')).toBeNull();
    expect(parseFromEditor('{"type":"image","src":"tarry-file:1"}')).toEqual({ type: 'image', src: 'tarry-file:1' });
    expect(parseFromEditor('{"type":"image"}')).toBeNull();
    expect(parseFromEditor('{"type":"state","active":["bold","nope"]}')).toEqual({ type: 'state', active: ['bold'], highlight: null });
    expect(parseFromEditor('{"type":"state","active":["highlight"],"highlight":"green"}')).toEqual({ type: 'state', active: ['highlight'], highlight: 'green' });
    expect(parseFromEditor('{"type":"state"}')).toBeNull();
    expect(parseFromEditor('{"type":"nope"}')).toBeNull();
    expect(parseFromEditor('not json')).toBeNull();
  });
});
