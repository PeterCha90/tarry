/**
 * How the dog's surface is drawn. No DOM in here: `applyDogLook` needs the pixels of the texture for the loose
 * curls, and reading those is up to the host. Without them the dog has its painted shading but no curls.
 */
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DataTexture,
  DoubleSide,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshBasicMaterial,
  ShaderMaterial,
  SkinnedMesh,
  SRGBColorSpace,
  Vector3,
  type MeshStandardMaterial,
  type Object3D,
  type Texture,
} from 'three';
import { furMesh } from './build.js';

/** RGBA, from the top left like an image, in sRGB. */
export interface Pixels {
  data: ArrayLike<number>;
  width: number;
  height: number;
}

/** The texture as it is, with no shading at all. Its light is painted in. */
export function applyFlatLook(scene: Object3D): void {
  const mesh = furMesh(scene);
  const old = mesh.material as MeshStandardMaterial;
  mesh.material = new MeshBasicMaterial({ map: old.map, side: old.side });
  old.dispose();
  // Its bounds are those of the rest pose.
  mesh.frustumCulled = false;
}

/** "A painting that turns": the painted colour, a little warm shading, and loose curls on the outline. */
export function applyDogLook(scene: Object3D, pixels?: Pixels): void {
  applyFlatLook(scene);
  const mesh = furMesh(scene);
  const material = mesh.material as MeshBasicMaterial;
  if (material.map) material.map.anisotropy = 8;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = `varying vec3 vN;\n${shader.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      vec3 nn = normal;
      #ifdef USE_SKINNING
        nn = (bindMatrixInverse * (skinWeight.x * boneMatX + skinWeight.y * boneMatY + skinWeight.z * boneMatZ + skinWeight.w * boneMatW) * bindMatrix * vec4(normal, 0.0)).xyz;
      #endif
      vN = normalize(normalMatrix * nn);`,
    )}`;
    shader.fragmentShader = `varying vec3 vN;\n${shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `vec3 n = normalize(vN);
      float up = clamp(dot(n, normalize(vec3(-0.35, 0.8, 0.45))) * 0.5 + 0.5, 0.0, 1.0);
      outgoingLight *= mix(vec3(0.80, 0.66, 0.52), vec3(1.06, 1.045, 1.02), smoothstep(0.12, 0.8, up));
      float edge = pow(1.0 - clamp(n.z, 0.0, 1.0), 2.5);
      outgoingLight *= mix(vec3(1.0), vec3(1.16, 1.08, 0.98), edge);
      #include <opaque_fragment>`,
    )}`;
  };
  if (pixels) addTufts(mesh, pixels);
}

const TUFTS = 900;
/** Length of a curl, as a share of the dog's height. */
const TUFT_LENGTH = 0.045;
/** Nothing grows this near to eyes, nose, mouth and collar, as such a share. */
const CLEAR = 0.04;

/** Numbers that look random and are the same each time, so that the dog always has the same curls. */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CELL = 128;
const KINDS = 4;

/** Four loose wisps side by side, white on transparent, their roots at the lower edge. */
function curlAtlas(): Texture {
  const width = CELL * KINDS;
  const alpha = new Float32Array(width * CELL);
  const random = seeded(3);
  /** A round dot with a soft edge. Many of them make a stroke. `y` counts from the bottom. */
  const dot = (cx: number, cy: number, radius: number, strength: number, cell: number) => {
    for (let y = Math.max(0, Math.floor(cy - radius - 1)); y <= Math.min(CELL - 1, cy + radius + 1); y++) {
      for (let x = Math.max(cell * CELL, Math.floor(cx - radius - 1)); x <= Math.min((cell + 1) * CELL - 1, cx + radius + 1); x++) {
        const cover = Math.min(1, Math.max(0, radius + 0.5 - Math.hypot(x - cx, y - cy))) * strength;
        const at = y * width + x;
        alpha[at] = Math.max(alpha[at]!, cover);
      }
    }
  };
  for (let cell = 0; cell < KINDS; cell++) {
    for (let strand = 0; strand < 5; strand++) {
      let x = CELL * (cell + 0.5) + (random() - 0.5) * 44;
      let y = 6;
      let angle = Math.PI / 2 - (random() - 0.5) * 0.9;
      const turn = (random() < 0.5 ? 1 : -1) * (0.05 + random() * 0.1);
      const length = 16 + random() * 12;
      for (let i = 0; i < length; i += 0.25) {
        const t = i / length;
        dot(x, y, (10 * (1 - t) + 2.5) / 2, 1 - t * 0.35, cell);
        x += Math.cos(angle) * 4.2 * 0.25;
        y += Math.sin(angle) * 4.2 * 0.25;
        angle += turn * (0.4 + 1.8 * t) * 0.25;
      }
    }
  }
  const data = new Uint8Array(width * CELL * 4);
  alpha.forEach((value, i) => data.set([255, 255, 255, Math.round(value * 255)], i * 4));
  const texture = new DataTexture(data, width, CELL);
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

/** Small cards that face the camera, rooted in the fur and moved by the same bones. They only show on the outline. */
function addTufts(mesh: SkinnedMesh, pixels: Pixels): void {
  const { geometry } = mesh;
  const { position, normal, uv, skinIndex, skinWeight } = geometry.attributes as Record<string, BufferAttribute>;
  const { index } = geometry;
  const corners = index ? index.count : position!.count;
  const vertex = (triangle: number, k: number) => (index ? index.getX(triangle * 3 + k) : triangle * 3 + k);
  const point = (i: number) => new Vector3().fromBufferAttribute(position!, i);

  const offset = (u: number, v: number, dx = 0, dy = 0) => {
    const x = Math.min(pixels.width - 1, Math.max(0, Math.floor(u * pixels.width) + dx));
    const y = Math.min(pixels.height - 1, Math.max(0, Math.floor(v * pixels.height) + dy));
    return (y * pixels.width + x) * 4;
  };
  /** The mean colour around a point of the texture: a curl has the colour of its patch of fur, not of one stroke. */
  const colourAt = (u: number, v: number) => {
    const sum = [0, 0, 0];
    const reach = Math.max(1, Math.round(pixels.width / 512));
    for (const dx of [-reach, 0, reach]) for (const dy of [-reach, 0, reach]) for (let c = 0; c < 3; c++) sum[c]! += pixels.data[offset(u, v, dx, dy) + c]! / 9;
    return sum as [number, number, number];
  };
  const isFur = ([r, g, b]: [number, number, number]) => r > 150 && r > b + 25 && g > b && g > r * 0.6 && b >= 90;

  let top = 0;
  const keepOut: Vector3[] = [];
  for (let i = 0; i < position!.count; i++) {
    top = Math.max(top, position!.getY(i));
    const at = offset(uv!.getX(i), uv!.getY(i));
    const [r, g, b] = [pixels.data[at]!, pixels.data[at + 1]!, pixels.data[at + 2]!];
    if (b > r + 15 || r + g + b < 200) keepOut.push(point(i));
  }

  // Every patch of fur gets its share, however finely it is cut into triangles.
  const areas = new Float64Array(corners / 3);
  let total = 0;
  for (let t = 0; t < areas.length; t++) {
    const a = point(vertex(t, 0));
    total += point(vertex(t, 1)).sub(a).cross(point(vertex(t, 2)).sub(a)).length();
    areas[t] = total;
  }

  const random = seeded(7);
  const out = { position: [], normal: [], corner: [], info: [], color: [], skinIndex: [], skinWeight: [] } as Record<string, number[]>;
  const triangles: number[] = [];
  for (let tries = 0, made = 0; made < TUFTS && tries < TUFTS * 4; tries++) {
    const wanted = random() * total;
    let low = 0;
    let high = areas.length - 1;
    while (low < high) {
      const half = (low + high) >> 1;
      if (areas[half]! < wanted) low = half + 1;
      else high = half;
    }
    let [u, v] = [random(), random()];
    if (u + v > 1) [u, v] = [1 - u, 1 - v];
    const shares = [1 - u - v, u, v];
    const ids = [0, 1, 2].map((k) => vertex(low, k));
    const mix = (from: BufferAttribute, component: number) => ids.reduce((sum, id, k) => sum + from.getComponent(id, component) * shares[k]!, 0);
    const colour = colourAt(mix(uv!, 0), mix(uv!, 1));
    if (!isFur(colour)) continue;
    const main = ids[shares.indexOf(Math.max(...shares))]!;
    const root = point(main);
    if (keepOut.some((p) => p.distanceToSquared(root) < (CLEAR * top) ** 2)) continue;
    const { r, g, b } = new Color().setRGB(colour[0] / 255, colour[1] / 255, colour[2] / 255, SRGBColorSpace);
    const info = [Math.floor(random() * KINDS), TUFT_LENGTH * top * (0.65 + random() * 0.7), (random() - 0.5) * 1.4];
    const base = made * 4;
    for (const corner of [[-1, 0], [1, 0], [1, 1], [-1, 1]]) {
      out.position!.push(mix(position!, 0), mix(position!, 1), mix(position!, 2));
      out.normal!.push(mix(normal!, 0), mix(normal!, 1), mix(normal!, 2));
      out.corner!.push(...corner);
      out.info!.push(...info);
      out.color!.push(r, g, b);
      for (let k = 0; k < 4; k++) {
        out.skinIndex!.push(skinIndex!.getComponent(main, k));
        out.skinWeight!.push(skinWeight!.getComponent(main, k));
      }
    }
    triangles.push(base, base + 1, base + 2, base, base + 2, base + 3);
    made++;
  }

  const cards = new BufferGeometry();
  for (const [name, size] of [['position', 3], ['normal', 3], ['corner', 2], ['info', 3], ['color', 3], ['skinWeight', 4]] as const) {
    cards.setAttribute(name, new BufferAttribute(new Float32Array(out[name]!), size));
  }
  cards.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(out.skinIndex!), 4));
  cards.setIndex(triangles);
  const material = new ShaderMaterial({
    uniforms: { atlas: { value: curlAtlas() } },
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    vertexShader: `
      #include <common>
      #include <skinning_pars_vertex>
      attribute vec2 corner; attribute vec3 info; varying vec2 vUv; varying vec3 vTint; varying float vShow;
      void main() {
        #include <beginnormal_vertex>
        #include <skinbase_vertex>
        #include <skinnormal_vertex>
        #include <begin_vertex>
        #include <skinning_vertex>
        vec4 mv = modelViewMatrix * vec4(transformed, 1.0);
        vec3 n = normalize(normalMatrix * objectNormal);
        // Out from the body and a little down, each at its own slant.
        vec2 d = normalize(n.xy + vec2(0.0, -0.45) + vec2(1e-4));
        float s = sin(info.z), c = cos(info.z); d = mat2(c, s, -s, c) * d;
        mv.xy += d * (corner.y - 0.42) * info.y + vec2(-d.y, d.x) * corner.x * info.y * 0.5;
        mv.z += info.y * 0.15;
        gl_Position = projectionMatrix * mv;
        vUv = vec2((info.x + corner.x * 0.5 + 0.5) * 0.25, corner.y);
        vTint = color;
        vShow = 1.0 - smoothstep(0.15, 0.45, abs(n.z));
      }`,
    fragmentShader: `
      uniform sampler2D atlas; varying vec2 vUv; varying vec3 vTint; varying float vShow;
      void main() {
        float a = texture2D(atlas, vUv).a * vShow;
        if (a < 0.03) discard;
        gl_FragColor = vec4(vTint * mix(1.0, 1.08, vUv.y), a);
        #include <colorspace_fragment>
      }`,
  });
  const tufts = new SkinnedMesh(cards, material);
  tufts.userData.isTuft = true;
  tufts.frustumCulled = false;
  tufts.renderOrder = 2;
  tufts.position.copy(mesh.position);
  tufts.quaternion.copy(mesh.quaternion);
  tufts.scale.copy(mesh.scale);
  mesh.parent!.add(tufts);
  tufts.bind(mesh.skeleton, mesh.bindMatrix);
}
