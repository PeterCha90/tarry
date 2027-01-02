import { BufferAttribute, Color, type BufferGeometry, MeshBasicMaterial, Vector3 } from 'three';

const LIGHT = new Vector3(0.35, 0.85, 0.4).normalize();
const normal = new Vector3();

/**
 * Colours a shape by where each point is, with a light from above and in front painted in. The materials of the
 * dog are unlit, and a host need not have a light.
 */
export function paint(geometry: BufferGeometry, colourAt: (x: number, y: number, z: number) => Color): BufferGeometry {
  const { position, normal: normals } = geometry.attributes;
  const colours = new Float32Array(position!.count * 3);
  for (let i = 0; i < position!.count; i++) {
    const lit = 0.66 + 0.34 * Math.max(0, normal.fromBufferAttribute(normals as BufferAttribute, i).dot(LIGHT));
    const colour = colourAt(position!.getX(i), position!.getY(i), position!.getZ(i));
    colours.set([colour.r * lit, colour.g * lit, colour.b * lit], 3 * i);
  }
  geometry.setAttribute('color', new BufferAttribute(colours, 3));
  return geometry;
}

export const paintedMaterial = () => new MeshBasicMaterial({ vertexColors: true });
