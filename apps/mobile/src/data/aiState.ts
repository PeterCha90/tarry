import * as SecureStore from 'expo-secure-store';

/** SecureStore entry remembering whether AI was on for one account. */
export const aiStorageKey = (userId: string) => `tarry.aiEnabled.${userId}`;

/**
 * Last known AI state per account, so the app can pick its tabs before (or without) reading the device list.
 * A keychain that cannot be read or written only costs that memory.
 */
export function createAiMemory() {
  return {
    async read(userId: string): Promise<boolean | null> {
      const raw = await SecureStore.getItemAsync(aiStorageKey(userId)).catch(() => null);
      return raw === '1' ? true : raw === '0' ? false : null;
    },
    async write(userId: string, on: boolean): Promise<void> {
      await SecureStore.setItemAsync(aiStorageKey(userId), on ? '1' : '0').catch(() => undefined);
    },
  };
}
