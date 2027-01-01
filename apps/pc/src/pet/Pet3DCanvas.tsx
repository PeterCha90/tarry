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
  type ShaderMaterial,
  type Texture,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createDog3D, type Dog3D } from '@tarry/pet/dog3d';
import { DOG_MODELS, type DogModel } from './dogModels';
import { dogView, LENS, type DogView } from './dogView';

function blobShadow(): Mesh<PlaneGeometry, MeshBasicMaterial> {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d')!;
  const gradient = context.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [at, alpha] of [[0, 1], [0.35, 0.78], [0.7, 0.24], [1, 0]] as const) gradient.addColorStop(at, `rgba(0,0,0,${alpha})`);
  context.fillStyle = gradient;
  context.fillRect(0, 0, 128, 128);
  const material = new MeshBasicMaterial({ map: new CanvasTexture(canvas), color: 0x1c140c, transparent: true, opacity: 0.34, depthWrite: false });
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

/**
 * The 3D dog on a transparent canvas. It asks `onFrame` what the dog does, moves it and draws it, once per frame
 * and only while the window can be seen. `onFrame` has to stay the same function.
 */
export function Pet3DCanvas({
  size,
  model,
  onFrame,
}: {
  size: number;
  model: DogModel;
  onFrame: (dog: Dog3D, dt: number, view: DogView) => void;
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
      .loadAsync(DOG_MODELS[model].url)
      .then((gltf) => {
        if (stopped) return disposeAll(gltf.scene);
        DOG_MODELS[model].applyLook(gltf.scene);
        const dog = createDog3D(gltf.scene);
        const view = dogView(size, dog.size.length);
        const camera = new PerspectiveCamera(LENS, 1, 1, 40);
        camera.position.set(view.owner.x, view.owner.y, view.owner.z);
        camera.lookAt(new Vector3(0, view.middle, 0));
        const ground = new Group();
        ground.add(blobShadow());
        // The shadow was drawn for a dog 2.6 long.
        ground.scale.setScalar(dog.size.length / 2.6);
        dog.root.add(ground);
        scene.add(dog.root);
        draw = (now) => {
          frame = requestAnimationFrame(draw!);
          const dt = Number.isNaN(last) ? 0 : (now - last) / 1000;
          last = now;
          onFrame(dog, dt, view);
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
  }, [size, model, onFrame]);

  return <canvas ref={ref} style={{ display: 'block', width: size, height: size }} />;
}
