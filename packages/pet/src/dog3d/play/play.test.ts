import { readFileSync } from 'node:fs';
import { Quaternion, Vector3, type Group } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import { BONES, LEGS } from '../bones.js';
import { createDog3D, type Dog3D } from '../dog3d.js';
import { smooth } from '../gait.js';
import { CATCH, PICK, type ActionName } from '../pose.js';
import { mouthAt, wrap } from './common.js';
import { createFetch, type Bounds, type Fetch, type FetchPhase } from './fetch.js';
import { FLING, flingThrow } from './fling.js';
import { createTreatToss } from './treat.js';

const FRAME = 1 / 60;

/** The real model without its picture, which needs a browser to decode. */
async function loadTestModel(model: string): Promise<Group> {
  const file = readFileSync(new URL(`../../../assets/3d/${model}.glb`, import.meta.url));
  const jsonLength = file.readUInt32LE(12);
  const json = JSON.parse(file.toString('utf8', 20, 20 + jsonLength)) as Record<string, unknown>;
  for (const key of ['materials', 'textures', 'images', 'samplers']) delete json[key];
  for (const mesh of json.meshes as { primitives: { material?: number }[] }[]) for (const p of mesh.primitives) delete p.material;
  let text = JSON.stringify(json);
  text += ' '.repeat((4 - (Buffer.byteLength(text) % 4)) % 4);
  const body = Buffer.from(text);
  const binary = file.subarray(20 + jsonLength);
  const head = Buffer.from(file.subarray(0, 20));
  head.writeUInt32LE(20 + body.length + binary.length, 8);
  head.writeUInt32LE(body.length, 12);
  const glb = Buffer.concat([head, body, binary]);
  const gltf = await new GLTFLoader().parseAsync(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.length) as ArrayBuffer, '');
  return gltf.scene;
}

async function standingDog(model: string) {
  const scene = await loadTestModel(model);
  const dog = createDog3D(scene, () => 0.5);
  for (let i = 0; i < 30; i++) dog.update(FRAME);
  return { scene, dog };
}

const mouthOf = (dog: Dog3D) => {
  const at = new Vector3();
  mouthAt(dog, at, new Quaternion());
  return at;
};

const run = (dog: Dog3D, seconds: number) => {
  for (let i = 0; i < seconds / FRAME; i++) dog.update(FRAME);
};

const OWNER = { x: 0, y: 2.5, z: 7 };
const ORIGIN = { x: 0, y: 1.4, z: 2 };
const BOUNDS: Bounds = { minX: -4, maxX: 4, minZ: -8, maxZ: 1 };

describe.each(['dog', 'dog-v2'])('the new abilities of %s', (model) => {
  it('has its mouth at the front of the muzzle, and it moves with the head', async () => {
    const { scene, dog } = await standingDog(model);
    const head = () => scene.getObjectByName(BONES.head)!.getWorldPosition(new Vector3());
    dog.root.updateMatrixWorld(true);
    const ahead = mouthOf(dog).sub(head());
    expect(ahead.z).toBeGreaterThan(0.25);
    expect(ahead.z).toBeLessThan(0.75);
    expect(Math.abs(ahead.x)).toBeLessThan(0.08);
    expect(Math.abs(ahead.y)).toBeLessThan(0.25);
    dog.lookAt({ x: 5, y: 1.3, z: 5 });
    run(dog, 1.5);
    expect(mouthOf(dog).x).toBeGreaterThan(0.2);
    // A child of the anchor is where the anchor is.
    dog.root.updateMatrixWorld(true);
    expect(dog.mouth.getWorldPosition(new Vector3()).distanceTo(mouthOf(dog))).toBeLessThan(1e-6);
  });

  it('puts its mouth to the ground to pick up and to drop, as far ahead as it says', async () => {
    for (const action of ['pickup', 'drop'] as const) {
      const { dog } = await standingDog(model);
      dog.setAction(action);
      run(dog, PICK.down + 0.1);
      const mouth = mouthOf(dog);
      expect(mouth.y).toBeGreaterThan(0);
      expect(mouth.y).toBeLessThan(0.2);
      expect(Math.abs(mouth.z - dog.groundReach)).toBeLessThan(0.08);
      run(dog, PICK.hold + PICK.rise + 0.5);
      expect(mouthOf(dog).y).toBeGreaterThan(0.9);
    }
  });

  it('snaps up and forward to catch, with its front paws off the ground for a moment', async () => {
    const { dog } = await standingDog(model);
    const before = mouthOf(dog);
    dog.setAction('catch');
    run(dog, CATCH.peak);
    const peak = mouthOf(dog);
    expect(peak.y - before.y).toBeGreaterThan(0.15);
    expect(dog.footContact('frontLeft').y).toBeGreaterThan(0.05);
    expect(dog.footContact('frontLeft').down).toBe(false);
    run(dog, 1);
    expect(dog.footContact('frontLeft').down).toBe(true);
    expect(Math.abs(dog.footContact('frontLeft').y)).toBeLessThan(0.01);
  });

  it('runs clearly faster than it walks, and carries at a trot when hurried', async () => {
    const { dog } = await standingDog(model);
    expect(dog.runSpeed).toBeGreaterThan(1.8 * dog.walkSpeed);
    dog.setAction('run');
    run(dog, 4);
    expect(dog.groundSpeed).toBeCloseTo(dog.runSpeed, 1);
    // A trot: the diagonal pairs are in the air together, and now and then all four.
    let [pairs, flying] = [0, 0];
    for (let i = 0; i < 120; i++) {
      dog.update(FRAME);
      const down = Object.fromEntries(LEGS.map((leg) => [leg, dog.footContact(leg).down]));
      if (down.frontLeft === down.hindRight && down.frontRight === down.hindLeft) pairs++;
      if (LEGS.every((leg) => !down[leg])) flying++;
    }
    expect(pairs).toBeGreaterThan(90);
    expect(flying).toBeGreaterThan(5);
    dog.setAction('carry');
    run(dog, 3);
    expect(dog.groundSpeed).toBeCloseTo(dog.walkSpeed, 1);
  });

  it.each<ActionName>(['run', 'carry'])('keeps its planted paws still at the speed of a trot with "%s", setting off and stopping', async (action) => {
    const { dog } = await standingDog(model);
    dog.setAction(action);
    const planted = new Map<string, { x: number; z: number }>();
    let most = 0;
    for (let frame = 0; frame < 360; frame++) {
      const share = smooth(Math.min(1, Math.max(0, (frame - 10) / 40))) * (1 - smooth(Math.min(1, Math.max(0, (frame - 260) / 40))));
      dog.setTravel(dog.runSpeed * share);
      dog.update(FRAME);
      for (const leg of LEGS) {
        const at = dog.footContact(leg);
        if (!at.down) {
          planted.delete(leg);
          continue;
        }
        const from = planted.get(leg) ?? at;
        planted.set(leg, from);
        most = Math.max(most, Math.hypot(at.x - from.x, at.z - from.z));
      }
    }
    expect(most).toBeLessThan(0.01 * 1.7);
  });

  it('faces the short way round, also after a spin', async () => {
    const { dog } = await standingDog(model);
    dog.setAction('spin');
    run(dog, 5);
    const from = dog.heading;
    dog.face(-0.5);
    run(dog, 2);
    expect(wrap(dog.heading + 0.5)).toBeCloseTo(0, 2);
    expect(Math.abs(dog.heading - from)).toBeLessThan(0.6);
    dog.setHeading(0);
    run(dog, 2);
    expect(Math.abs(dog.heading - from)).toBeLessThan(0.1);
  });
});

describe.each(['dog', 'dog-v2'])('a treat thrown to %s', (model) => {
  it.each([
    ['ahead', { x: 0.3, y: 1.3, z: 3 }],
    ['the side', { x: 2.5, y: 1.2, z: 1.5 }],
    ['behind', { x: -0.5, y: 1.5, z: -3 }],
  ])('from %s is caught in the mouth, chewed, and makes it happy', async (_, from) => {
    const { dog } = await standingDog(model);
    const treat = createTreatToss(dog, { from, owner: OWNER });
    const phases = [treat.phase];
    const actions: ActionName[] = [];
    let before = Infinity;
    let heading = dog.heading;
    for (let i = 0; i < 600 && !treat.finished; i++) {
      treat.update(FRAME);
      const distance = treat.object.position.distanceTo(mouthOf(dog));
      if (treat.phase !== phases.at(-1)) {
        phases.push(treat.phase);
        if (treat.phase === 'chewing') {
          expect(distance).toBeLessThan(0.02);
          // It did not jump there.
          expect(before).toBeLessThan(0.35);
          expect(treat.object.visible).toBe(true);
          const facing = Math.atan2(from.x - dog.root.position.x, from.z - dog.root.position.z);
          expect(Math.abs(wrap(facing - heading))).toBeLessThan(0.15);
        }
      }
      if (dog.action !== actions.at(-1)) actions.push(dog.action);
      before = distance;
      heading = dog.heading;
    }
    expect(phases).toEqual(['ready', 'flying', 'chewing', 'happy', 'done']);
    expect(actions).toEqual(['idle', 'catch', 'chew', 'happy', 'idle']);
    expect(treat.object.visible).toBe(false);
  });

  it('can be cancelled in the air', async () => {
    const { dog } = await standingDog(model);
    const treat = createTreatToss(dog, { from: { x: 0, y: 1.3, z: 3 } });
    for (let i = 0; i < 50; i++) treat.update(FRAME);
    expect(treat.phase).toBe('flying');
    treat.cancel();
    expect([treat.phase, treat.finished, treat.object.visible, dog.action]).toEqual(['cancelled', true, false, 'idle']);
    treat.dispose();
  });
});

/** Plays a fetch to its end and gathers what happened. */
function play(dog: Dog3D, scene: Group, fetch: Fetch, frame = FRAME) {
  const phases: FetchPhase[] = [fetch.phase];
  const head = scene.getObjectByName(BONES.head)!;
  let handover = 0;
  let heldOff = 0;
  let closest = Infinity;
  let seconds = 0;
  let last = fetch.object.position.clone();
  let jump = 0;
  while (!fetch.finished && seconds < 40) {
    const had = fetch.carried;
    fetch.update(frame);
    seconds += frame;
    if (fetch.phase !== phases.at(-1)) phases.push(fetch.phase);
    const mouth = mouthOf(dog);
    if (fetch.carried && !had) handover = fetch.object.position.distanceTo(mouth);
    if (fetch.phase === 'returning') heldOff = Math.max(heldOff, fetch.object.position.distanceTo(mouth));
    // In the air, on its way past the dog, it keeps clear of the head.
    dog.root.updateMatrixWorld(true);
    if (fetch.object.position.y > 0.3 && !fetch.carried && (fetch.phase === 'flying' || fetch.phase === 'chasing') && seconds > 0.25) {
      closest = Math.min(closest, fetch.object.position.distanceTo(head.getWorldPosition(new Vector3())));
    }
    jump = Math.max(jump, fetch.object.position.distanceTo(last));
    last = fetch.object.position.clone();
  }
  return { phases, handover, heldOff, closest, seconds, jump };
}

const THROWS = {
  left: { x: -3.5, y: 3, z: -2.5 },
  right: { x: 3.5, y: 2.5, z: -2 },
  'straight away': { x: 0.3, y: 3.5, z: -5 },
  'beyond the bounds': { x: 9, y: 4.5, z: -14 },
  'weakly, to its feet': { x: 0, y: 1.5, z: -1.5 },
  'back toward the owner': { x: 0, y: 2, z: 2 },
};

describe.each(['dog', 'dog-v2'])('a fetch by %s', (model) => {
  it.each(Object.entries(THROWS))('thrown %s goes through its phases and ends before the owner', async (_, velocity) => {
    const { scene, dog } = await standingDog(model);
    const fetch = createFetch(dog, { origin: ORIGIN, velocity, bounds: BOUNDS, owner: OWNER });
    const { landing } = fetch;
    expect(landing.x).toBeGreaterThanOrEqual(BOUNDS.minX);
    expect(landing.x).toBeLessThanOrEqual(BOUNDS.maxX);
    expect(landing.z).toBeGreaterThanOrEqual(BOUNDS.minZ);
    expect(landing.z).toBeLessThanOrEqual(BOUNDS.maxZ);
    const { phases, handover, heldOff, closest, seconds, jump } = play(dog, scene, fetch);
    expect(phases).toEqual(['flying', 'chasing', 'picking', 'returning', 'dropping', 'done']);
    expect(seconds).toBeLessThan(15);
    // The mouth gets to it, and from then on it is in the mouth.
    expect(handover).toBeLessThan(0.25);
    expect(heldOff).toBeLessThan(1e-6);
    expect(closest).toBeGreaterThan(0.3);
    // Nowhere does it leap.
    expect(jump).toBeLessThan(0.35);
    const { position } = fetch.object;
    expect(position.y).toBeLessThan(0.05);
    expect(Math.hypot(position.x - ORIGIN.x, position.z - ORIGIN.z)).toBeLessThan(0.3);
    const facing = Math.atan2(OWNER.x - dog.root.position.x, OWNER.z - dog.root.position.z);
    expect(Math.abs(wrap(facing - dog.heading))).toBeLessThan(0.2);
    expect(dog.action).toBe('happy');
    expect(dog.groundSpeed).toBe(0);
  });

  it('sits at the end when asked, and runs the same on a slow screen, and the same every time', async () => {
    const ends: number[][] = [];
    for (const frame of [FRAME, FRAME, 0.1]) {
      const { scene, dog } = await standingDog(model);
      const fetch = createFetch(dog, { origin: ORIGIN, velocity: THROWS.left, bounds: BOUNDS, owner: OWNER, finish: 'sit' });
      play(dog, scene, fetch, frame);
      expect(dog.action).toBe('sit');
      ends.push([fetch.object.position.x, fetch.object.position.z, dog.root.position.x, dog.root.position.z]);
    }
    expect(ends[1]).toEqual(ends[0]);
    ends[2]!.forEach((value, i) => expect(value).toBeCloseTo(ends[0]![i]!, 1));
  });

  it('also fetches for a small dog that was lying down', async () => {
    const { scene, dog } = await standingDog(model);
    dog.root.scale.setScalar(0.6);
    dog.setAction('lie');
    run(dog, 3);
    const fetch = createFetch(dog, { origin: ORIGIN, velocity: THROWS['straight away'], bounds: BOUNDS, owner: OWNER });
    const { phases, handover, heldOff } = play(dog, scene, fetch);
    expect(phases.at(-1)).toBe('done');
    expect(handover).toBeLessThan(0.2);
    expect(heldOff).toBeLessThan(1e-6);
    expect(Math.hypot(fetch.object.position.x - ORIGIN.x, fetch.object.position.z - ORIGIN.z)).toBeLessThan(0.25);
  });

  it.each<FetchPhase>(['flying', 'chasing', 'picking', 'returning', 'dropping'])('can be cancelled while %s', async (phase) => {
    const { dog } = await standingDog(model);
    const fetch = createFetch(dog, { origin: ORIGIN, velocity: THROWS['straight away'], bounds: BOUNDS });
    for (let i = 0; i < 1500 && fetch.phase !== phase; i++) fetch.update(FRAME);
    for (let i = 0; i < 20; i++) fetch.update(FRAME);
    expect(fetch.phase).toBe(phase);
    fetch.cancel();
    expect([fetch.phase, fetch.finished, fetch.carried, fetch.object.visible, dog.action]).toEqual(['cancelled', true, false, false, 'idle']);
    const at = { ...dog.root.position };
    fetch.update(FRAME);
    run(dog, 2);
    expect(dog.groundSpeed).toBe(0);
    expect({ ...dog.root.position }).toEqual(at);
    for (const leg of LEGS) expect(dog.footContact(leg).down).toBe(true);
    fetch.dispose();
  });
});

describe('a flick on the screen', () => {
  const view = { pointsPerUnit: 100 };

  it('upward goes away and up, and sideways goes sideways', () => {
    const throwUp = flingThrow({ x: 0, y: -1000 }, view);
    expect(throwUp).toEqual({ x: 0, y: FLING.up.share * 10, z: -FLING.away.share * 10 });
    const right = flingThrow({ x: 600, y: -600 }, view);
    expect(right.x).toBeGreaterThan(0);
    expect(right.z).toBeLessThan(0);
    expect(flingThrow({ x: -600, y: -600 }, view).x).toBe(-right.x);
  });

  it('is capped, and a downward or broken one is a weak toss', () => {
    expect(flingThrow({ x: 1e6, y: -1e6 }, view)).toEqual({ x: FLING.side.most, y: FLING.up.most, z: -FLING.away.most });
    const weak = { x: 0, y: FLING.up.least, z: -FLING.away.least };
    expect(flingThrow({ x: 0, y: 900 }, view)).toEqual(weak);
    expect(flingThrow({ x: Number.NaN, y: Number.NaN }, view)).toEqual(weak);
  });

  it('follows whichever axis is depth, with the right of the viewer on the right', () => {
    const fling = { x: 500, y: -1000 };
    const [side, far] = [2, 5];
    expect(flingThrow(fling, view)).toMatchObject({ x: side, z: -far });
    expect(flingThrow(fling, { ...view, depth: '+z' })).toMatchObject({ x: -side, z: far });
    expect(flingThrow(fling, { ...view, depth: '-x' })).toMatchObject({ x: -far, z: -side });
    expect(flingThrow(fling, { ...view, depth: '+x' })).toMatchObject({ x: far, z: side });
  });
});
