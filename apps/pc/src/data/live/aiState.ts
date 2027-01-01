/** Whether the account's AI is on, remembered per account, and the two switches. */
import { t as tr } from '../../i18n';

const key = (userId: string) => `tarry.pc.aiEnabled.${userId}`;

export function createAiMemory(storage: Pick<Storage, 'getItem' | 'setItem'>) {
  return {
    read(userId: string): boolean | null {
      const v = storage.getItem(key(userId));
      return v === '1' ? true : v === '0' ? false : null;
    },
    write(userId: string, on: boolean): void {
      storage.setItem(key(userId), on ? '1' : '0');
    },
  };
}

export function createAiSwitch(deps: {
  deviceId(): string | null;
  setCore(id: string, on: boolean): Promise<void>;
  startRuntime(): Promise<void>;
  stopRuntime(): Promise<void>;
}) {
  const requireId = (): string => {
    const id = deps.deviceId();
    if (!id) throw new Error(tr('live.pcNotRegistered'));
    return id;
  };
  // the server says AI is on; a sidecar that did not start is retried by the app, not by undoing that
  const start = () => deps.startRuntime().catch(() => undefined);
  return {
    async turnOn(): Promise<void> {
      await deps.setCore(requireId(), true);
      await start();
    },
    async turnOff(): Promise<void> {
      const id = requireId();
      // stopped first: a running sidecar would see the demotion and report it on its own
      await deps.stopRuntime();
      try {
        await deps.setCore(id, false);
      } catch (e) {
        await start();
        throw e;
      }
    },
  };
}
