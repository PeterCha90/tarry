/** The puppy's home where no 3D picture can be made at all: a VM, a remote desktop, a blocked GPU. */
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from '../../test/render';

vi.mock('three', async (importOriginal) => ({
  ...(await importOriginal<typeof import('three')>()),
  WebGLRenderer: class {
    constructor() {
      throw new Error('Error creating WebGL context.');
    }
  },
}));

describe('the puppy’s home without WebGL', () => {
  it('keeps the window, says the dog cannot be shown, and still takes care of it', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { user } = renderApp({ route: '/pet' });
    expect(await screen.findByText('강아지를 불러오지 못했어요')).toBeInTheDocument();
    expect(screen.getByLabelText('주 메뉴')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: '바탕화면에 강아지 보이기' })).toBeInTheDocument();

    await waitFor(() => expect(screen.getByRole('button', { name: '밥 주기' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: '밥 주기' }));
    await waitFor(() => expect(within(screen.getByTestId('pet-check-feed')).getByText('했어요')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: '간식 주기' }));
    await waitFor(() => expect(screen.getByText('간식 2개')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: '놀아 주기' }));
    await waitFor(() => expect(screen.getByText('돌본 날 1일')).toBeInTheDocument());
    quiet.mockRestore();
  });
});
