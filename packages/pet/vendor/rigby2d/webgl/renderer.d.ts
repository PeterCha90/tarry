// Tarry's declarations for the parts of the vendored WebGL renderer it uses (not upstream code).
import type { AtlasPage } from '../core/index.js';

/** Image name to texture, made by `atlasTextures`. */
export type TextureLookup = (image: string) => unknown;

export class WebGLRenderer {
  constructor(gl: WebGLRenderingContext | WebGL2RenderingContext);
  /** `pageImages` maps the atlas page file names to loaded images. */
  atlasTextures(atlas: { pages: AtlasPage[] }, pageImages: Record<string, TexImageSource> | Map<string, TexImageSource>): TextureLookup;
  /** Centers world point (x, y) with `zoom` pixels per unit. Does not clear the canvas. */
  begin(width: number, height: number, camera?: { x: number; y: number; zoom: number }): void;
  /** `skeleton` and `pose` are `PetPlayer.skeleton` and `PetPlayer.pose`. */
  drawSkeleton(skeleton: unknown, pose: unknown, textures: TextureLookup): void;
  end(): void;
  dispose(): void;
}
