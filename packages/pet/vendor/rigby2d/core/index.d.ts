// Tarry's declarations for the parts of the vendored Rigby2D runtime it uses (not upstream code).

export type BlendMode = 'normal' | 'additive' | 'multiply' | 'screen';

interface Drawable {
  slot: number;
  /** Name of the atlas region to draw. */
  image: string;
  attachment: { name: string; type?: string };
  /** World coordinates, y up. */
  positions: [number, number][];
  /** 0..1 inside the image, not inside the atlas page (`atlasLookup` does that mapping). */
  uvs: [number, number][];
  /** Tint as [r, g, b, a], each 0..1. */
  color: number[];
  blend: BlendMode;
}

/** One element of `Pose.quads()`. A region's corners are top-left, top-right, bottom-right, bottom-left. */
export type PoseQuad = (Drawable & { kind: 'region' }) | (Drawable & { kind: 'mesh'; triangles: number[] });

export class Skeleton {
  skin: string | null;
  skins: { name: string }[];
  animations: { name: string; duration: number }[];
  findSkin(name: string): { name: string } | undefined;
  boneIndex(name: string): number;
}

export class Pose {
  constructor(skeleton: Skeleton);
  quads(skeleton: Skeleton): PoseQuad[];
}

export interface TrackEntry {
  time: number;
  timeScale: number;
}

export class AnimationState {
  /** Returns null when the skeleton has no animation of that name. */
  setAnimation(skeleton: Skeleton, track: number, name: string, looping: boolean, mix?: number): TrackEntry | null;
  update(skeleton: Skeleton, dtSeconds: number): void;
  apply(skeleton: Skeleton, pose: Pose): void;
}

export function readSkeletonJson(json: unknown, name?: string): { skeleton: Skeleton; warnings: string[] };
export function readSkeletonBinary(bytes: Uint8Array): unknown;

export interface AtlasPage {
  name: string;
  width: number;
  height: number;
  filter: string[];
  pma: boolean;
  regions: { name: string; index: number; x: number; y: number; width: number; height: number; rotate: number }[];
}

export function parseAtlas(text: string): { pages: AtlasPage[] };
