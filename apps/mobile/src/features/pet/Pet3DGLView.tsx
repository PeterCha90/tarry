import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { GLView, type ExpoWebGLRenderingContext } from 'expo-gl';
import type { Mesh, MeshStandardMaterial, Object3D, WebGLRenderer } from 'three';
import { applyDogLook, applyFlatLook, createDog3D } from '@tarry/pet/dog3d';
import { createDogShow, type Command } from './dogShow';
import { createRenderer, createStage, disposeModel } from './dogStage';
import { loadDog, type DogModel } from './loadDog';
import { texturePixels, type LocalImage } from './texturePixels';

export interface Dog3DStats {
  /** Frames drawn in the last second. */
  fps: number;
  /** Mean time one frame kept the JavaScript thread, the wait for the GL thread included (ms). */
  frameMs: number;
  /** From the GL context to the first finished frame (ms). */
  loadMs: number;
}

interface Props {
  /** `v2` has the painted shading and loose curls, `v1` the texture as it is. */
  model?: DogModel;
  /** What the dog does; `auto` goes round all of it. */
  command?: Command;
  style?: ViewStyle;
  /** 4x multisampling smooths the outline; the simulator pays dearly for it. */
  msaaSamples?: number;
  /** Frames the dog; by default as in a room of its own. */
  stage?: typeof createStage;
  /** Where the middle of the dog is across the picture, 0 at the left and 1 at the right; ten times a second. */
  onMove?: (at: number) => void;
  onStats?: (stats: Dog3DStats) => void;
}

/** Draws the rigged 3D puppy over whatever is behind the view. The drawing stops when the view goes away. */
export function Pet3DGLView({ model = 'v2', command = 'auto', style, msaaSamples = 0, stage = createStage, onMove, onStats }: Props) {
  const [error, setError] = useState<string | null>(null);
  const report = useRef(onStats);
  const moved = useRef(onMove);
  const wanted = useRef(command);
  const stop = useRef<() => void>(() => undefined);

  useEffect(() => {
    report.current = onStats;
  }, [onStats]);
  useEffect(() => {
    moved.current = onMove;
  }, [onMove]);
  useEffect(() => {
    wanted.current = command;
  }, [command]);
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
    stop.current = () => {
      stopped = true;
      cancelAnimationFrame(frame);
      if (model3d) disposeModel(model3d);
      renderer?.dispose();
    };
    const fail = (e: unknown) => {
      stop.current();
      setError((e as Error).message);
    };
    try {
      const began = performance.now();
      const loaded = await loadDog(model);
      if (stopped) return;
      model3d = loaded.scene;
      let mark = performance.now();
      const step = () => -mark + (mark = performance.now());
      // before three takes over the context
      const pixels = model === 'v2' ? readFurPixels(gl, loaded.scene) : undefined;
      const readMs = step();
      if (model === 'v2') applyDogLook(loaded.scene, pixels);
      else applyFlatLook(loaded.scene);
      const lookMs = step();
      const dog = createDog3D(loaded.scene);
      const rigMs = step();
      // the curls were added beside the model's mesh, so they are freed with it
      model3d = dog.root;
      renderer = createRenderer(gl);
      const { scene, camera, reach } = stage(dog.root, dog.size, gl.drawingBufferWidth / gl.drawingBufferHeight);
      const show = createDogShow(dog, camera.position, reach, (name) => console.log(`dog3d does ${name}`));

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
          const before = performance.now();
          if (Number.isNaN(first)) first = since = now;
          else frames += 1;
          show.set(wanted.current);
          show.update(Number.isNaN(last) ? 0 : (now - last) / 1000);
          last = now;
          renderer!.render(scene, camera);
          if (moved.current && now - told >= 100) {
            told = now;
            moved.current((dog.root.position.clone().project(camera).x + 1) / 2);
          }
          // what the JavaScript thread does itself, before it waits for the GL thread
          const drawn = performance.now();
          gl.endFrameEXP();
          // as in PetGLView: waits for the GL thread, so frames cannot pile up unseen
          gl.flushEXP();
          const after = performance.now();

          if (Number.isNaN(loadMs)) {
            // the first frame also compiles the shaders and decodes and uploads the texture
            loadMs = after - began;
            console.log(
              `dog3d ${model} load ${Math.round(loadMs)} ms: file ${Math.round(loaded.timings.file)}, parse ${Math.round(loaded.timings.parse)}, ` +
                `pixels ${Math.round(readMs)}, look ${Math.round(lookMs)}, rig ${Math.round(rigMs)}, first frame ${Math.round(after - before)}; buffer ${gl.drawingBufferWidth}x${gl.drawingBufferHeight}, msaa ${msaaSamples}`,
            );
          } else {
            busy += after - before;
            own += drawn - before;
          }

          if (now - since >= 999) {
            const stats = { fps: Math.round((frames * 1000) / (now - since)), frameMs: busy / frames, loadMs };
            console.log(`dog3d ${stats.fps} fps, ${stats.frameMs.toFixed(1)} ms a frame, js ${(own / frames).toFixed(1)}`);
            report.current?.(stats);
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
    <View style={style}>
      {error ? (
        <Text style={styles.error}>{error}</Text>
      ) : (
        <GLView key={context} style={styles.fill} msaaSamples={msaaSamples} onContextCreate={(gl) => void start(gl)} />
      )}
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

const styles = StyleSheet.create({ fill: { flex: 1 }, error: { color: '#c0392b' } });
