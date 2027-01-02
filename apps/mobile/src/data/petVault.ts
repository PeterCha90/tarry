/** The phone's copy of the puppy's record. Small, and kept per account (`petVaultKey`), so it stays through signing out. */
import type { PetVault } from '@tarry/client';
import * as SecureStore from 'expo-secure-store';

export const petVault: PetVault = {
  read: (key) => SecureStore.getItemAsync(key),
  write: (key, value) => SecureStore.setItemAsync(key, value),
  remove: (key) => SecureStore.deleteItemAsync(key),
};
