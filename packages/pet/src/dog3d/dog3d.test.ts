import { readFileSync } from 'node:fs';
import { Quaternion, SkinnedMesh, Vector3, type BufferAttribute, type Group } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import { BONES, LEGS, type LegName } from './bones.js';
import { createDog3D, type Dog3D } from './dog3d.js';
import { smooth } from './gait.js';
import type { ActionName } from './pose.js';

const FRAME = 1 / 60;
/** From the nose to the root of the tail, in units of the model. Less than its whole length, so this is strict. */
const BODY_LENGTH = 1.7;

/** The real model without its picture, which needs a browser to decode. */
async function loadTestModel(model: string): Promise<Group> {
  const file = readFileSync(new URL(`../../assets/3d/${model}.glb`, import.meta.url));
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

/** The point of the mesh on the sole of each paw that is nearest to where the foot is planted. */
function soles(scene: Group, dog: Dog3D): Record<LegName, () => Vector3> {
  let mesh: SkinnedMesh | undefined;
  scene.traverse((object) => {
    if (object instanceof SkinnedMesh) mesh = object;
  });
  const { position } = mesh!.geometry.attributes;
  scene.parent!.updateMatrixWorld(true);
  const at = new Vector3();
  return Object.fromEntries(
    LEGS.map((leg) => {
      const contact = dog.footContact(leg);
      let best = 0;
      let nearest = Infinity;
      for (let i = 0; i < position!.count; i++) {
        mesh!.getVertexPosition(i, at).applyMatrix4(mesh!.matrixWorld);
        const distance = Math.hypot(at.x - contact.x, at.y, at.z - contact.z);
        if (distance < nearest) [best, nearest] = [i, distance];
      }
      return [leg, () => mesh!.getVertexPosition(best, new Vector3()).applyMatrix4(mesh!.matrixWorld)];
    }),
  ) as Record<LegName, () => Vector3>;
}

/**
 * Plays `seconds` of something and returns how far a planted paw moved at most, over the ground the host moves
 * past it, as a share of the body's length.
 */
async function slide(model: string, seconds: number, drive: (dog: Dog3D, frame: number) => void, skip?: LegName) {
  const scene = await loadTestModel(model);
  const dog = createDog3D(scene, () => 0.5);
  const sole = soles(scene, dog);
  const from = new Map<LegName, Vector3>();
  // What a host does: it adds up `groundSpeed`, and knows nothing else about where the dog is.
  const host = new Vector3();
  let most = 0;
  let travelled = 0;
  let where = '';
  for (let frame = 0; frame < seconds / FRAME; frame++) {
    drive(dog, frame);
    dog.update(FRAME);
    host.x += dog.groundSpeed * Math.sin(dog.travelDirection) * FRAME;
    host.z += dog.groundSpeed * Math.cos(dog.travelDirection) * FRAME;
    travelled += dog.groundSpeed * FRAME;
    scene.parent!.updateMatrixWorld(true);
    for (const leg of LEGS) {
      if (leg === skip) continue;
      if (!dog.footContact(leg).down) {
        from.delete(leg);
        continue;
      }
      const at = sole[leg]().add(host);
      const start = from.get(leg) ?? at;
      from.set(leg, start);
      const moved = Math.hypot(at.x - start.x, at.z - start.z) / BODY_LENGTH;
      if (moved > most) [most, where] = [moved, `${leg} at frame ${frame}`];
    }
  }
  if (process.env.SLIDE) console.log(expect.getState().currentTestName, (most * 100).toFixed(2) + '%', where);
  return { most, travelled };
}

/** The speed a host sets off and stops with. */
const ramp = (dog: Dog3D, frame: number, from: number, to: number) =>
  dog.walkSpeed * smooth(Math.min(1, Math.max(0, (frame - from) / 30))) * (1 - smooth(Math.min(1, Math.max(0, (frame - to) / 30))));

describe.each(['dog', 'dog-v2'])('planted paws of %s', (model) => {
  it('stay where they are through a walk', async () => {
    const { most, travelled } = await slide(model, 6, (dog) => dog.setAction('walk'));
    expect(travelled).toBeGreaterThan(6);
    expect(most).toBeLessThan(0.01);
  });

  it('stay where they are when the host moves the dog sideways of its nose, setting off and stopping', async () => {
    const { most } = await slide(model, 6, (dog, frame) => {
      if (frame === 0) dog.setHeading(1.36, true);
      dog.setTravel(ramp(dog, frame, 30, 260), Math.PI / 2);
    });
    expect(most).toBeLessThan(0.01);
  });

  it('stay where they are through a turn on the spot', async () => {
    const { most } = await slide(model, 4, (dog, frame) => {
      if (frame === 0) dog.setHeading(1.36, true);
      if (frame >= 30) dog.setHeading(Math.max(-1.36, 1.36 - ((frame - 30) / 90) * 2.72));
    });
    expect(most).toBeLessThan(0.01);
  });

  it.each<ActionName>(['idle', 'sit', 'lie', 'happy', 'bark', 'beg', 'sulk', 'spin', 'pant', 'speak'])('stay where they are into and out of "%s"', async (action) => {
    const { most } = await slide(
      model,
      7,
      (dog, frame) => {
        if (frame === 60) dog.setAction(action);
        if (frame === 270) dog.setAction('idle');
      },
      action === 'beg' ? 'frontLeft' : undefined,
    );
    expect(most).toBeLessThan(0.01);
  });
});

describe.each(['dog', 'dog-v2'])('%s', (model) => {
  it('never jumps, whatever action follows which', async () => {
    const scene = await loadTestModel(model);
    const dog = createDog3D(scene, () => 0.5);
    const bones = [...LEGS.flatMap((leg) => [...BONES[leg]]), BONES.trunk, BONES.chest, BONES.head].map((name) => scene.getObjectByName(name)!);
    const places = () => bones.map((bone) => bone.getWorldPosition(new Vector3()));
    dog.update(FRAME);
    dog.root.updateMatrixWorld(true);
    let before = places();
    let most = 0;
    let where = '';
    const actions: ActionName[] = ['sit', 'lie', 'happy', 'sulk', 'bark', 'beg', 'walk', 'sit', 'spin', 'beg', 'idle', 'lie', 'walk', 'speak', 'walk', 'lie', 'sit', 'sulk', 'pant', 'held', 'fall', 'idle', 'crouch', 'fall', 'walk', 'startle', 'fall', 'sit', 'held', 'beg', 'idle'];
    // Long enough to arrive, and then again so fast that one blend cuts into the last.
    for (const frames of [100, 9]) {
      for (const action of actions) {
        dog.setAction(action);
        for (let i = 0; i < frames; i++) {
          dog.update(FRAME);
          dog.root.updateMatrixWorld(true);
          const now = places();
          now.forEach((at, b) => {
            const moved = at.distanceTo(before[b]!);
            if (moved > most) [most, where] = [moved, `${bones[b]!.name} in ${action}, frame ${i} of ${frames}`];
          });
          before = now;
        }
      }
    }
    if (process.env.SLIDE) console.log('fastest', model, most.toFixed(3), where);
    // The tail is left out: its tip covers 0.2 in a frame when it wags fast. A walking paw covers about 0.07.
    expect(most, where).toBeLessThan(0.15);
  });

  /** Plays an action and records the height of a bone in every frame. */
  async function heights(action: ActionName, bone: string, frames: number, warm?: ActionName) {
    const scene = await loadTestModel(model);
    const dog = createDog3D(scene, () => 0.5);
    if (warm) dog.setAction(warm);
    for (let i = 0; i < 150; i++) dog.update(FRAME);
    dog.setAction(action);
    const at = new Vector3();
    return Array.from({ length: frames }, () => {
      dog.update(FRAME);
      dog.root.updateMatrixWorld(true);
      return scene.getObjectByName(bone)!.getWorldPosition(at).y;
    });
  }
  const rise = (ys: number[]) => Math.max(...ys.map((y, i) => y - Math.min(...ys.slice(0, i + 1))));
  const halfWay = (ys: number[]) => ys.findIndex((y) => y < (ys[0]! + ys.at(-1)!) / 2);

  it.each<ActionName>(['lie', 'sulk'])('goes down to "%s" in one movement, the chest before the hips', async (action) => {
    const [chest, hips] = [await heights(action, BONES.chest, 110), await heights(action, BONES.hindLeft[0], 110)];
    expect(rise(chest)).toBeLessThan(0.03);
    expect(rise(hips)).toBeLessThan(0.03);
    expect(halfWay(hips) - halfWay(chest)).toBeGreaterThan(12);
  });

  it('comes to a stop before it sits down out of a walk', async () => {
    const hips = await heights('sit', BONES.hindLeft[0], 200, 'walk');
    const standing = Math.min(...hips.slice(0, 20));
    expect(standing).toBeGreaterThan(0.85 * hips[0]!);
    expect(hips.at(-1)!).toBeLessThan(0.6 * hips[0]!);
  });

  it('holds its head much lower when it sulks than when it lies', async () => {
    const [lying, sulking] = [(await heights('lie', BONES.head, 200)).at(-1)!, (await heights('sulk', BONES.head, 200)).at(-1)!];
    expect(sulking).toBeLessThan(0.75 * lying);
  });

  /** How high the skin of a bone reaches, drawn. */
  function extent(scene: Group, name: string): { low: number; high: number } {
    let mesh: SkinnedMesh | undefined;
    scene.traverse((object) => {
      if (object instanceof SkinnedMesh) mesh = object;
    });
    const { position, skinIndex, skinWeight } = mesh!.geometry.attributes as Record<string, BufferAttribute>;
    const at = new Vector3();
    const found = { low: Infinity, high: -Infinity };
    for (let i = 0; i < position!.count; i++) {
      const own = [0, 1, 2, 3].some((k) => skinWeight!.getComponent(i, k) > 0.5 && mesh!.skeleton.bones[skinIndex!.getComponent(i, k)]!.name === name);
      if (!own) continue;
      const { y } = mesh!.getVertexPosition(i, at).applyMatrix4(mesh!.matrixWorld);
      found.low = Math.min(found.low, y);
      found.high = Math.max(found.high, y);
    }
    return found;
  }

  it('hangs by its scruff, which stays where the hand is, with its feet off the ground', async () => {
    const scene = await loadTestModel(model);
    const dog = createDog3D(scene, () => 0.5);
    dog.setAction('held');
    for (let i = 0; i < 40; i++) dog.update(FRAME);
    dog.drag(4);
    for (let i = 0; i < 18; i++) {
      dog.update(FRAME);
      expect(dog.scruff.x).toBeCloseTo(0, 5);
      expect(dog.scruff.y).toBeCloseTo(dog.grip.high, 5);
    }
    // The body stays behind the hand, and no foot is held to the ground.
    expect(dog.root.children[0]!.rotation.z).toBeLessThan(-0.15);
    for (const leg of LEGS) expect(dog.footContact(leg)).toMatchObject({ down: false });
    // The chest hangs above the hips, and the head is not pulled up.
    dog.root.updateMatrixWorld(true);
    const y = (name: string) => scene.getObjectByName(name)!.getWorldPosition(new Vector3()).y;
    expect(y(BONES.chest) - y(BONES.hindLeft[0])).toBeGreaterThan(0.3);

    dog.drag(0, dog.grip.low);
    for (let i = 0; i < 60; i++) dog.update(FRAME);
    expect(dog.scruff.y).toBeCloseTo(dog.grip.low, 5);

    dog.setAction('idle');
    for (let i = 0; i < 120; i++) dog.update(FRAME);
    for (const leg of LEGS) {
      expect(dog.footContact(leg)).toMatchObject({ down: true });
      expect(Math.abs(dog.footContact(leg).y)).toBeLessThan(0.01);
    }
  });

  it('waves a paw as high as the middle of its face, beside it, and stays seated', async () => {
    const scene = await loadTestModel(model);
    const dog = createDog3D(scene, () => 0.5);
    dog.setAction('beg');
    for (let i = 0; i < 145; i++) dog.update(FRAME);
    let best = { paw: -Infinity, share: 0, x: 0 };
    for (let i = 0; i < 40; i++) {
      dog.update(FRAME);
      dog.root.updateMatrixWorld(true);
      const contact = dog.footContact('frontLeft');
      if (contact.y <= best.paw) continue;
      const head = extent(scene, BONES.head);
      best = { paw: contact.y, share: (contact.y - head.low) / (head.high - head.low), x: contact.x };
      for (const leg of ['frontRight', 'hindLeft', 'hindRight'] as const) expect(dog.footContact(leg).down).toBe(true);
    }
    expect(best.share).toBeGreaterThan(0.4);
    expect(best.share).toBeLessThan(0.85);
    expect(best.x).toBeGreaterThan(0.2);
  });

  it('turns through every heading on the way and never mirrors', async () => {
    const dog = createDog3D(await loadTestModel(model));
    dog.setHeading(Math.PI / 2, true);
    dog.update(FRAME);
    dog.setHeading(-Math.PI / 2);
    let before = dog.heading;
    for (let i = 0; i < 180; i++) {
      dog.update(FRAME);
      expect(dog.heading).toBeLessThanOrEqual(before + 1e-9);
      expect(before - dog.heading).toBeLessThan(0.06);
      before = dog.heading;
    }
    expect(dog.heading).toBeCloseTo(-Math.PI / 2, 2);
  });

  it('spins once around and then stands', async () => {
    const dog = createDog3D(await loadTestModel(model));
    dog.setAction('spin');
    for (let i = 0; i < 300; i++) dog.update(FRAME);
    expect(dog.action).toBe('idle');
    expect(dog.heading).toBeCloseTo(2 * Math.PI, 1);
  });

  it('spins also when the host keeps saying which way to face, and does not unwind it later', async () => {
    const dog = createDog3D(await loadTestModel(model));
    dog.setHeading(0.3, true);
    dog.setAction('spin');
    for (let i = 0; i < 300; i++) {
      dog.setHeading(0.3);
      dog.update(FRAME);
    }
    expect(dog.heading).toBeCloseTo(0.3 + 2 * Math.PI, 1);
    dog.setHeading(-0.3);
    for (let i = 0; i < 120; i++) dog.update(FRAME);
    expect(dog.heading).toBeCloseTo(-0.3 + 2 * Math.PI, 1);
  });

  it('does not finish a spin in the hand', async () => {
    for (const frames of [35, 75]) {
      const dog = createDog3D(await loadTestModel(model));
      dog.setHeading(0.3, true);
      dog.setAction('spin');
      for (let i = 0; i < frames; i++) dog.update(FRAME);
      const from = dog.heading;
      dog.setAction('held');
      for (let i = 0; i < 90; i++) {
        dog.setHeading(0.3);
        dog.update(FRAME);
      }
      expect(Math.cos(dog.heading - 0.3)).toBeGreaterThan(0.99);
      expect(Math.abs(dog.heading - from)).toBeLessThan(Math.PI + 0.2);
    }
  });

  it('turns its head to what it looks at, but not farther than a neck goes', async () => {
    const scene = await loadTestModel(model);
    const dog = createDog3D(scene, () => 0.9);
    const head = scene.getObjectByName(BONES.head)!;
    const rest = head.getWorldQuaternion(new Quaternion());
    const look = () => {
      const nose = new Vector3(0, 0, 1).applyQuaternion(head.getWorldQuaternion(new Quaternion()).multiply(rest.clone().invert()));
      return Math.atan2(nose.x, nose.z);
    };
    const yawTo = (x: number, z: number) => {
      dog.lookAt({ x, y: 1.3, z });
      for (let i = 0; i < 120; i++) dog.update(FRAME);
      dog.root.updateMatrixWorld(true);
      return look();
    };
    const ahead = yawTo(0, 10);
    expect(yawTo(10, 10) - ahead).toBeCloseTo(Math.PI / 4, 1);
    expect(yawTo(-10, 10) - ahead).toBeCloseTo(-Math.PI / 4, 1);
    // Behind its back it stays at the limit.
    expect(yawTo(10, -6) - ahead).toBeCloseTo(1.25, 1);
    // And it lets go softly when there is nothing to look at any more.
    dog.lookAt(null);
    dog.update(FRAME);
    dog.root.updateMatrixWorld(true);
    expect(look()).toBeGreaterThan(1.1);
    for (let i = 0; i < 90; i++) dog.update(FRAME);
    dog.root.updateMatrixWorld(true);
    expect(Math.abs(look() - ahead)).toBeLessThan(0.2);
  });

  it('says which bone is missing', async () => {
    const scene = await loadTestModel(model);
    scene.getObjectByName(BONES.head)!.name = 'Skull';
    expect(() => createDog3D(scene)).toThrow(/"Head"/);
  });
});
