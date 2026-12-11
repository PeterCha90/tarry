import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../test/render';
import { Composer } from './Composer';

const box = () => screen.getByRole('textbox') as HTMLTextAreaElement;
const scrollHeight = (value: number) => vi.spyOn(HTMLTextAreaElement.prototype, 'scrollHeight', 'get').mockReturnValue(value);

afterEach(() => vi.restoreAllMocks());

describe('composer height', () => {
  it('a box that mounts hidden keeps its one-row default instead of being squashed to 0px', () => {
    // 보관소 keeps the memo view mounted behind the storage tab (display: none), where the scroll height reads 0
    scrollHeight(0);
    renderWithProviders(<Composer onSend={vi.fn()} />);
    expect(box().style.height).toBe('auto');
  });

  it('fits its text when it can be measured, up to 180px', async () => {
    scrollHeight(56);
    const { user } = renderWithProviders(<Composer onSend={vi.fn()} />);
    expect(box().style.height).toBe('56px');
    expect(box().style.overflowY).toBe('hidden');
    vi.restoreAllMocks();
    scrollHeight(400);
    await user.type(box(), 'a');
    expect(box().style.height).toBe('180px');
    expect(box().style.overflowY).toBe('auto');
  });
});
