import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAiMemory, createAiSwitch } from './aiState';

describe('AI switch', () => {
  let log: string[];
  let deps: {
    deviceId: () => string | null;
    setCore: ReturnType<typeof vi.fn<(id: string, on: boolean) => Promise<void>>>;
    startRuntime: ReturnType<typeof vi.fn<() => Promise<void>>>;
    stopRuntime: ReturnType<typeof vi.fn<() => Promise<void>>>;
    runtimeRunning: () => boolean;
  };
  let sw: ReturnType<typeof createAiSwitch>;

  beforeEach(() => {
    log = [];
    deps = {
      deviceId: () => 'pc1',
      setCore: vi.fn(async (_id: string, on: boolean) => void log.push(`setCore:${on}`)),
      startRuntime: vi.fn(async () => void log.push('start')),
      stopRuntime: vi.fn(async () => void log.push('stop')),
      runtimeRunning: () => true,
    };
    sw = createAiSwitch(deps);
  });

  it('turns on in order: server first, then the runtime', async () => {
    await sw.turnOn();
    expect(log).toEqual(['setCore:true', 'start']);
    expect(deps.setCore).toHaveBeenCalledWith('pc1', true);
  });

  it('leaves AI on when the runtime does not start', async () => {
    deps.startRuntime.mockRejectedValue(new Error('boom'));
    await expect(sw.turnOn()).resolves.toBeUndefined();
    expect(deps.setCore).toHaveBeenCalledTimes(1);
  });

  it('does not start the runtime when the server refuses', async () => {
    deps.setCore.mockRejectedValue(new Error('core_device_exists'));
    await expect(sw.turnOn()).rejects.toThrow('core_device_exists');
    expect(deps.startRuntime).not.toHaveBeenCalled();
  });

  it('turns off in order: the runtime first, then the server', async () => {
    await sw.turnOff();
    expect(log).toEqual(['stop', 'setCore:false']);
  });

  it('starts the runtime again when turning off fails on the server', async () => {
    deps.setCore.mockRejectedValue(new Error('offline'));
    await expect(sw.turnOff()).rejects.toThrow('offline');
    expect(log).toEqual(['stop', 'start']);
  });

  it('does not start a runtime that was not running when turning off fails', async () => {
    deps.runtimeRunning = () => false;
    deps.setCore.mockRejectedValue(new Error('offline'));
    await expect(sw.turnOff()).rejects.toThrow('offline');
    expect(log).toEqual(['stop']);
  });

  it('asks nothing of a PC that is not registered', async () => {
    deps.deviceId = () => null;
    await expect(sw.turnOn()).rejects.toThrow();
    await expect(sw.turnOff()).rejects.toThrow();
    expect(log).toEqual([]);
  });
});

describe('remembered AI state', () => {
  it('is kept per account', () => {
    const map = new Map<string, string>();
    const memory = createAiMemory({ getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) });
    expect(memory.read('a')).toBeNull();
    memory.write('a', true);
    memory.write('b', false);
    expect(memory.read('a')).toBe(true);
    expect(memory.read('b')).toBe(false);
    expect([...map.keys()]).toEqual(['tarry.pc.aiEnabled.a', 'tarry.pc.aiEnabled.b']);
  });
});
