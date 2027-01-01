import { useEffect, useRef, type JSX } from 'react';
import { parseAtlas, WebGLRenderer, type PetPlayer } from '@tarry/pet';
import atlasText from '@tarry/pet/assets/puppy.atlas?raw';
import pageUrl from '@tarry/pet/assets/puppy.png?url';
import frontUrl from '@tarry/pet/assets/turn/front.png?url';
import quarterUrl from '@tarry/pet/assets/turn/quarter.png?url';
import { rigRest, spriteRect, turnView } from './turn';

/** Farthest the grown puppy reaches from its root bone to either side, in skeleton units. */
const ADULT_REACH = 457;
/** Free space at the sides, and under the ground line for paws that dip below it, in px. */
const MARGIN = 3;

interface Texture {
  texture: WebGLTexture;
  width: number;
  height: number;
  pma: boolean;
}

/** Parts of the vendored renderer that Tarry's declarations leave out. */
type Renderer = WebGLRenderer & {
  createTexture(image: TexImageSource, options: { mipmaps: boolean }): Texture;
  beginMatrix(matrix: number[]): void;
  use(texture: Texture, blend: 'additive'): void;
  emit(positions: number[], uvs: number[], triangles: number[], light: number[], dark: null): void;
};

/** Screen px per skeleton unit for a grown puppy in a canvas `width` px wide. */
export const baseZoom = (width: number) => (width / 2 - MARGIN) / ADULT_REACH;

/**
 * Draws the player's current pose on a transparent canvas, feet at the bottom. Whoever owns the player
 * updates it. Animation frames stop while the window is hidden, and the drawing with them.
 */
export function PetCanvas({
  player,
  width,
  height,
  facing,
  frontScale,
}: {
  player: PetPlayer;
  width: number;
  height: number;
  /** 1 looks right, 0 at the viewer, -1 left. */
  facing: number;
  /** Vertical scale of the front view about the ground, its breathing. */
  frontScale: number;
}): JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null);
  const facingNow = useRef(facing);
  facingNow.current = facing;
  const frontScaleNow = useRef(frontScale);
  frontScaleNow.current = frontScale;
  const ratio = window.devicePixelRatio;

  useEffect(() => {
    const gl = ref.current!.getContext('webgl2', { alpha: true, premultipliedAlpha: true });
    if (!gl) throw new Error('WebGL 2 is not available');
    const renderer = new WebGLRenderer(gl) as Renderer;
    let frame = 0;
    let stopped = false;
    let dispose = () => {};

    const load = async (url: string) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      return image;
    };
    void Promise.all([load(pageUrl), load(quarterUrl), load(frontUrl)]).then(([page, quarter, front]) => {
      if (stopped) return;
      const atlas = parseAtlas(atlasText);
      const textures = renderer.atlasTextures(atlas, { [atlas.pages[0]!.name]: page! });
      const sprites = {
        quarter: renderer.createTexture(quarter!, { mipmaps: true }),
        front: renderer.createTexture(front!, { mipmaps: true }),
      };
      // The rig is drawn in here first when it is to be faded: fading its parts one by one would show their overlaps.
      const { drawingBufferWidth: w, drawingBufferHeight: h } = gl;
      const offscreen: Texture = { texture: gl.createTexture(), width: w, height: h, pma: true };
      gl.bindTexture(gl.TEXTURE_2D, offscreen.texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      const framebuffer = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, offscreen.texture, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      dispose = () => {
        gl.deleteFramebuffer(framebuffer);
        for (const { texture } of [offscreen, sprites.quarter, sprites.front]) gl.deleteTexture(texture);
      };

      const clear = () => {
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
      };
      const draw = () => {
        frame = requestAnimationFrame(draw);
        const zoom = baseZoom(width) * player.scale * ratio;
        const growth = (player.scale - 0.6) / 0.4;
        const { anchor, ground } = rigRest(growth);
        const [sx, sy] = [(2 * zoom) / w, (2 * zoom) / h];
        const cameraY = (h / 2 - MARGIN * ratio) / zoom;
        /** Skeleton units to the canvas, the root bone in the middle and the ground at the bottom. */
        const world = [sx, 0, 0, 0, sy, 0, 0, -cameraY * sy, 1];
        /** The same, mirrored about the dog's anchor. */
        const mirroredWorld = [-sx, 0, 0, 0, sy, 0, 2 * anchor * sx, -cameraY * sy, 1];
        const drawRig = (mirrored: boolean) => {
          renderer.beginMatrix(mirrored ? mirroredWorld : world);
          renderer.drawSkeleton(player.skeleton, player.pose, textures);
          renderer.end();
        };
        /** One textured rectangle, added to what is there, so that two shares of 1 make one solid dog. */
        const drawPicture = (matrix: number[], texture: Texture, positions: number[], uvs: number[], alpha: number) => {
          renderer.beginMatrix(matrix);
          renderer.use(texture, 'additive');
          renderer.emit(positions, uvs, [0, 1, 2, 0, 2, 3], [1, 1, 1, alpha], null);
          renderer.end();
        };

        gl.viewport(0, 0, w, h);
        clear();
        for (const { view, mirrored, alpha } of turnView(facingNow.current)) {
          if (view !== 'side') {
            const rect = spriteRect(view, growth, mirrored);
            const { left, right } = rect;
            const stretch = view === 'front' ? frontScaleNow.current : 1;
            const [top, bottom] = [rect.top, rect.bottom].map((y) => ground + (y - ground) * stretch) as [number, number];
            const corners = [left, top, right, top, right, bottom, left, bottom];
            drawPicture(world, sprites[view], corners, [0, 0, 1, 0, 1, 1, 0, 1], alpha);
          } else if (alpha === 1) {
            drawRig(mirrored);
          } else {
            gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
            clear();
            drawRig(mirrored);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            // A framebuffer's first row is the bottom one.
            drawPicture([1, 0, 0, 0, 1, 0, 0, 0, 1], offscreen, [-1, 1, 1, 1, 1, -1, -1, -1], [0, 1, 1, 1, 1, 0, 0, 0], alpha);
          }
        }
      };
      draw();
    });

    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      dispose();
      renderer.dispose();
    };
  }, [player, width, height, ratio]);

  return <canvas ref={ref} width={width * ratio} height={height * ratio} style={{ display: 'block', width, height }} />;
}
