/** The puppy's home. The room's 3D picture is stood in for: jsdom cannot draw it. */
import { act, screen, waitFor, within } from '@testing-library/react';
import { useEffect, type RefObject } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { petVaultKey } from '@tarry/client';
import { createMockClient } from '../../data/mock/client';
import { MOCK_USER_ID } from '../../data/mock/seed';
import { PET_SWITCH_KEY } from '../../pet/petSwitch';
import { renderApp } from '../../test/render';
import type { RoomPlay } from './roomPlay';

const room = vi.hoisted(() => ({ fails: false, scale: 0 }));
vi.mock('./RoomCanvas', () => ({
  RoomCanvas: ({ scale, play, onReady, onFail, onEvent }: { scale: number; play: RefObject<RoomPlay | null>; onReady(): void; onFail(e: unknown): void; onEvent(e: 'fed' | 'fetched'): void }) => {
    room.scale = scale;
    useEffect(() => {
      if (room.fails) return onFail(new Error('no picture'));
      // what is tossed or thrown is done at once
      play.current = {
        toss: () => (queueMicrotask(() => onEvent('fed')), true),
        throwBoomerang: () => (queueMicrotask(() => onEvent('fetched')), true),
        update: () => false,
        cancel: () => {},
      };
      onReady();
    }, [play, onReady, onFail, onEvent]);
    return null;
  },
}));

const SHOW = '바탕화면에 강아지 보이기';
const home = async (opts: Parameters<typeof renderApp>[0] = {}) => {
  const app = renderApp({ route: '/pet', ...opts });
  await screen.findByRole('button', { name: '밥 주기' });
  await waitFor(() => expect(screen.getByRole('button', { name: '밥 주기' })).toBeEnabled());
  return app;
};
const check = (id: 'feed' | 'play') => screen.getByTestId(`pet-check-${id}`);

afterEach(() => {
  room.fails = false;
});

describe('the puppy’s home', () => {
  it('is in the side menu with AI on and off and opens /pet', async () => {
    for (const core of ['online', 'none'] as const) {
      const { user, unmount } = renderApp({ route: '/todo', mock: { core } });
      await user.click(within(screen.getByLabelText('주 메뉴')).getByRole('link', { name: '내 강아지' }));
      expect(await screen.findByRole('heading', { name: '내 강아지' })).toBeInTheDocument();
      unmount();
    }
  });

  // `/pet` is also the name of the dog's page (pet.html): the app and the dev server would answer a reload with it
  it('shows at an address that is not a page of its own', async () => {
    await home();
    const link = within(screen.getByLabelText('주 메뉴')).getByRole('link', { name: '내 강아지' });
    expect(link).toHaveAttribute('href', '/puppy');
    expect(link).toHaveAttribute('aria-current', 'page');
  });

  it('feeds, treats and plays, and shows the day’s checks', async () => {
    const { user } = await home();
    expect(check('feed')).toHaveTextContent('아직이에요');
    expect(check('play')).toHaveTextContent('아직이에요');
    expect(screen.getByText('간식 3개')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: '배부름' })).toHaveAttribute('aria-valuenow', '60');

    await user.click(screen.getByRole('button', { name: '밥 주기' }));
    await waitFor(() => expect(check('feed')).toHaveTextContent('했어요'));
    expect(screen.getByRole('progressbar', { name: '배부름' })).toHaveAttribute('aria-valuenow', '100');
    expect(screen.getByRole('button', { name: '밥 주기' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: '간식 주기' }));
    await waitFor(() => expect(screen.getByText('간식 2개')).toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: '놀아 주기' }));
    await waitFor(() => expect(check('play')).toHaveTextContent('했어요'));
    expect(screen.getByText('돌본 날 1일')).toBeInTheDocument();
  });

  it('works with the dog’s window off, and has the slot for what comes next', async () => {
    await home();
    expect(screen.getByRole('switch', { name: SHOW })).not.toBeChecked();
    expect(screen.getByTestId('pet-home-extra')).toBeEmptyDOMElement();
    expect(room.scale).toBeCloseTo(0.6);
  });

  it('the home and Settings move the same switch', async () => {
    const { user } = await home();
    await user.click(screen.getByRole('switch', { name: SHOW }));
    expect(localStorage.getItem(PET_SWITCH_KEY)).toBe('1');
    await user.click(within(screen.getByLabelText('주 메뉴')).getByRole('link', { name: '설정' }));
    const inSettings = await screen.findByRole('switch', { name: SHOW });
    expect(inSettings).toBeChecked();
    await user.click(inSettings);
    await user.click(within(screen.getByLabelText('주 메뉴')).getByRole('link', { name: '내 강아지' }));
    expect(await screen.findByRole('switch', { name: SHOW })).not.toBeChecked();
  });

  it('says so when the dog cannot be drawn, and still takes care of it', async () => {
    room.fails = true;
    const { user } = renderApp({ route: '/pet' });
    expect(await screen.findByText('강아지를 불러오지 못했어요')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: '놀아 주기' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: '밥 주기' }));
    await waitFor(() => expect(check('feed')).toHaveTextContent('했어요'));
  });

  it('with no picture, one care at a time: a double click spends one treat', async () => {
    room.fails = true;
    const client = createMockClient({ signedIn: true });
    let done!: () => void;
    const care = vi.spyOn(client.pet, 'care').mockImplementation(() => new Promise<void>((r) => (done = r)));
    const { user } = renderApp({ route: '/pet', client });
    const treat = await screen.findByRole('button', { name: '간식 주기' });
    await waitFor(() => expect(treat).toBeEnabled());
    await user.dblClick(treat);
    await user.click(screen.getByRole('button', { name: '놀아 주기' }));
    expect(care).toHaveBeenCalledExactlyOnceWith('treat');
    await act(async () => done());
    expect(treat).toBeEnabled();
  });

  it('says so when the record cannot be read', async () => {
    const read = Storage.prototype.getItem;
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key: string) {
      if (key === petVaultKey(MOCK_USER_ID)) throw new Error('the disk says no');
      return read.call(this, key);
    });
    renderApp({ route: '/pet' });
    expect(await screen.findByText('강아지를 불러오지 못했어요')).toBeInTheDocument();
    expect(screen.queryByText('연결되면 돌볼 수 있어요')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '밥 주기' })).toBeDisabled();
    expect(screen.getByRole('switch', { name: SHOW })).toBeInTheDocument();
    vi.restoreAllMocks();
  });

  it('opens when an assistant asks for the screen', async () => {
    renderApp({ route: '/todo' });
    const { OPEN_SCREEN_EVENT } = await import('../../data/live/events');
    act(() => void window.dispatchEvent(new CustomEvent(OPEN_SCREEN_EVENT, { detail: { screen: 'pet' } })));
    expect(await screen.findByRole('heading', { name: '내 강아지' })).toBeInTheDocument();
  });
});
