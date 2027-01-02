import * as SecureStore from 'expo-secure-store';

/** SecureStore entry listing the device rows whose push token a sign-out could not clear on the server. */
export const PUSH_CLEAR_OWED_KEY = 'tarry.pushClearOwed';

interface Owed {
  userId: string;
  deviceId: string;
}

const read = async (): Promise<Owed[]> => {
  try {
    const list: unknown = JSON.parse((await SecureStore.getItemAsync(PUSH_CLEAR_OWED_KEY)) ?? '[]');
    return Array.isArray(list) ? (list as Owed[]) : [];
  } catch {
    return [];
  }
};

const write = async (list: Owed[]): Promise<void> => {
  const saved = list.length ? SecureStore.setItemAsync(PUSH_CLEAR_OWED_KEY, JSON.stringify(list)) : SecureStore.deleteItemAsync(PUSH_CLEAR_OWED_KEY);
  await saved.catch(() => undefined);
};

const without = (list: Owed[], gone: Owed): Owed[] => list.filter((o) => o.userId !== gone.userId || o.deviceId !== gone.deviceId);

/** Only the account that owns a row may change it, so each entry waits until that account signs in on this phone again. */
export async function owePushClear(userId: string, deviceId: string): Promise<void> {
  const owed = { userId, deviceId };
  await write([...without(await read(), owed), owed]);
}

/** The update matched no row: PostgREST's answer to a single-row update of a row that is gone or out of reach. */
const isRowGone = (e: unknown): boolean => (e as { cause?: { code?: unknown } } | null)?.cause?.code === 'PGRST116';

/**
 * Clears what `userId` still owes, now that it is signed in as `currentDeviceId`. The current row is only crossed
 * off: its token is about to be written afresh. An entry whose clear fails stays for the next time, unless the row no
 * longer exists for its own account (deleted, or signed out, which clears the token): then there is nothing to clear.
 */
export async function settlePushClears(
  userId: string,
  currentDeviceId: string,
  clear: (deviceId: string) => Promise<unknown>,
  sessionUserId: () => Promise<string>,
): Promise<void> {
  for (const owed of (await read()).filter((o) => o.userId === userId)) {
    try {
      if (owed.deviceId !== currentDeviceId) await clear(owed.deviceId);
    } catch (e) {
      // offline, most likely. Another account cannot see the row either, so only its owner's answer counts.
      if (!isRowGone(e) || (await sessionUserId().catch(() => null)) !== userId) continue;
    }
    await write(without(await read(), owed));
  }
}
