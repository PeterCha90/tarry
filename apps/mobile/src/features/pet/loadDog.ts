/** Loads the 3D puppy as a three.js scene. Knows nothing about views or motion. */
import { Asset } from 'expo-asset';
import { File, Paths } from 'expo-file-system';
import * as THREE from 'three';
import { GLTFLoader, type GLTF, type GLTFParser } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { embeddedImage } from './glb';

export type DogModel = 'v2' | 'v1';

export interface LoadedDog {
  /** The whole model: one skinned mesh and its bones. Faces +Z, y is up. */
  scene: THREE.Group;
  /** Milliseconds spent in each step. */
  timings: { file: number; parse: number };
}

export async function loadDog(model: DogModel): Promise<LoadedDog> {
  const start = performance.now();
  const source = model === 'v1' ? require('@tarry/pet/assets/3d/dog.glb') : require('@tarry/pet/assets/3d/dog-v2.glb');
  const asset = await Asset.fromModule(source).downloadAsync();
  const glb = await new File(asset.localUri!).arrayBuffer();
  const read = performance.now();

  const loader = new GLTFLoader();
  // takes over every texture, so the loader never reaches for `Blob` or an image element
  loader.register((parser) => ({ name: 'TARRY_embedded_texture', loadTexture: (i: number) => loadTexture(parser, glb, model, i) }));
  const gltf = await new Promise<GLTF>((resolve, reject) => loader.parse(glb, '', resolve, reject));
  return { scene: gltf.scene, timings: { file: read - start, parse: performance.now() - read } };
}

/** expo-gl decodes a picture only from a file, so the bytes are written out first. */
async function loadTexture(parser: GLTFParser, glb: ArrayBuffer, model: DogModel, index: number): Promise<THREE.Texture> {
  const image = embeddedImage(glb, index);
  const file = new File(Paths.cache, `tarry-dog-${model}-${index}.${image.mimeType === 'image/png' ? 'png' : 'jpg'}`);
  file.write(image.bytes);

  const texture = new THREE.Texture();
  // expo-gl takes `{ localUri }` where the web takes an image element
  texture.image = { localUri: file.uri, width: image.width, height: image.height };
  // glTF's rows start at the top, and its default sampler repeats
  texture.flipY = false;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  parser.associations.set(texture, { textures: index });
  return texture;
}
