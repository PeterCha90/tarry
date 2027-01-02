import { useEffect, useRef, useState } from 'react';
import { PixelRatio, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { GLView, type ExpoWebGLRenderingContext } from 'expo-gl';
import { parseAtlas, WebGLRenderer, type PetPlayer } from '@tarry/pet';
import { loadAtlas, loadPage } from './assets';

/** Farthest the grown puppy reaches from its root bone to either side, in skeleton units (as on the PC). */
const ADULT_REACH = 457;
/** Free space at the sides, and under the ground line for paws that dip below it, in points. */
const MARGIN = 3;

interface Props {
  player: PetPlayer;
  style?: ViewStyle;
  /** Frames drawn in the last second. */
  onFps?: (fps: number) => void;
}

/** Plays and draws the puppy, feet at the bottom. The drawing stops when the view goes away. */
export function PetGLView({ player, style, onFps }: Props) {
  const [error, setError] = useState<string | null>(null);
  const latest = useRef({ player, onFps });
  const stop = useRef<() => void>(() => undefined);

  useEffect(() => {
    latest.current = { player, onFps };
  }, [player, onFps]);
  useEffect(() => () => stop.current(), []);

  const start = async (gl: ExpoWebGLRenderingContext) => {
    stop.current();
    let stopped = false;
    let frame = 0;
    let renderer: WebGLRenderer | undefined;
    stop.current = () => {
      stopped = true;
      cancelAnimationFrame(frame);
      renderer?.dispose();
    };
    try {
      const [atlasText, page] = await Promise.all([loadAtlas(), loadPage()]);
      if (stopped) return;
      renderer = new WebGLRenderer(gl);
      const atlas = parseAtlas(atlasText);
      // The renderer is typed for the web; expo-gl takes an asset with a `localUri` where the web takes an image.
      const textures = renderer.atlasTextures(atlas, { [atlas.pages[0]!.name]: page as unknown as TexImageSource });
      const margin = MARGIN * PixelRatio.get();
      let last = NaN;
      let since = NaN;
      let frames = 0;
      const draw = (now: number) => {
        frame = requestAnimationFrame(draw);
        const { player: pet, onFps: report } = latest.current;
        pet.update(Number.isNaN(last) ? 0 : (now - last) / 1000);
        last = now;

        const { drawingBufferWidth: w, drawingBufferHeight: h } = gl;
        const zoom = ((w / 2 - margin) / ADULT_REACH) * pet.scale;
        gl.viewport(0, 0, w, h);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        renderer!.begin(w, h, { x: 0, y: (h / 2 - margin) / zoom, zoom });
        renderer!.drawSkeleton(pet.skeleton, pet.pose, textures);
        renderer!.end();
        gl.endFrameEXP();
        // Waits for the GL thread. Without it a slow GPU (the simulator's) falls further behind every frame and
        // nothing is ever shown; with it the frame rate is the rate actually drawn.
        gl.flushEXP();

        if (Number.isNaN(since)) since = now;
        else frames += 1;
        if (now - since >= 999) {
          report?.(Math.round((frames * 1000) / (now - since)));
          since = now;
          frames = 0;
        }
      };
      frame = requestAnimationFrame(draw);
    } catch (e) {
      if (!stopped) setError((e as Error).message);
    }
  };

  return (
    <View style={style}>
      {error ? (
        <Text style={styles.error}>{error}</Text>
      ) : (
        <GLView
          style={styles.fill}
          // the picture has its own soft edges, and 4x multisampling (the default) costs the simulator half its frames
          msaaSamples={0}
          onContextCreate={(gl) => void start(gl)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 }, error: { color: '#c0392b' } });
