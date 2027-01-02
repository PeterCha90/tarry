import { useEffect, useRef, type JSX, type RefObject } from 'react';
import {
  CanvasTexture,
  Group,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Raycaster,
  Scene,
  TextureLoader,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Material,
  type Object3D,
  type ShaderMaterial,
  type Texture,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createDog3D, type Dog3D } from '@tarry/pet/dog3d';
import { DOG_URL, dressDogLook } from './dogModels';
import { dogView, LENS, type DogView } from './dogView';
import { cameraFor, pixelRatioFor, smallView, type CanvasView } from './stage';

/** Side of the square around a place that is looked at, in drawn pixels, and how solid one of them has to be. The shadow is less. */
const TOUCH = 9;
const SOLID = 150;
/** The shadow of a dog that stands. */
const SHADE = 0.34;
/** Between two pictures of a dog that does nothing, in ms: 30 a second. The slack is for a frame that comes early. */
const SLOW_MS = 1000 / 30 - 4;
/** How long a lost WebGL context is waited for, in ms, before the dog counts as gone. */
export const CONTEXT_WAIT_MS = 3000;

function blobShadow(): Mesh<PlaneGeometry, MeshBasicMaterial> {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d')!;
  const gradient = context.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [at, alpha] of [[0, 1], [0.35, 0.78], [0.7, 0.24], [1, 0]] as const) gradient.addColorStop(at, `rgba(0,0,0,${alpha})`);
  context.fillStyle = gradient;
  context.fillRect(0, 0, 128, 128);
  const material = new MeshBasicMaterial({ map: new CanvasTexture(canvas), color: 0x1c140c, transparent: true, opacity: SHADE, depthWrite: false });
  const shadow = new Mesh(new PlaneGeometry(0.9, 2).rotateX(-Math.PI / 2), material);
  shadow.position.set(0, 0.002, 0.04);
  return shadow;
}

function disposeAll(scene: Object3D) {
  scene.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    (object.geometry as PlaneGeometry).dispose();
    const material = object.material as Material & { map?: Texture | null } & Partial<Pick<ShaderMaterial, 'uniforms'>>;
    material.map?.dispose();
    for (const { value } of Object.values(material.uniforms ?? {})) if ((value as Texture | null)?.isTexture) (value as Texture).dispose();
    material.dispose();
  });
}

/** What the host can do with the scene besides driving the dog. Places on the canvas are px from its top left. */
export interface DogRig {
  scene: Scene;
  dog: Dog3D;
  view: DogView;
  /** Gives the canvas this size and view, and draws it at once. */
  setView(canvas: CanvasView): void;
  render(): void;
  /** Whether the dog itself, not its shadow, is drawn at a place. */
  touches(x: number, y: number): boolean;
  /** Where a point of the dog's world is seen. */
  project(point: { x: number; y: number; z: number }): { x: number; y: number };
  /** The point of the world seen at a place of the canvas, as far from the viewer as `z`. */
  atDepth(x: number, y: number, z: number): { x: number; y: number; z: number };
}

/**
 * The 3D dog on a transparent canvas. It asks `onFrame` what the dog does, moves it and draws it, once per frame
 * and only while the window can be seen, at 30 a second while `slow` says so. `onFrame` has to stay the same
 * function, as `onFail`, which is told when the model cannot be shown, or the picture is lost for good. The canvas hangs from the lower left of the
 * window; `className` places it.
 */
export function Pet3DCanvas({
  size,
  onFrame,
  onFail,
  rig,
  slow,
  className,
}: {
  size: number;
  /** Returns how strong the shadow under the dog is, 0 to 1, or null when there is nothing to draw. */
  onFrame: (dog: Dog3D, dt: number) => number | null;
  onFail: (error: unknown) => void;
  rig: RefObject<DogRig | null>;
  slow: RefObject<boolean>;
  className: string;
}): JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const renderer = new WebGLRenderer({ canvas: ref.current!, alpha: true, antialias: true });
    // Also on a screen with one pixel per point: drawn at half the size, the fur and the outline come out clean.
    renderer.setPixelRatio(2);
    renderer.setSize(size, size);
    renderer.setClearColor(0x000000, 0);
    const scene = new Scene();
    let frame = 0;
    let last = NaN;
    let stopped = false;
    let draw: ((now: number) => void) | null = null;

    const element = ref.current!;
    let waiting: ReturnType<typeof setTimeout> | undefined;
    let gone = false;
    // Only while the page is seen: after a sleep the context may come back no sooner than the page does.
    const wait = () => {
      clearTimeout(waiting);
      if (gone && !document.hidden) waiting = setTimeout(() => onFail(new Error('the WebGL context is lost')), CONTEXT_WAIT_MS);
    };
    const lost = (event: Event) => {
      // Without this the context is never restored.
      event.preventDefault();
      gone = true;
      wait();
    };
    const restored = () => {
      gone = false;
      clearTimeout(waiting);
    };
    element.addEventListener('webglcontextlost', lost);
    element.addEventListener('webglcontextrestored', restored);

    const run = () => {
      cancelAnimationFrame(frame);
      last = NaN;
      if (draw && !document.hidden) frame = requestAnimationFrame(draw);
    };
    document.addEventListener('visibilitychange', run);
    document.addEventListener('visibilitychange', wait);

    new GLTFLoader()
      .register((parser) => {
        // By default it fetches the picture from a blob: address, which the app's security policy only allows for <img>.
        parser.textureLoader = new TextureLoader(parser.options.manager);
        return { name: 'tarry_image_element' };
      })
      .loadAsync(DOG_URL)
      .then((gltf) => {
        if (stopped) return disposeAll(gltf.scene);
        dressDogLook(gltf.scene);
        const dog = createDog3D(gltf.scene);
        const view = dogView(size, dog.size.length);
        const camera = new PerspectiveCamera(LENS, 1, 1, 40);
        let canvas = smallView(size);
        const setCamera = (next: CanvasView) => {
          const c = cameraFor(view, size, next);
          camera.fov = c.fov;
          camera.aspect = c.aspect;
          camera.near = c.near;
          camera.far = c.far;
          camera.position.set(c.position.x, c.position.y, c.position.z);
          camera.lookAt(new Vector3(c.target.x, c.target.y, c.target.z));
          camera.setViewOffset(c.full.width, c.full.height, c.offset.x, c.offset.y, next.width, next.height);
          camera.updateMatrixWorld();
        };
        setCamera(canvas);
        const ground = new Group();
        const shadow = blobShadow();
        ground.add(shadow);
        // The shadow was drawn for a dog 2.6 long.
        ground.scale.setScalar(dog.size.length / 2.6);
        dog.root.add(ground);
        scene.add(dog.root);
        const gl = renderer.getContext();
        const spot = new Uint8Array(4 * TOUCH ** 2);
        const project = (point: { x: number; y: number; z: number }) => {
          const p = new Vector3(point.x, point.y, point.z).project(camera);
          return { x: ((p.x + 1) / 2) * canvas.width, y: ((1 - p.y) / 2) * canvas.height };
        };
        const render = () => renderer.render(scene, camera);
        const raycaster = new Raycaster();
        rig.current = {
          scene,
          dog,
          view,
          render,
          project,
          setView(next) {
            const resized = next.width !== canvas.width || next.height !== canvas.height;
            canvas = next;
            if (resized) {
              renderer.setPixelRatio(pixelRatioFor(next.width, next.height));
              renderer.setSize(next.width, next.height);
            }
            setCamera(next);
            render();
          },
          atDepth(x, y, z) {
            raycaster.setFromCamera(new Vector2((x / canvas.width) * 2 - 1, 1 - (y / canvas.height) * 2), camera);
            const { origin, direction } = raycaster.ray;
            const p = origin.clone().addScaledVector(direction, (z - origin.z) / direction.z);
            return { x: p.x, y: p.y, z: p.z };
          },
          touches(x, y) {
            // Reading a lost context gives back what was read before.
            if (gl.isContextLost()) return false;
            if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return false;
            // On a wide canvas, not worth drawing for a place far from the dog.
            const middle = project({ x: dog.root.position.x, y: view.middle, z: dog.root.position.z });
            if (Math.abs(x - middle.x) > size * 0.7 || Math.abs(y - middle.y) > size * 0.7) return false;
            // The picture is only there to read right after it was drawn.
            render();
            const ratio = renderer.getPixelRatio();
            gl.readPixels(Math.round(x * ratio - TOUCH / 2), Math.round((canvas.height - y) * ratio - TOUCH / 2), TOUCH, TOUCH, gl.RGBA, gl.UNSIGNED_BYTE, spot);
            return spot.some((value, i) => i % 4 === 3 && value > SOLID);
          },
        };
        draw = (now) => {
          frame = requestAnimationFrame(draw!);
          if (slow.current && now - last < SLOW_MS) return;
          const dt = Number.isNaN(last) ? 0 : (now - last) / 1000;
          last = now;
          const shade = onFrame(dog, dt);
          if (shade === null) return;
          shadow.material.opacity = SHADE * shade;
          ground.rotation.y = dog.heading;
          render();
        };
        run();
      })
      .catch((e: unknown) => {
        if (!stopped) onFail(e);
      });

    return () => {
      stopped = true;
      rig.current = null;
      // Before the renderer is taken apart, which may lose the context by itself.
      element.removeEventListener('webglcontextlost', lost);
      element.removeEventListener('webglcontextrestored', restored);
      clearTimeout(waiting);
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', run);
      document.removeEventListener('visibilitychange', wait);
      disposeAll(scene);
      renderer.dispose();
    };
  }, [size, onFrame, onFail, rig, slow]);

  return <canvas ref={ref} className={className} />;
}
