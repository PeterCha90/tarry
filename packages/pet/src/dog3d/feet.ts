/**
 * Where the four feet stand. A foot that is down keeps its place in the world, whatever the body does, so it
 * cannot slide. It leaves the ground when the walk says so or, with the dog standing, when it is not where the
 * pose wants it. Walking, turning on the spot, setting off and sitting down all come out of this one rule.
 */
import { LEGS, type LegName } from './bones.js';
import { cadence, clamp, DUTY, fraction, LEG_PHASE, legPhase, smooth, swingLift, swingTravel } from './gait.js';

export interface Ground {
  x: number;
  z: number;
}
export interface Foot extends Ground {
  yaw: number;
  /** 0..1 of its full lift. */
  lift: number;
  /** How far through the air it is, or null while it is down. */
  swing: number | null;
  /** How long a swing takes: that of the walk it is in, or of a single step. */
  seconds: number;
}
interface FootState extends Foot {
  from: Ground & { yaw: number };
}
export interface Body extends Ground {
  heading: number;
  velocity: Ground;
  turnRate: number;
}

/** Turning on the spot counts as walking at the speed of a foot this far from the middle. */
const TURN_RADIUS = 0.9;
/** Slower than this, the walk's clock stands still. */
const MOVING = 0.06;
/** A standing dog corrects a foot that is this far off, in units and in radians. */
const OFF = 0.045;
const OFF_YAW = 0.16;
const SETTLE_SECONDS = 0.25;
/** Setting off, the steps come this much faster: the last foot would otherwise wait for most of a cycle. */
const HURRY = 0.7;
/** A foot this far from its home, in units, does not wait for its turn. */
const FAR = 0.42;

export class Feet {
  readonly feet: Record<LegName, Foot>;
  /** Progress of the walk cycle, 0..1. */
  phase = 0;
  /** 0 standing, 1 walking or turning at full speed. Goes up and down smoothly. */
  effort = 0;
  private moving = false;
  /** Walk cycles since it set off. */
  private cycles = 0;

  constructor(body: Body, home: (leg: LegName) => Ground) {
    this.feet = {} as Record<LegName, Foot>;
    this.reset(body, home);
  }

  /** Puts all four feet down at their homes at once. */
  reset(body: Body, home: (leg: LegName) => Ground): void {
    for (const leg of LEGS) {
      const at = place(body, home(leg));
      const foot: FootState = { ...at, lift: 0, swing: null, from: at, seconds: SETTLE_SECONDS };
      this.feet[leg] = foot;
    }
  }

  /** `home` is where the pose wants a foot, in the body's own axes. */
  update(dt: number, body: Body, home: (leg: LegName) => Ground): void {
    const feet = this.feet as Record<LegName, FootState>;
    const speed = Math.hypot(body.velocity.x, body.velocity.z) + Math.abs(body.turnRate) * TURN_RADIUS;
    const wasMoving = this.moving;
    this.moving = speed > MOVING;
    if (this.moving && !wasMoving) {
      this.phase = this.firstPhase(body, home);
      this.cycles = 0;
    }
    const rate = this.moving ? cadence(speed) * (1 + HURRY * (1 - smooth(Math.min(this.cycles, 1)))) : 0;
    this.effort += (clamp(speed / 1.2, 0, 1) - this.effort) * (1 - Math.exp(-dt * 9));
    const before = this.phase;
    this.phase = fraction(this.phase + rate * dt);
    this.cycles += rate * dt;
    const stanceSeconds = rate ? DUTY / rate : 0;

    for (const leg of LEGS) {
      const foot = feet[leg];
      const u = legPhase(leg, this.phase);
      if (foot.swing === null) {
        const due = u >= DUTY && legPhase(leg, before) < DUTY;
        if (this.moving && (due || this.leftBehind(foot, body, home(leg)))) this.leave(foot, (1 - DUTY) / rate);
      }
      if (foot.swing === null) continue;
      foot.swing += dt / (this.moving ? Math.min((1 - DUTY) / rate, foot.seconds * 1.3) : foot.seconds);
      const left = Math.max(0, 1 - foot.swing) * foot.seconds;
      // It lands ahead of its home by half of what the body will cover while it is down.
      const ahead = left + stanceSeconds / 2;
      const target = place(
        {
          x: body.x + body.velocity.x * ahead,
          z: body.z + body.velocity.z * ahead,
          heading: body.heading + body.turnRate * ahead,
        },
        home(leg),
      );
      const share = swingTravel(foot.swing);
      foot.x = foot.from.x + (target.x - foot.from.x) * share;
      foot.z = foot.from.z + (target.z - foot.from.z) * share;
      foot.yaw = foot.from.yaw + (target.yaw - foot.from.yaw) * share;
      foot.lift = swingLift(foot.swing);
      if (foot.swing >= 1) {
        foot.swing = null;
        foot.lift = 0;
      }
    }
    if (!this.moving) this.settle(body, home);
  }

  private leave(foot: FootState, seconds: number) {
    foot.swing = 0;
    foot.seconds = seconds;
    foot.from = { x: foot.x, z: foot.z, yaw: foot.yaw };
  }

  /** One step at a time, the foot that is farthest off first. */
  private settle(body: Body, home: (leg: LegName) => Ground) {
    const feet = this.feet as Record<LegName, FootState>;
    if (LEGS.some((leg) => feet[leg].swing !== null && feet[leg].swing! < 0.55)) return;
    let worst: FootState | null = null;
    let most = 1;
    for (const leg of LEGS) {
      const foot = feet[leg];
      if (foot.swing !== null) continue;
      const want = place(body, home(leg));
      const off = Math.max(gap(foot, want) / OFF, Math.abs(want.yaw - foot.yaw) / OFF_YAW);
      if (off > most) [worst, most] = [foot, off];
    }
    if (worst) this.leave(worst, SETTLE_SECONDS);
  }

  private leftBehind(foot: Foot, body: Body, home: Ground): boolean {
    return gap(foot, place(body, home)) > FAR;
  }

  /** How far a foot is from where the pose wants it. */
  distanceHome(leg: LegName, body: Body, home: Ground): number {
    return gap(this.feet[leg], place(body, home));
  }

  /** The phase at which the foot that should go first is about to leave the ground: the one farthest behind. */
  private firstPhase(body: Body, home: (leg: LegName) => Ground): number {
    let first: LegName = 'hindLeft';
    let most = -Infinity;
    const speed = Math.hypot(body.velocity.x, body.velocity.z) || 1;
    for (const leg of LEGS) {
      const foot = this.feet[leg];
      if (foot.swing !== null) continue;
      const want = place(body, home(leg));
      const behind = ((want.x - foot.x) * body.velocity.x + (want.z - foot.z) * body.velocity.z) / speed;
      // A hind foot goes first when nothing else decides.
      const score = behind + (leg.startsWith('hind') ? 0.02 : 0);
      if (score > most) [first, most] = [leg, score];
    }
    return fraction(LEG_PHASE[first] + DUTY - 1e-6);
  }
}

const gap = (a: Ground, b: Ground) => Math.hypot(a.x - b.x, a.z - b.z);

/** A point of the body's own axes, in the world. */
function place(body: Ground & { heading: number }, home: Ground): Ground & { yaw: number } {
  const [sin, cos] = [Math.sin(body.heading), Math.cos(body.heading)];
  return { x: body.x + home.x * cos + home.z * sin, z: body.z - home.x * sin + home.z * cos, yaw: body.heading };
}
