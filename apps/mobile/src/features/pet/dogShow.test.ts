import type { Dog3D } from '@tarry/pet/dog3d';
import { createDogShow, ROUND } from './dogShow';

function fakeDog() {
  const dog = {
    root: { position: { x: 0, y: 0, z: 0 }, scale: { x: 1 } },
    groundSpeed: 0,
    travelDirection: 0,
    setAction: jest.fn(),
    setHeading: jest.fn((heading: number) => {
      dog.travelDirection = heading;
    }),
    lookAt: jest.fn(),
    update: jest.fn(),
  };
  return dog;
}
const owner = { x: 0, y: 2, z: 5 };
const show = (dog: ReturnType<typeof fakeDog>, reach = 1) => createDogShow(dog as unknown as Dog3D, owner, reach);
const run = (it: ReturnType<typeof show>, seconds: number) => {
  for (let i = 0; i < Math.round(seconds * 10); i++) it.update(0.1);
};

test('goes round the actions by itself, starting each once', () => {
  const dog = fakeDog();
  const total = ROUND.reduce((sum, [, seconds]) => sum + seconds, 0);
  run(show(dog), total - 0.5);
  expect(dog.setAction.mock.calls.map(([name]) => name)).toEqual(ROUND.map(([name]) => name));
});

test('walks across, turns back at the side, and looks at the viewer only when standing', () => {
  const dog = fakeDog();
  const it = show(dog);
  it.set('walk');
  dog.groundSpeed = 1;
  run(it, 0.5);
  expect(dog.root.position.x).toBeCloseTo(0.5);
  expect(dog.lookAt).toHaveBeenLastCalledWith(null);
  run(it, 1);
  expect(dog.setHeading).toHaveBeenLastCalledWith(-Math.PI / 2);
  expect(dog.root.position.x).toBeLessThan(1);
  dog.groundSpeed = 0;
  it.set('idle');
  it.update(0.1);
  expect(dog.lookAt).toHaveBeenLastCalledWith({ x: -dog.root.position.x, y: 2, z: 5 });
});

test('moves the ground no further than the dog is moved in one slow frame', () => {
  const dog = fakeDog();
  const it = show(dog, 10);
  it.set('walk');
  dog.groundSpeed = 1;
  it.update(0.5);
  expect(dog.root.position.x).toBeCloseTo(0.1);
  expect(dog.update).toHaveBeenLastCalledWith(0.1);
});

test('a puppy smaller than grown goes that much less far', () => {
  const dog = fakeDog();
  dog.root.scale.x = 0.6;
  const it = show(dog);
  it.set('walk');
  dog.groundSpeed = 1;
  run(it, 0.5);
  expect(dog.root.position.x).toBeCloseTo(0.3);
});
