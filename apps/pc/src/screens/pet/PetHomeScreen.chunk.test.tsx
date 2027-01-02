/** The puppy's home when its part of the app cannot be read. */
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from '../../test/render';

vi.mock('./PetHomeScreen', () => {
  throw new Error('Failed to fetch dynamically imported module');
});

describe('the puppy’s home that cannot be loaded', () => {
  it('says so and leaves the rest of Tarry there', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderApp({ route: '/pet' });
    expect(await screen.findByRole('alert')).toHaveTextContent('강아지를 불러오지 못했어요');
    expect(screen.getByLabelText('주 메뉴')).toBeInTheDocument();
    quiet.mockRestore();
  });
});
