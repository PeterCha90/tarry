import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { embeddedImage } from './glb';

const dog = () => {
  const file = readFileSync(join(__dirname, '../../../../../packages/pet/assets/3d/dog.glb'));
  return new Uint8Array(file).buffer;
};

test("takes the dog's JPEG texture out of the model", () => {
  const image = embeddedImage(dog(), 0);
  expect(image.mimeType).toBe('image/jpeg');
  expect([image.width, image.height]).toEqual([2048, 2048]);
  expect([...image.bytes.subarray(0, 2)]).toEqual([0xff, 0xd8]);
  expect([...image.bytes.subarray(-2)]).toEqual([0xff, 0xd9]);
});

test('refuses what it cannot read', () => {
  expect(() => embeddedImage(new ArrayBuffer(40), 0)).toThrow('not a binary glTF');
  expect(() => embeddedImage(dog().slice(0, 1000), 0)).toThrow('cut short');
  expect(() => embeddedImage(dog(), 7)).toThrow('texture 7');
});
