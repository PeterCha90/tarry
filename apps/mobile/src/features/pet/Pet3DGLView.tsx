import { useEffect, useRef, useState } from 'react';
import { AppState, PixelRatio, StyleSheet, View, type ViewStyle } from 'react-native';
import { GLView, type ExpoWebGLRenderingContext } from 'expo-gl';
import type { Mesh, MeshStandardMaterial, Object3D, WebGLRenderer } from 'three';
import { applyDogLook, createDog3D } from '@tarry/pet/dog3d';
import { useTr } from '@/i18n';
import { setPetFailed } from '@/state/app';
import { AppText } from '@/ui/primitives';
import { createDogPlay, type DogPlay, type PlayEvent } from './dogPlay';
import type { Command } from './dogShow';
import { isCalm, skipsFrame } from './framePace';
import { createRenderer, createStage, disposeModel } from './dogStage';
import { loadDog } from './loadDog';
import { petDrawStarts, petDrawSurvived } from './petPrefs';
import { texturePixels, type LocalImage } from './texturePixels';

interface Props {
  /** What the dog does; `auto` goes round all of it. */
  command?: Command;
  style?: ViewStyle;
  /** Frames the dog; by default as in a room of its own. */
  stage?: typeof createStage;
  /** Where the middle of the dog is across the picture, 0 at the left and 1 at the right; ten times a second. */
  onMove?: (at: number) => void;
  /** The play actions of the dog once its first frame is drawn, and null when that drawing goes away or fails. */
  onPlay?: (play: DogPlay | null) => void;
  onPlayEvent?: (event: PlayEvent) => void;
  /**
   * The height the view is given, where it changes. Until the dog is drawn at the new height it is not shown: the
   * old picture would be seen stretched to it.
   */
  height?: number;
  /** Size of the dog against the grown one. */
  scale?: number;
  /** Out of sight: the dog stays loaded and nothing is drawn. */
  paused?: boolean;
}

/** Draws the rigged 3D puppy over whatever is behind the view. The drawing stops when the view goes away. */
export function Pet3DGLView({ command = 'auto', style, stage = createStage, onMove, onPlay, onPlayEvent, height, scale = 1, paused = false }: Props) {
  const tr = useTr();
  const [failed, setFailed] = useState(false);
  const sized = useRef(scale);
  const unseen = useRef(paused);
  useEffect(() => {
    sized.current = scale;
    unseen.current = paused;
  }, [scale, paused]);

  // the start is on record before the GL view is there, and off it with the first frame
  const [recorded, setRecorded] = useState(false);
  const [view] = useState(() => ({ settled: false }));
  useEffect(() => {
    let gone = false;
    void petDrawStarts(view).then((written) => {
      if (gone) return;
      if (written) return setRecorded(true);
      // a crash could not be seen at the next launch, so it is not risked: as a dog that cannot be drawn
      view.settled = true;
      void petDrawSurvived(view);
      setFailed(true);
      setPetFailed(true);
    });
    // an app that is put away, and perhaps ended there, has not crashed
    const subscription = AppState.addEventListener('change', (state) => {
      if (view.settled) return;
      void (state === 'active' ? petDrawStarts(view) : petDrawSurvived(view));
    });
    return () => {
      gone = true;
      subscription.remove();
      void petDrawSurvived(view);
    };
  }, [view]);
  const moved = useRef(onMove);
  const wanted = useRef(command);
  const playable = useRef(onPlay);
  const happened = useRef(onPlayEvent);
  /** The view's size in points as last laid out: play mode makes it taller. */
  const laid = useRef<{ width: number; height: number } | null>(null);
  const [drawnAt, setDrawnAt] = useState(height);
  const asked = useRef(height);
  useEffect(() => {
    asked.current = height;
  }, [height]);
  const stop = useRef<() => void>(() => undefined);

  useEffect(() => {
    moved.current = onMove;
  }, [onMove]);
  useEffect(() => {
    wanted.current = command;
  }, [command]);
  useEffect(() => {
    playable.current = onPlay;
    happened.current = onPlayEvent;
  }, [onPlay, onPlayEvent]);
  // Fast Refresh runs effects again on a view that stays: the drawing it stopped needs a new GL context to restart
  const [context, setContext] = useState(0);
  const dropped = useRef(false);
  useEffect(() => {
    if (dropped.current) setContext((n) => n + 1);
    dropped.current = false;
    return () => {
      dropped.current = true;
      stop.current();
    };
  }, []);

  const start = async (gl: ExpoWebGLRenderingContext) => {
    stop.current();
    let stopped = false;
    let frame = 0;
    let renderer: WebGLRenderer | undefined;
    let model3d: Object3D | undefined;
    let play: DogPlay | undefined;
    stop.current = () => {
      stopped = true;
      cancelAnimationFrame(frame);
      if (play) {
        play.dispose();
        playable.current?.(null);
      }
      if (model3d) disposeModel(model3d);
      renderer?.dispose();
    };
    const fail = (e: unknown) => {
      stop.current();
      console.warn(`dog3d failed: ${(e as Error).message}`);
      setFailed(true);
      view.settled = true;
      void petDrawSurvived(view);
      // no dog, so the tabs take its floor back
      setPetFailed(true);
    };
    try {
      const began = performance.now();
      const loaded = await loadDog();
      if (stopped) return;
      model3d = loaded.scene;
      let mark = performance.now();
      const step = () => -mark + (mark = performance.now());
      // before three takes over the context
      const pixels = readFurPixels(gl, loaded.scene);
      const readMs = step();
      applyDogLook(loaded.scene, pixels);
      const lookMs = step();
      const dog = createDog3D(loaded.scene);
      const rigMs = step();
      // the curls were added beside the model's mesh, so they are freed with it
      model3d = dog.root;
      renderer = createRenderer(gl);
      const { scene, camera, reach } = stage(dog.root, dog.size, gl.drawingBufferWidth / gl.drawingBufferHeight);
      const ratio = PixelRatio.get();
      let size = { width: gl.drawingBufferWidth / ratio, height: gl.drawingBufferHeight / ratio };
      let resized = false;
      let confirmed = asked.current;
      let settled = 0;
      play = createDogPlay({
        dog,
        scene,
        camera,
        reach,
        base: size,
        onStep: (name) => {
          if (__DEV__) console.log(`dog3d does ${name}`);
        },
        onEvent: (event) => happened.current?.(event),
      });

      let first = NaN;
      let since = NaN;
      let frames = 0;
      let busy = 0;
      let own = 0;
      let last = NaN;
      let loadMs = NaN;
      let told = -Infinity;
      const draw = (now: number) => {
        frame = requestAnimationFrame(draw);
        try {
          // the first frame is drawn even out of sight, to see the start through
          if (unseen.current && !Number.isNaN(loadMs)) {
            since = now;
            last = NaN;
            frames = busy = own = 0;
            return;
          }
          // `last` stays the last picture's time, so what is left out is made up for in the next step
          if (skipsFrame(isCalm(dog.action, play!.busy()), now - last)) return;
          const before = performance.now();
          if (Number.isNaN(first)) first = since = now;
          else frames += 1;
          const next = laid.current;
          if (next && (Math.abs(next.width - size.width) >= 1 || Math.abs(next.height - size.height) >= 1)) {
            // expo-gl gives the view new buffers of this size, but `drawingBufferWidth` stays as it was
            size = next;
            resized = true;
            renderer!.setSize(Math.round(size.width * ratio), Math.round(size.height * ratio), false);
          }
          dog.root.scale.setScalar(sized.current);
          const seen = play!.update(Number.isNaN(last) ? 0 : (now - last) / 1000, size, wanted.current);
          last = now;
          // new buffers leave another framebuffer bound, and three believes its own still is
          if (resized) gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          renderer!.render(scene, seen);
          const want = asked.current;
          // a few frames, for the new buffers to have reached the screen
          if (want !== undefined && want !== confirmed && Math.abs(size.height - want) < 1 && ++settled >= 2) {
            confirmed = want;
            settled = 0;
            setDrawnAt(want);
          }
          if (moved.current && now - told >= 100) {
            told = now;
            moved.current((dog.root.position.clone().project(seen).x + 1) / 2);
          }
          // what the JavaScript thread does itself, before it waits for the GL thread
          const drawn = performance.now();
          gl.endFrameEXP();
          // waits for the GL thread, so frames cannot pile up unseen
          gl.flushEXP();
          const after = performance.now();

          if (Number.isNaN(loadMs)) {
            // the first frame also compiles the shaders and decodes and uploads the texture
            loadMs = after - began;
            // only now is there a dog to touch
            playable.current?.(play!);
            setPetFailed(false);
            view.settled = true;
            void petDrawSurvived(view);
            if (__DEV__) console.log(
              `dog3d load ${Math.round(loadMs)} ms: file ${Math.round(loaded.timings.file)}, parse ${Math.round(loaded.timings.parse)}, ` +
                `pixels ${Math.round(readMs)}, look ${Math.round(lookMs)}, rig ${Math.round(rigMs)}, first frame ${Math.round(after - before)}; buffer ${gl.drawingBufferWidth}x${gl.drawingBufferHeight}`,
            );
          } else {
            busy += after - before;
            own += drawn - before;
          }

          if (now - since >= 999) {
            if (__DEV__) console.log(`dog3d ${Math.round((frames * 1000) / (now - since))} fps, ${(busy / frames).toFixed(1)} ms a frame, js ${(own / frames).toFixed(1)}`);
            since = now;
            frames = 0;
            busy = 0;
            own = 0;
          }
        } catch (e) {
          fail(e);
        }
      };
      frame = requestAnimationFrame(draw);
    } catch (e) {
      if (!stopped) fail(e);
    }
  };

  return (
    // never flattened away: a change of the native views around the GL view would take its context with it
    <View collapsable={false} style={[style, drawnAt !== height && styles.unseen]} onLayout={({ nativeEvent: { layout } }) => (laid.current = { width: layout.width, height: layout.height })}>
      {failed ? (
        <AppText variant="label" tone="muted" style={styles.failed}>
          {tr('pet.failed')}
        </AppText>
      ) : recorded ? (
        <GLView key={context} style={styles.fill} msaaSamples={0} onContextCreate={(gl) => void start(gl)} />
      ) : null}
    </View>
  );
}

/** The fur's texture as RGBA, for the loose curls. Without it the dog is only drawn smoother. */
function readFurPixels(gl: ExpoWebGLRenderingContext, model: Object3D) {
  let image: LocalImage | undefined;
  model.traverse((node) => {
    image ??= ((node as Partial<Mesh>).material as MeshStandardMaterial | undefined)?.map?.image as LocalImage | undefined;
  });
  try {
    return image && texturePixels(gl, image);
  } catch (e) {
    console.warn(`dog3d has no curls: ${(e as Error).message}`);
    return undefined;
  }
}

const styles = StyleSheet.create({ fill: { flex: 1 }, failed: { textAlign: 'center', padding: 12 }, unseen: { opacity: 0 } });
