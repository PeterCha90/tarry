/**
 * Draws a portrait with the middle of its face pushed to one side (see `faceWeight` in agentEyes.ts, which this
 * shader mirrors). One small WebGL canvas, redrawn only when the direction changes.
 */
import type { FaceGeometry } from './agentEyes';

export interface FaceWarp {
  /** `dx`, `dy`: how far the centre of the face moves, in picture widths. */
  draw(dx: number, dy: number): void;
  /** The canvas is now `px` device pixels wide: take a fresh copy of the picture at that size. */
  resize(px: number): void;
  dispose(): void;
}

const VERTEX = `
attribute vec2 p;
varying vec2 v;
void main() {
  v = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  gl_Position = vec4(p, 0.0, 1.0);
}`;

const FRAGMENT = `
precision mediump float;
varying vec2 v;
uniform sampler2D t;
uniform vec2 d;
uniform vec4 g;
void main() {
  vec2 q = vec2(v.x - g.x, (v.y - g.y) * 1.05);
  float w = clamp(1.0 - dot(q, q) / (g.z * g.z), 0.0, 1.0);
  float k = clamp((g.w + 0.04 - v.y) / 0.16, 0.0, 1.0);
  gl_FragColor = texture2D(t, v - d * (w * w * k * k * (3.0 - 2.0 * k)));
}`;

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null;
}

/** Null when the picture cannot be drawn this way (no WebGL, a lost context): the caller keeps the plain picture. */
export function createFaceWarp(canvas: HTMLCanvasElement, image: HTMLImageElement, geometry: FaceGeometry, px: number): FaceWarp | null {
  if (typeof WebGLRenderingContext === 'undefined') return null;
  try {
    const gl = canvas.getContext('webgl', { antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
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

    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.uniform4f(gl.getUniformLocation(program, 'g'), geometry.cx, geometry.cy, geometry.r, geometry.neck);
    const direction = gl.getUniformLocation(program, 'd');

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
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, scratch);
    };
    resize(px);

    return {
      draw(dx, dy) {
        gl.uniform2f(direction, dx, dy);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      },
      resize,
      dispose() {
        gl.deleteTexture(texture);
        gl.deleteBuffer(quad);
        gl.deleteProgram(program);
      },
    };
  } catch {
    return null;
  }
}
