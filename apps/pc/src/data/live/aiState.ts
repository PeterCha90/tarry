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
  runtimeRunning(): boolean;
}) {
  const requireId = (): string => {
    const id = deps.deviceId();
    if (!id) throw new Error(tr('live.pcNotRegistered'));
    return id;
  };
  // a sidecar that did not start does not undo AI on: Settings shows the error and offers to start it again
  const start = () => deps.startRuntime().catch(() => undefined);
  return {
    async turnOn(): Promise<void> {
      await deps.setCore(requireId(), true);
      await start();
    },
    /** `signingOut`: the user is leaving, so a refused turn-off does not bring the runtime back. */
    async turnOff({ signingOut = false }: { signingOut?: boolean } = {}): Promise<void> {
      const id = requireId();
      const wasRunning = deps.runtimeRunning();
      // stopped first: a running sidecar would see the demotion and report it on its own
      await deps.stopRuntime();
      try {
        await deps.setCore(id, false);
      } catch (e) {
        if (wasRunning && !signingOut) await start();
        throw e;
      }
    },
  };
}
