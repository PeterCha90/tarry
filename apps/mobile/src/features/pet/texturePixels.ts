/**
 * The RGBA of a picture on a phone, which has no canvas to read it from: expo-gl decodes the file into a texture, and
 * the texture is read back through a framebuffer. The desktop does the same job with a canvas.
 *
 * Call it before three takes over the context: it leaves no texture or framebuffer bound, but three would not know.
 */
import type { ExpoWebGLRenderingContext } from 'expo-gl';
import type { Pixels } from '@tarry/pet/dog3d';

export interface LocalImage {
  localUri: string;
  width: number;
  height: number;
}

export function texturePixels(gl: ExpoWebGLRenderingContext, image: LocalImage): Pixels {
  const { width, height } = image;
  const texture = gl.createTexture();
  const framebuffer = gl.createFramebuffer();
  try {
    gl.bindTexture(gl.TEXTURE_2D, texture);
    // expo-gl takes `{ localUri }` where the web takes an image element
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image as unknown as TexImageSource);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('cannot read the texture back');
    // the first row of the picture was uploaded first, so it is read first: from the top left, as `Pixels` wants
    const data = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data);
    return { data, width, height };
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.deleteFramebuffer(framebuffer);
    gl.deleteTexture(texture);
  }
}
