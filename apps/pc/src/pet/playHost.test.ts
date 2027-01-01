import { describe, expect, it } from 'vitest';
import { createPlayHost, type Sequence } from './playHost';

function fixture() {
  const log: string[] = [];
  const scene = new Set<string>();
  let made = 0;
  let current: (Sequence<string> & { finish(): void }) | null = null;
  const sequence = (kind: string) => {
    const name = `${kind}${++made}`;
    let finished = false;
    current = {
      object: name,
      get finished() {
        return finished;
      },
      finish: () => (finished = true),
      update: () => log.push(`update ${name}`),
      cancel: () => {
        finished = true;
        log.push(`cancel ${name}`);
      },
      dispose: () => log.push(`dispose ${name}`),
    };
    return current;
  };
  const host = createPlayHost<string, string>({
    add: (o) => scene.add(o),
    remove: (o) => scene.delete(o),
    treat: () => sequence('treat'),
    boomerang: () => {
      const name = `boomerang${++made}`;
      return { object: name, dispose: () => log.push(`dispose ${name}`) };
    },
    fetch: (t) => sequence(`fetch-${t}-`),
    room: (room, atOnce) => log.push(atOnce ? `room ${room} at once` : `room ${room}`),
  });
  return {
    host,
    log,
    scene,
    finish() {
      current!.finish();
    },
    step() {
      // The frame in which the sequence gets to its end.
      const seq = current!;
      const update = seq.update;
      seq.update = (dt) => {
        update(dt);
        (seq as unknown as { finish(): void }).finish();
      };
      host.update(0.016);
    },
  };
}

describe('the menu', () => {
  it('opens with room for it and closes again', () => {
    const f = fixture();
    f.host.openMenu();
    expect(f.host.playing).toBe('menu');
    f.host.closeMenu();
    expect(f.host.playing).toBe('none');
    expect(f.log).toEqual(['room menu', 'room small']);
  });
});

describe('a treat', () => {
  it('runs in the stage and clears up when eaten', () => {
    const f = fixture();
    f.host.openMenu();
    f.host.feed();
    expect(f.scene.has('treat1')).toBe(true);
    expect(f.host.update(0.016)).toBe(true);
    f.step();
    expect(f.host.playing).toBe('none');
    expect(f.scene.size).toBe(0);
    expect(f.log).toContain('dispose treat1');
    expect(f.log).not.toContain('cancel treat1');
    expect(f.log.at(-1)).toBe('room small');
    expect(f.host.update(0.016)).toBe(false);
  });

  it('is not given up for a click elsewhere', () => {
    const f = fixture();
    f.host.openMenu();
    f.host.feed();
    f.host.leave();
    expect(f.host.playing).toBe('treat');
  });

  it('is cancelled, disposed and the window put back at once when it cannot go on', () => {
    const f = fixture();
    f.host.openMenu();
    f.host.feed();
    f.host.cancel();
    expect(f.log.slice(-3)).toEqual(['cancel treat1', 'dispose treat1', 'room small at once']);
    expect(f.scene.size).toBe(0);
    expect(f.host.playing).toBe('none');
  });
});

describe('the boomerang', () => {
  const playing = () => {
    const f = fixture();
    f.host.openMenu();
    f.host.play();
    return f;
  };

  it('waits, is thrown, comes back and waits again', () => {
    const f = playing();
    expect(f.host.grabbable).toBe('boomerang1');
    f.host.grab();
    f.host.throwIt('a');
    expect(f.log).toContain('dispose boomerang1');
    expect(f.host.grabbable).toBeNull();
    expect([...f.scene]).toEqual(['fetch-a-2']);
    f.step();
    expect(f.host.playing).toBe('aim');
    // The one the dog brought back is the one to take now.
    expect(f.host.grabbable).toBe('fetch-a-2');
    f.host.grab();
    f.host.throwIt('b');
    expect(f.log).toContain('dispose fetch-a-2');
    expect([...f.scene]).toEqual(['fetch-b-3']);
  });

  it('a weak flick leaves it waiting', () => {
    const f = playing();
    f.host.grab();
    f.host.putBack();
    expect(f.host.playing).toBe('aim');
    expect(f.host.grabbable).toBe('boomerang1');
  });

  it('every way out disposes what is there and gives the window back', () => {
    for (const [at, out] of [['aim', 'leave'], ['held', 'cancel'], ['fetch', 'leave'], ['fetch', 'cancel']] as const) {
      const f = playing();
      if (at !== 'aim') f.host.grab();
      if (at === 'fetch') f.host.throwIt('a');
      f.host[out]();
      expect(f.host.playing).toBe('none');
      expect(f.scene.size).toBe(0);
      expect(f.log.at(-1)).toBe(out === 'cancel' ? 'room small at once' : 'room small');
      if (at === 'fetch') expect(f.log.slice(-3, -1)).toEqual(['cancel fetch-a-2', 'dispose fetch-a-2']);
      else expect(f.log).toContain('dispose boomerang1');
    }
  });
});
