import { Color, ExtrudeGeometry, Group, Mesh, Shape, Vector2, Vector3 } from 'three';
import { paint, paintedMaterial } from './paint.js';

/** From tip to tip, as a share of the length of the dog. */
const SPAN = 0.29;

export interface BoomerangMesh {
  /** The origin is the inside of the bend, where a mouth holds it. It lies flat, the arms going out to X and back to -Z. */
  object: Group;
  /** The middle of it, from the origin: what it spins about. */
  middle: Vector3;
  /** From the origin down to its underside: how high the origin is when it lies on the ground. */
  halfThickness: number;
  span: number;
}

export function createBoomerangMesh(dogLength: number): BoomerangMesh {
  const half = (SPAN * dogLength) / 2;
  const thickness = 0.15 * half;
  // The middle line of the two arms, with a rounded bend, and how wide the wood is along it.
  const line = (s: number) => new Vector2(half * s, -0.55 * half * (Math.sqrt(s * s + 0.05) - Math.sqrt(0.05)));
  const width = (s: number) => 0.34 * half * (1 - 0.2 * s * s) * Math.sqrt(Math.max(0, 1 - Math.abs(s) ** 10));
  const STEPS = 40;
  const edge = (side: number) =>
    Array.from({ length: STEPS + 1 }, (_, i) => {
      // Closer together at the tips, which are round.
      const s = -Math.cos((Math.PI * i) / STEPS);
      const along = line(s + 0.001).sub(line(s - 0.001)).normalize();
      return line(s).add(new Vector2(-along.y, along.x).multiplyScalar((side * width(s)) / 2));
    });
  const outline = new Shape([...edge(1), ...edge(-1).reverse().slice(1, -1)]);
  const bevel = 0.25 * thickness;
  const geometry = new ExtrudeGeometry(outline, { depth: thickness - 2 * bevel, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 1 });
  // From the plane of the outline to lying flat, its thickness up and down.
  geometry.translate(0, 0, -(thickness - 2 * bevel) / 2).rotateX(Math.PI / 2);
  const wood = new Color('#2f8c8a');
  const stripe = new Color('#f6e4b8');
  paint(geometry, (x) => {
    const out = Math.abs(x) / half;
    return out > 0.78 || (out > 0.52 && out < 0.64) ? stripe : wood;
  });
  const object = new Group();
  object.add(new Mesh(geometry, paintedMaterial()));
  geometry.computeBoundingBox();
  const middle = geometry.boundingBox!.getCenter(new Vector3());
  return { object, middle, halfThickness: thickness / 2, span: 2 * half };
}
