/** How the camera sees the dog: framed the same whatever the size of the model. */

/** A long lens, in degrees: a short one would make the near paws slide against the far ones. */
export const LENS = 16;
/** How far the camera looks down. */
const DOWN = (11 * Math.PI) / 180;

export interface DogView {
  /** Screen px per unit of the model, for a grown dog. */
  unit: number;
  /** Height of the middle of the picture. */
  middle: number;
  /** Where a height above the ground, in the middle of the dog, is seen: px from the top of the canvas. */
  rowOf(y: number): number;
  /** Where the owner's eyes are, in the dog's axes: where the camera is. */
  owner: { x: number; y: number; z: number };
  /** A point in front of the dog that is seen at this place of the canvas, in px from its top left. */
  pointAt(x: number, y: number): { x: number; y: number; z: number };
}

/** For a canvas `size` px wide and a dog `length` units long. */
export function dogView(size: number, length: number): DogView {
  const width = 1.1 * length;
  const unit = size / width;
  // This puts the paws of a dog that faces the camera just above the lower edge.
  const middle = 0.395 * width;
  const distance = width / 2 / Math.tan((LENS * Math.PI) / 360);
  return {
    unit,
    middle,
    owner: { x: 0, y: middle + distance * Math.sin(DOWN), z: distance * Math.cos(DOWN) },
    rowOf: (y) => size / 2 + (middle - y) * unit * Math.cos(DOWN),
    // So far in front that a pointer beside the dog turns its head by half of what it can.
    pointAt: (x, y) => ({ x: (x - size / 2) / unit, y: middle - (y - size / 2) / unit, z: 1.3 * length }),
  };
}
