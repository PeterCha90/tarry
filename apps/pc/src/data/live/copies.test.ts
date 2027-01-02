import { describe, expect, it, vi } from 'vitest';
import type { StorageFile } from '@tarry/shared';
import { createBrowserNative } from '../../native/bridge';
import { createCopies } from './copies';

const memory = () => {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
};
const row = (id: string, transfer_id: string, origin_transfer_id: string | null = null) => ({ id, transfer_id, origin_transfer_id }) as StorageFile;

describe('keep-marker catch-up', () => {
  const setup = () => {
    const native = createBrowserNative();
    const asked = vi.spyOn(native, 'attachmentName');
    const keep = vi.spyOn(native, 'keepAttachment');
    return { native, asked, keep, copies: createCopies(native, memory()) };
  };

  it('asks the native side once per id, held or not', async () => {
    const { native, asked, keep, copies } = setup();
    await native.saveAttachment('o2', 'a', new Uint8Array(1));
    const files = [row('f1', 't1', 'o1'), row('f2', 't2', 'o2')];
    await copies.catchUp(files);
    await copies.catchUp(files);
    expect(asked.mock.calls.map((c) => c[0]).sort()).toEqual(['o1', 'o2', 't1', 't2']);
    expect(keep.mock.calls).toEqual([['o2']]);
  });

  it('looks at an id again once a copy of it is saved', async () => {
    const { keep, copies } = setup();
    const files = [row('f1', 't1')];
    await copies.catchUp(files);
    await copies.save('t1', 'a', new Uint8Array(1));
    await copies.catchUp(files);
    expect(keep).toHaveBeenCalledWith('t1');
  });

  it('knows which rows it holds, also under an older id, and says when that changes', async () => {
    const { native, copies } = setup();
    const changed = vi.fn();
    copies.version.subscribe(changed);
    await native.saveAttachment('o1', 'a', new Uint8Array(1));
    expect(copies.knows('f1')).toBe(false);
    await copies.catchUp([row('f1', 't1', 'o1')]);
    expect(copies.knows('f1')).toBe(true);
    expect(changed).toHaveBeenCalled();
  });
});
