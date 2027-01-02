import type { ExpoWebGLRenderingContext } from 'expo-gl';
import { texturePixels } from './texturePixels';

const image = { localUri: 'file:///dog.jpg', width: 2, height: 1 };

function fakeGl(complete: boolean) {
  const gl = {
    TEXTURE_2D: 1, RGBA: 2, UNSIGNED_BYTE: 3, FRAMEBUFFER: 4, COLOR_ATTACHMENT0: 5, FRAMEBUFFER_COMPLETE: 6,
    createTexture: jest.fn(() => 'texture'),
    createFramebuffer: jest.fn(() => 'framebuffer'),
    bindTexture: jest.fn(),
    bindFramebuffer: jest.fn(),
    texImage2D: jest.fn(),
    framebufferTexture2D: jest.fn(),
    checkFramebufferStatus: jest.fn(() => (complete ? 6 : 0)),
    readPixels: jest.fn((...args: unknown[]) => (args[6] as Uint8Array).set([10, 20, 30, 255, 40, 50, 60, 255])),
    deleteFramebuffer: jest.fn(),
    deleteTexture: jest.fn(),
  };
  return gl;
}
const asGl = (gl: ReturnType<typeof fakeGl>) => gl as unknown as ExpoWebGLRenderingContext;

test('reads the picture back and leaves nothing bound', () => {
  const gl = fakeGl(true);
  expect(texturePixels(asGl(gl), image)).toEqual({ width: 2, height: 1, data: new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]) });
  expect(gl.bindFramebuffer).toHaveBeenLastCalledWith(4, null);
  expect(gl.bindTexture).toHaveBeenLastCalledWith(1, null);
  expect(gl.deleteTexture).toHaveBeenCalledWith('texture');
});

test('says so, and still cleans up, when the texture cannot be read', () => {
  const gl = fakeGl(false);
  expect(() => texturePixels(asGl(gl), image)).toThrow('cannot read');
  expect(gl.deleteFramebuffer).toHaveBeenCalledWith('framebuffer');
});
