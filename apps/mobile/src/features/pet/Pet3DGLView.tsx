import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { GLView, type ExpoWebGLRenderingContext } from 'expo-gl';
import type { WebGLRenderer } from 'three';
import { CAMERA_YAW, createRenderer, createStage, disposeModel } from './dogStage';
import { dogTestMotion } from './dogTestMotion';
import { loadDog, type LoadedDog } from './loadDog';

export interface Dog3DStats {
  /** Frames drawn in the last second. */
  fps: number;
  /** Mean time one frame kept the JavaScript thread, the wait for the GL thread included (ms). */
  frameMs: number;
  /** From the GL context to the first finished frame (ms). */
  loadMs: number;
}

interface Props {
  style?: ViewStyle;
  /** 4x multisampling smooths the outline; the simulator pays dearly for it. */
  msaaSamples?: number;
  onStats?: (stats: Dog3DStats) => void;
}

/** Draws the rigged 3D puppy over whatever is behind the view. The drawing stops when the view goes away. */
export function Pet3DGLView({ style, msaaSamples = 0, onStats }: Props) {
  const [error, setError] = useState<string | null>(null);
  const report = useRef(onStats);
  const stop = useRef<() => void>(() => undefined);

  useEffect(() => {
    report.current = onStats;
  }, [onStats]);
  useEffect(() => () => stop.current(), []);

  const start = async (gl: ExpoWebGLRenderingContext) => {
    stop.current();
    let stopped = false;
    let frame = 0;
    let renderer: WebGLRenderer | undefined;
    let dog: LoadedDog | undefined;
    stop.current = () => {
      stopped = true;
      cancelAnimationFrame(frame);
      if (dog) disposeModel(dog.scene);
      renderer?.dispose();
    };
    const fail = (e: unknown) => {
      stop.current();
      setError((e as Error).message);
    };
    try {
      const began = performance.now();
      const loaded = await loadDog();
      if (stopped) return;
      dog = loaded;
      renderer = createRenderer(gl);
      const { scene, turntable, camera } = createStage(dog.scene, gl.drawingBufferWidth / gl.drawingBufferHeight);
      const motion = dogTestMotion(dog.scene, turntable, CAMERA_YAW);

      let first = NaN;
      let since = NaN;
      let frames = 0;
      let busy = 0;
      let loadMs = NaN;
      const draw = (now: number) => {
        frame = requestAnimationFrame(draw);
        try {
          const before = performance.now();
          if (Number.isNaN(first)) first = since = now;
          else frames += 1;
          motion((now - first) / 1000);
          renderer!.render(scene, camera);
          gl.endFrameEXP();
          // as in PetGLView: waits for the GL thread, so frames cannot pile up unseen
          gl.flushEXP();
          const after = performance.now();

          if (Number.isNaN(loadMs)) {
            // the first frame also compiles the shaders and decodes and uploads the texture
            loadMs = after - began;
            console.log(
              `dog3d load ${Math.round(loadMs)} ms: file ${Math.round(dog!.timings.file)}, parse ${Math.round(dog!.timings.parse)}, ` +
                `first frame ${Math.round(after - before)}; buffer ${gl.drawingBufferWidth}x${gl.drawingBufferHeight}, msaa ${msaaSamples}`,
            );
          } else busy += after - before;

          if (now - since >= 999) {
            const stats = { fps: Math.round((frames * 1000) / (now - since)), frameMs: busy / frames, loadMs };
            console.log(`dog3d ${stats.fps} fps, ${stats.frameMs.toFixed(1)} ms a frame`);
            report.current?.(stats);
            since = now;
            frames = 0;
            busy = 0;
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
        <GLView style={styles.fill} msaaSamples={msaaSamples} onContextCreate={(gl) => void start(gl)} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 }, error: { color: '#c0392b' } });
