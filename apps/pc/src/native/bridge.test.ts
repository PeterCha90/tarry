import { describe, expect, it } from 'vitest';
import { base32Encode, createBrowserNative, recoveryGroups } from './bridge';

describe('base32 / recovery groups', () => {
  it('matches RFC 4648 test vectors', () => {
    const enc = (s: string) => base32Encode(new TextEncoder().encode(s));
    expect(enc('f')).toBe('MY');
    expect(enc('fo')).toBe('MZXQ');
    expect(enc('foobar')).toBe('MZXW6YTBOI');
  });

  it('32 bytes become 13 groups of 4 characters (same format as the Rust side)', () => {
    const g = recoveryGroups(new Uint8Array(32).fill(7));
    expect(g).toHaveLength(13);
    expect(g.every((x) => x.length === 4)).toBe(true);
  });
});

describe('browser native stand-in', () => {
  it('recovery verify checks the challenged words and commit forgets the key', async () => {
    const n = createBrowserNative();
    const v = await n.recoveryGenerate();
    expect(v.challenge[0]).toBeLessThan(v.challenge[1]);
    const good = v.challenge.map((i) => v.groups[i]!.toLowerCase());
    expect(await n.recoveryVerify([...v.challenge], good)).toBe(true);
    expect(await n.recoveryVerify([...v.challenge], ['ZZZZ', 'ZZZZ'])).toBe(false);
    await n.recoveryCommit();
    await expect(n.recoveryVerify([...v.challenge], good)).rejects.toThrow();
  });

  it('engine keys: only existence is observable', async () => {
    const n = createBrowserNative();
    expect(await n.engineKeyExists('codex')).toBe(false);
    await n.setEngineKey('codex', 'sk-test');
    expect(await n.engineKeyExists('codex')).toBe(true);
    await expect(n.setEngineKey('codex', '  ')).rejects.toThrow();
    await n.deleteEngineKey('codex');
    expect(await n.engineKeyExists('codex')).toBe(false);
  });

  it('runtime lifecycle emits events', async () => {
    const n = createBrowserNative();
    const seen: string[] = [];
    await n.onRuntimeEvent((e) => seen.push(e.kind === 'status' ? String(e.status.state) : e.kind));
    await n.runtimeStart({});
    expect((await n.runtimeStatus()).state).toBe('ready');
    await n.runtimeStop();
    expect(seen).toEqual(['starting', 'ready', 'exit']);
  });
});

describe('tray Core line', () => {
  it('is a no-op outside the app', async () => {
    await expect(createBrowserNative().setTrayCoreVisible(true)).resolves.toBeUndefined();
  });
});

describe('the dog’s window outside the app', () => {
  it('does nothing, and there is no work area', async () => {
    const n = createBrowserNative();
    await n.petOpen();
    await n.petLook({ scale: 1, feed: null, wearing: [] });
    const off = await n.onPetDid(() => undefined);
    off();
    await n.showMain();
    await n.petClose();
    expect(await n.petArea()).toBeNull();
  });
});
