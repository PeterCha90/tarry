import {
  AnimationState,
  Pose,
  parseAtlas,
  readSkeletonBinary,
  readSkeletonJson,
  type PoseQuad,
  type Skeleton,
  type TrackEntry,
} from '../vendor/rigby2d/core/index.js';

/** `skeleton` is JSON text or the bytes of a binary skeleton file. */
export interface PetAssets {
  skeleton: Uint8Array | string;
  atlas: string;
}

export interface PetPlayerOptions {
  skin: string;
  growth: number;
}

export type PetQuad = PoseQuad;

export class PetLoadError extends Error {
  override readonly name = 'PetLoadError';

  constructor(
    readonly part: 'skeleton' | 'atlas' | 'skin',
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/** Track 0 runs the animation being played; track 1 is frozen on `age` to shape the body. */
const BASE_TRACK = 0;
const AGE_TRACK = 1;
const AGE_ANIMATION = 'age';
const MAX_STEP_SECONDS = 0.1;

const clampGrowth = (value: number) => (value > 0 ? Math.min(value, 1) : 0);

function readSkeleton(source: Uint8Array | string): Skeleton {
  try {
    const json: unknown = typeof source === 'string' ? JSON.parse(source) : readSkeletonBinary(source);
    return readSkeletonJson(json, 'pet').skeleton;
  } catch (cause) {
    throw new PetLoadError('skeleton', `cannot read the skeleton: ${(cause as Error).message}`, { cause });
  }
}

/** The parts of Rigby2D's skeleton model that say which images a skin draws. */
interface SkinModel {
  slots: { attachments: Attachment[] }[];
  findSkin(name: string): { slots: { slot: number; attachments: Attachment[] }[] } | undefined;
}

interface Attachment {
  name: string;
  type: string;
  image: string;
  sequence?: { count?: number; start?: number; digits?: number };
}

/** Atlas region names an attachment draws. Shapes such as bounding boxes draw none. */
function imagesOf({ type, image, sequence }: Attachment): string[] {
  if (type !== 'region' && type !== 'mesh' && type !== 'linkedmesh') return [];
  if (!sequence) return [image];
  const { count = 1, start = 1, digits = 0 } = sequence;
  // Frame names as Rigby2D builds them: the image name plus a zero-padded number.
  return Array.from({ length: Math.max(1, count) }, (_, frame) => image + String(start + frame).padStart(digits, '0'));
}

/**
 * Checks that the atlas has every image the skin can show, not only those of the setup pose. This
 * also rejects text that is not an atlas, which the parser accepts without complaint.
 */
function checkAtlas(text: string, skeleton: SkinModel, skin: string): void {
  const regions = new Set(
    parseAtlas(text).pages.flatMap((page) => page.regions.map((r) => (r.index >= 0 ? `${r.name}${r.index}` : r.name))),
  );
  // The skin's attachments replace the default skin's of the same slot and name.
  const shown = new Map<string, Attachment>();
  skeleton.slots.forEach((slot, i) => {
    for (const attachment of slot.attachments) shown.set(`${i}/${attachment.name}`, attachment);
  });
  for (const { slot, attachments } of skeleton.findSkin(skin)!.slots) {
    for (const attachment of attachments) shown.set(`${slot}/${attachment.name}`, attachment);
  }
  const missing = [...shown.values()].flatMap(imagesOf).find((image) => !regions.has(image));
  if (missing !== undefined) throw new PetLoadError('atlas', `the atlas has no "${missing}" region`);
}

export class PetPlayer {
  readonly #skeleton: Skeleton;
  readonly #pose: Pose;
  readonly #state = new AnimationState();
  readonly #age: TrackEntry;
  #growth = 0;

  private constructor(skeleton: Skeleton, growth: number) {
    this.#skeleton = skeleton;
    this.#pose = new Pose(skeleton);
    const entry = this.#state.setAnimation(skeleton, AGE_TRACK, AGE_ANIMATION, false);
    if (!entry) throw new PetLoadError('skeleton', `the skeleton has no "${AGE_ANIMATION}" animation`);
    entry.timeScale = 0;
    this.#age = entry;
    this.setGrowth(growth);
    this.update(0);
  }

  static load(assets: PetAssets, options: PetPlayerOptions): PetPlayer {
    const skeleton = readSkeleton(assets.skeleton);
    if (!skeleton.findSkin(options.skin)) {
      throw new PetLoadError('skin', `the skeleton has no "${options.skin}" skin`);
    }
    checkAtlas(assets.atlas, skeleton as unknown as SkinModel, options.skin);
    skeleton.skin = options.skin;
    return new PetPlayer(skeleton, options.growth);
  }

  get skeleton(): unknown {
    return this.#skeleton;
  }

  get pose(): unknown {
    return this.#pose;
  }

  get animations(): readonly string[] {
    return this.#skeleton.animations.map((animation) => animation.name);
  }

  get skins(): readonly string[] {
    return this.#skeleton.skins.map((skin) => skin.name);
  }

  /** How big to draw the puppy. Not applied to the pose or `quads()`: the renderer's zoom does it. */
  get scale(): number {
    return 0.6 + 0.4 * this.#growth;
  }

  play(animation: string, loop: boolean, crossfade = 0): void {
    if (!this.#state.setAnimation(this.#skeleton, BASE_TRACK, animation, loop, crossfade)) {
      throw new Error(`unknown animation "${animation}"`);
    }
  }

  /** The pose follows on the next `update`. */
  setGrowth(value: number): void {
    this.#growth = clampGrowth(value);
    // The `age` animation is one second long, so growth is also the time to hold it at.
    this.#age.time = this.#growth;
  }

  update(dtSeconds: number): void {
    this.#state.update(this.#skeleton, Math.min(dtSeconds, MAX_STEP_SECONDS));
    this.#state.apply(this.#skeleton, this.#pose);
  }

  quads(): PetQuad[] {
    return this.#pose.quads(this.#skeleton);
  }
}
