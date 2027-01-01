import { useEffect, useRef, type JSX } from 'react';
import {
  CanvasTexture,
  Group,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  TextureLoader,
  Vector3,
  WebGLRenderer,
  type Material,
  type Object3D,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { applyDogLook, createDog3D, type Dog3D } from '@tarry/pet/dog3d';
import modelUrl from '@tarry/pet/assets/3d/dog.glb?url';

/** Width of what the camera sees at the dog, in units of the model. The dog is 2.6 long. */
const VIEW_WIDTH = 2.86;
/** A long lens: a short one would make the near paws slide against the far ones. */
const LENS = 16;
/** How far the camera looks down. */
const DOWN = (11 * Math.PI) / 180;
/** Height of the middle of the picture. It puts the paws of a dog that faces the camera just above the lower edge. */
const MIDDLE = 1.2;
const DISTANCE = VIEW_WIDTH / 2 / Math.tan((LENS * Math.PI) / 360);

/** Screen px per unit of the model, for a grown dog in a canvas `size` px wide. */
export const pixelsPerUnit = (size: number) => size / VIEW_WIDTH;
/** Where the owner's eyes are, in the dog's axes. */
export const OWNER = { x: 0, y: MIDDLE + DISTANCE * Math.sin(DOWN), z: DISTANCE * Math.cos(DOWN) };

/** The point a little in front of the dog that is seen at this place of the canvas, in px from its top left. */
export function pointAt(x: number, y: number, size: number): { x: number; y: number; z: number } {
  const unit = pixelsPerUnit(size);
  return { x: (x - size / 2) / unit, y: MIDDLE - (y - size / 2) / unit, z: 1.6 };
}

function blobShadow(): Mesh<PlaneGeometry, MeshBasicMaterial> {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d')!;
  const gradient = context.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [at, alpha] of [[0, 1], [0.35, 0.78], [0.7, 0.24], [1, 0]] as const) gradient.addColorStop(at, `rgba(0,0,0,${alpha})`);
  context.fillStyle = gradient;
  context.fillRect(0, 0, 128, 128);
  const material = new MeshBasicMaterial({ map: new CanvasTexture(canvas), color: 0x1c140c, transparent: true, opacity: 0.34, depthWrite: false });
  const shadow = new Mesh(new PlaneGeometry(0.95, 2.1).rotateX(-Math.PI / 2), material);
  shadow.position.set(0, 0.002, 0.08);
  return shadow;
}

function disposeAll(scene: Object3D) {
  scene.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    (object.geometry as PlaneGeometry).dispose();
    const material = object.material as Material & { map?: CanvasTexture | null };
    material.map?.dispose();
    material.dispose();
  });
}

/**
 * The 3D dog on a transparent canvas. It asks `onFrame` what the dog does, moves it and draws it, once per frame
 * and only while the window can be seen. `onFrame` has to stay the same function.
 */
export function Pet3DCanvas({ size, onFrame }: { size: number; onFrame: (dog: Dog3D, dt: number) => void }): JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const renderer = new WebGLRenderer({ canvas: ref.current!, alpha: true, antialias: true });
    // Also on a screen with one pixel per point: drawn at half the size, the fur and the outline come out clean.
    renderer.setPixelRatio(2);
    renderer.setSize(size, size);
    renderer.setClearColor(0x000000, 0);
    const scene = new Scene();
    const camera = new PerspectiveCamera(LENS, 1, 1, 40);
    camera.position.set(OWNER.x, OWNER.y, OWNER.z);
    camera.lookAt(new Vector3(0, MIDDLE, 0));
    let frame = 0;
    let last = NaN;
    let stopped = false;
    let draw: ((now: number) => void) | null = null;

    const run = () => {
      cancelAnimationFrame(frame);
      last = NaN;
      if (draw && !document.hidden) frame = requestAnimationFrame(draw);
    };
    document.addEventListener('visibilitychange', run);

    new GLTFLoader()
      .register((parser) => {
        // By default it fetches the picture from a blob: address, which the app's security policy only allows for <img>.
        parser.textureLoader = new TextureLoader(parser.options.manager);
        return { name: 'tarry_image_element' };
      })
      .loadAsync(modelUrl)
      .then((gltf) => {
        if (stopped) return disposeAll(gltf.scene);
        applyDogLook(gltf.scene);
        const dog = createDog3D(gltf.scene);
        const ground = new Group();
        ground.add(blobShadow());
        dog.root.add(ground);
        scene.add(dog.root);
        draw = (now) => {
          frame = requestAnimationFrame(draw!);
          const dt = Number.isNaN(last) ? 0 : (now - last) / 1000;
          last = now;
          onFrame(dog, dt);
          ground.rotation.y = dog.heading;
          renderer.render(scene, camera);
        };
        run();
      })
      .catch((e: unknown) => console.error('cannot show the 3D dog', e));

    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', run);
      disposeAll(scene);
      renderer.dispose();
    };
  }, [size, onFrame]);

  return <canvas ref={ref} style={{ display: 'block', width: size, height: size }} />;
}
