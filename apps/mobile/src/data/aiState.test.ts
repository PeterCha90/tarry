import { deriveAiEnabled } from '@tarry/client';
import { aiStorageKey, createAiMemory } from './aiState';

const store = (globalThis as unknown as { __secureStore: Map<string, string> }).__secureStore;
const core = { id: 'c', is_core: true, revoked_at: null } as never;

describe('remembered AI state', () => {
  beforeEach(() => store.clear());

  it('is kept per account in SecureStore', async () => {
    const memory = createAiMemory();
    expect(aiStorageKey('u1')).toBe('tarry.aiEnabled.u1');
    expect(await memory.read('u1')).toBeNull();
    await memory.write('u1', true);
    await memory.write('u2', false);
    expect(store.has('tarry.aiEnabled.u1')).toBe(true);
    expect(await memory.read('u1')).toBe(true);
    expect(await memory.read('u2')).toBe(false);
  });

  it('answers with the remembered value while the device list cannot be read', async () => {
    const memory = createAiMemory();
    await memory.write('u1', true);
    expect(deriveAiEnabled(undefined, await memory.read('u1'))).toBe(true);
    expect(deriveAiEnabled(undefined, await memory.read('nobody'))).toBeNull();
    expect(deriveAiEnabled([core], await memory.read('nobody'))).toBe(true);
  });

  it('reads nothing when the keychain fails', async () => {
    const secure = jest.requireMock('expo-secure-store') as { getItemAsync: jest.Mock; setItemAsync: jest.Mock };
    secure.getItemAsync.mockRejectedValueOnce(new Error('locked'));
    secure.setItemAsync.mockRejectedValueOnce(new Error('locked'));
    const memory = createAiMemory();
    expect(await memory.read('u1')).toBeNull();
    await expect(memory.write('u1', true)).resolves.toBeUndefined();
  });
});
