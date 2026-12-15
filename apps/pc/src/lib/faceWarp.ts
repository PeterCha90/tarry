/**
 * Draws a portrait with its face turned: every point is moved by `depth x shift`, where the depth of each point
 * comes from faceRig.ts (handed over as a small texture, so the maths lives in one place). One small WebGL canvas,
 * redrawn only when the shift changes.
 */
import { bakeFaceDepth, type FaceRig } from './faceRig';

export interface FaceWarp {
  /** `sx`, `sy`: how far the muzzle moves, in picture widths. */
  draw(sx: number, sy: number): void;
  /** The canvas is now `px` device pixels wide: take a fresh copy of the picture at that size. */
  resize(px: number): void;
  dispose(): void;
}

const DEPTH_SIDE = 128;

const VERTEX = `
attribute vec2 p;
varying vec2 v;
void main() {
  v = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  gl_Position = vec4(p, 0.0, 1.0);
}`;

// depth bytes: see bakeFaceDepth
const FRAGMENT = `
precision mediump float;
varying vec2 v;
uniform sampler2D t;
uniform sampler2D f;
uniform vec2 d;
void main() {
  float w = (texture2D(f, v).r * 255.0 - 128.0) / 127.0;
  gl_FragColor = texture2D(t, v - d * w);
}`;

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null;
}

function smoothTexture(gl: WebGLRenderingContext, unit: number): WebGLTexture | null {
  const texture = gl.createTexture();
  gl.activeTexture(unit);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  return texture;
}

/** Null when the picture cannot be drawn this way (no WebGL, a lost context): the caller keeps the plain picture. */
export function createFaceWarp(canvas: HTMLCanvasElement, image: HTMLImageElement, rig: FaceRig, px: number): FaceWarp | null {
  if (typeof WebGLRenderingContext === 'undefined') return null;
  try {
    // The canvas is redrawn only when the face moves, so it must keep its last drawing: without this a browser may
    // show it empty (the still picture under it shows through and the face snaps back) when it repaints by itself.
    const gl = canvas.getContext('webgl', { antialias: false, depth: false, stencil: false, powerPreference: 'low-power', preserveDrawingBuffer: true });
    if (!gl) return null;
    const vs = compile(gl, gl.VERTEX_SHADER, VERTEX);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
    const program = gl.createProgram();
    if (!vs || !fs || !program) return null;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);

    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const at = gl.getAttribLocation(program, 'p');
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);

    const depth = smoothTexture(gl, gl.TEXTURE1);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, DEPTH_SIDE, DEPTH_SIDE, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, bakeFaceDepth(rig, DEPTH_SIDE));
    const picture = smoothTexture(gl, gl.TEXTURE0);
    gl.uniform1i(gl.getUniformLocation(program, 't'), 0);
    gl.uniform1i(gl.getUniformLocation(program, 'f'), 1);
    const shift = gl.getUniformLocation(program, 'd');

    // The browser shrinks a picture far better than a texture lookup does, so the picture is first drawn at exactly
    // the size it is shown and that copy becomes the texture: at rest the canvas looks like the picture under it.
    const scratch = document.createElement('canvas');
    const resize = (next: number): void => {
      const side = Math.max(1, Math.round(next));
      canvas.width = side;
      canvas.height = side;
      scratch.width = side;
      scratch.height = side;
      const ctx = scratch.getContext('2d');
      if (!ctx) throw new Error('no 2d context');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(image, 0, 0, side, side);
      gl.viewport(0, 0, side, side);
      gl.activeTexture(gl.TEXTURE0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, scratch);
    };
    resize(px);

    return {
      draw(sx, sy) {
        gl.uniform2f(shift, sx, sy);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      },
      resize,
      dispose() {
        gl.deleteTexture(picture);
        gl.deleteTexture(depth);
        gl.deleteBuffer(quad);
        gl.deleteProgram(program);
      },
    };
  } catch {
    return null;
  }
}
