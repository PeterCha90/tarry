/** Where this PC keeps its copy of the puppy's record: the client's keeper over localStorage. */
import type { PetVault } from '@tarry/client';
import { safeStorage, type KeyValueStorage } from './live/platform';

export function createPetVault(storage: KeyValueStorage = safeStorage()): PetVault {
  return {
    read: async (key) => storage.getItem(key),
    write: async (key, value) => storage.setItem(key, value),
    remove: async (key) => storage.removeItem(key),
  };
}
