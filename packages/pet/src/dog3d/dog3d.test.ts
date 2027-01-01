import { readFileSync } from 'node:fs';
import { SkinnedMesh, Vector3, type Group } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import { LEGS, type LegName } from './bones.js';
import { createDog3D, type Dog3D } from './dog3d.js';
import { smooth } from './gait.js';
import type { ActionName } from './pose.js';

const FRAME = 1 / 60;
/** From the nose to the root of the tail, in units of the model. Less than its whole length, so this is strict. */
const BODY_LENGTH = 2;

/** The real model without its picture, which needs a browser to decode. */
async function loadTestModel(): Promise<Group> {
  const file = readFileSync(new URL('../../assets/3d/dog.glb', import.meta.url));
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
async function slide(seconds: number, drive: (dog: Dog3D, frame: number) => void, skip?: LegName) {
  const scene = await loadTestModel();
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

describe('planted paws', () => {
  it('stay where they are through a walk', async () => {
    const { most, travelled } = await slide(6, (dog) => dog.setAction('walk'));
    expect(travelled).toBeGreaterThan(6);
    expect(most).toBeLessThan(0.01);
  });

  it('stay where they are when the host moves the dog sideways of its nose, setting off and stopping', async () => {
    const { most } = await slide(6, (dog, frame) => {
      if (frame === 0) dog.setHeading(1.36, true);
      dog.setTravel(ramp(dog, frame, 30, 260), Math.PI / 2);
    });
    expect(most).toBeLessThan(0.01);
  });

  it('stay where they are through a turn on the spot', async () => {
    const { most } = await slide(4, (dog, frame) => {
      if (frame === 0) dog.setHeading(1.36, true);
      if (frame >= 30) dog.setHeading(Math.max(-1.36, 1.36 - ((frame - 30) / 90) * 2.72));
    });
    expect(most).toBeLessThan(0.01);
  });

  it.each<ActionName>(['idle', 'sit', 'lie', 'happy', 'bark', 'beg', 'sulk', 'spin'])('stay where they are into and out of "%s"', async (action) => {
    const { most } = await slide(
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
