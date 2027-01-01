import { useEffect, useRef, type JSX } from 'react';
import { parseAtlas, WebGLRenderer, type PetPlayer } from '@tarry/pet';
import atlasText from '@tarry/pet/assets/puppy.atlas?raw';
import pageUrl from '@tarry/pet/assets/puppy.png?url';

/** Farthest the grown puppy reaches from its root bone to either side, in skeleton units. */
const ADULT_REACH = 457;
/** Free space at the sides, and under the ground line for paws that dip below it, in px. */
const MARGIN = 3;

/** Screen px per skeleton unit for a grown puppy in a canvas `width` px wide. */
export const baseZoom = (width: number) => (width / 2 - MARGIN) / ADULT_REACH;

/** The middle of the drawn pet in its current pose, in px from the left of an unmirrored canvas. */
export function pictureCentre(player: PetPlayer, width: number): number {
  const xs = player.quads().flatMap((quad) => quad.positions.map(([x]) => x));
  return width / 2 + ((Math.min(...xs) + Math.max(...xs)) / 2) * baseZoom(width) * player.scale;
}

/**
 * Draws the player's current pose on a transparent canvas, feet at the bottom. Whoever owns the player
 * updates it. Animation frames stop while the window is hidden, and the drawing with them.
 */
export function PetCanvas({
  player,
  width,
  height,
  facing,
  pivot,
}: {
  player: PetPlayer;
  width: number;
  height: number;
  /** Horizontal scale of the picture, -1..1. */
  facing: number;
  /** The px from the left that stays put while `facing` changes. */
  pivot: number;
}): JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null);
  const ratio = window.devicePixelRatio;

  useEffect(() => {
    const gl = ref.current!.getContext('webgl2', { alpha: true, premultipliedAlpha: true });
    if (!gl) throw new Error('WebGL 2 is not available');
    const renderer = new WebGLRenderer(gl);
    let frame = 0;
    let stopped = false;

    const image = new Image();
    image.src = pageUrl;
    void image.decode().then(() => {
      if (stopped) return;
      const atlas = parseAtlas(atlasText);
      const textures = renderer.atlasTextures(atlas, { [atlas.pages[0]!.name]: image });
      const draw = () => {
        frame = requestAnimationFrame(draw);
        const { drawingBufferWidth: w, drawingBufferHeight: h } = gl;
        const zoom = baseZoom(width) * player.scale * ratio;
        gl.viewport(0, 0, w, h);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        renderer.begin(w, h, { x: 0, y: (h / 2 - MARGIN * ratio) / zoom, zoom });
        renderer.drawSkeleton(player.skeleton, player.pose, textures);
        renderer.end();
      };
      draw();
    });

    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      renderer.dispose();
    };
  }, [player, width, height, ratio]);

  return (
    <canvas
      ref={ref}
      width={width * ratio}
      height={height * ratio}
      style={{ display: 'block', width, height, transform: `scaleX(${facing})`, transformOrigin: `${pivot}px 50%` }}
    />
  );
}
