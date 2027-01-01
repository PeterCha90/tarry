import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { PetPlayer } from '@tarry/pet';
import { ThemeProvider } from '@/theme';
import { PetSpikeScreen } from './PetSpikeScreen';

// The real player on the real puppy files; only the drawing and the reading of files are stand-ins.
let mockPlayer: PetPlayer | undefined;
jest.mock('./PetGLView', () => ({
  PetGLView: ({ player }: { player: PetPlayer }) => {
    mockPlayer = player;
    return null;
  },
}));
const mockLoadAtlas = jest.fn();
jest.mock('./assets', () => ({ loadAtlas: () => mockLoadAtlas() }));

const atlas = () => readFileSync(join(__dirname, '../../../../../packages/pet/assets/puppy.atlas'), 'utf8');
const show = () =>
  render(
    <ThemeProvider>
      <PetSpikeScreen />
    </ThemeProvider>,
  );

beforeEach(() => {
  mockPlayer = undefined;
  mockLoadAtlas.mockImplementation(async () => atlas());
});

test('shows the walking puppy grown, and each button changes its growth', async () => {
  await show();
  await act(async () => undefined);
  expect(mockPlayer!.scale).toBe(1);
  for (const [label, scale] of [['0%', 0.6], ['25%', 0.7], ['50%', 0.8], ['75%', 0.9], ['100%', 1]] as const) {
    await fireEvent.press(screen.getByText(label));
    expect(mockPlayer!.scale).toBeCloseTo(scale);
  }
});

test('names the part that failed to load', async () => {
  mockLoadAtlas.mockImplementation(async () => 'not an atlas');
  await show();
  await act(async () => undefined);
  expect(screen.getByText(/^atlas: /)).toBeOnTheScreen();
});
