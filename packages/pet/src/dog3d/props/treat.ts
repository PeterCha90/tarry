import { Color, CylinderGeometry, Group, Mesh, SphereGeometry } from 'three';
import { paint, paintedMaterial } from './paint.js';

/** Length of the biscuit, as a share of the length of the dog. */
const SIZE = 0.11;

/**
 * A small bone-shaped biscuit. Its middle is its origin and it lies along X, as it sits across a muzzle. `dogLength`
 * is `dog.size.length`: the treat is in the units of the model.
 */
export function createTreatMesh(dogLength: number): Group {
  const length = SIZE * dogLength;
  const knob = 0.18 * length;
  const dough = new Color('#8a5630');
  const crumb = new Color('#a86f3f');
  const colour = (x: number, y: number, z: number) => (Math.sin(61 * x / length) * Math.sin(47 * y / length + 2) * Math.sin(53 * z / length + 1) > 0.25 ? crumb : dough);
  const material = paintedMaterial();
  const group = new Group();
  const shaft = new CylinderGeometry(0.7 * knob, 0.7 * knob, length - 2 * knob, 12).rotateZ(Math.PI / 2);
  group.add(new Mesh(paint(shaft, colour), material));
  for (const end of [-1, 1]) {
    for (const side of [-1, 1]) {
      const ball = new SphereGeometry(knob, 12, 8).translate(end * (length / 2 - knob), 0, side * 0.62 * knob);
      group.add(new Mesh(paint(ball, colour), material));
    }
  }
  return group;
}
