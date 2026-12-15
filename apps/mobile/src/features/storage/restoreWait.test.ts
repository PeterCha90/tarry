import type { StorageFile } from '@tarry/shared';
import { RESTORE_WAIT_MS, waitForRestore } from './restoreWait';

function makeStore(files: Pick<StorageFile, 'id' | 'transfer_id'>[]) {
  let state = { files: files as StorageFile[] };
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => state,
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    setTransfer(id: string, transferId: string) {
      state = { files: state.files.map((f) => (f.id === id ? { ...f, transfer_id: transferId } : f)) };
      for (const l of [...listeners]) l();
    },
    listenerCount: () => listeners.size,
  };
}

describe('waitForRestore', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('resolves with the new transfer id when the row changes in time', async () => {
    const store = makeStore([{ id: 'f1', transfer_id: 'old' }]);
    const wait = waitForRestore(store, 'f1', 'old');
    store.setTransfer('f1', 'new');
    await expect(wait.result).resolves.toBe('new');
    expect(store.listenerCount()).toBe(0);
  });

  it('ignores other rows and a row that still has the old transfer', async () => {
    const store = makeStore([
      { id: 'f1', transfer_id: 'old' },
      { id: 'f2', transfer_id: 'x' },
    ]);
    const wait = waitForRestore(store, 'f1', 'old');
    store.setTransfer('f2', 'y');
    store.setTransfer('f1', 'old');
    jest.advanceTimersByTime(RESTORE_WAIT_MS - 1);
    store.setTransfer('f1', 'new');
    await expect(wait.result).resolves.toBe('new');
  });

  it('times out with null and stops listening', async () => {
    const store = makeStore([{ id: 'f1', transfer_id: 'old' }]);
    const wait = waitForRestore(store, 'f1', 'old');
    jest.advanceTimersByTime(RESTORE_WAIT_MS);
    await expect(wait.result).resolves.toBeNull();
    expect(store.listenerCount()).toBe(0);
  });

  it('resolves at once when the row already changed, and cancel resolves null and clears the timer', async () => {
    const changed = makeStore([{ id: 'f1', transfer_id: 'new' }]);
    await expect(waitForRestore(changed, 'f1', 'old').result).resolves.toBe('new');

    const store = makeStore([{ id: 'f1', transfer_id: 'old' }]);
    const wait = waitForRestore(store, 'f1', 'old');
    wait.cancel();
    await expect(wait.result).resolves.toBeNull();
    expect(store.listenerCount()).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
  });
});
