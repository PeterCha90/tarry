import { act, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../test/render';
import { StorageBoard } from './StorageBoard';
import { storageColumns } from './storageLogic';

describe('storageColumns', () => {
  it('follows the saved choice and keeps the tree when the board is wide', () => {
    expect(storageColumns(660, false, false)).toEqual({ chat: true, tree: true });
    expect(storageColumns(1200, true, false)).toEqual({ chat: false, tree: true });
    // a hand-made narrow state means nothing once wide
    expect(storageColumns(1200, true, true)).toEqual({ chat: false, tree: true });
  });

  it('collapses the chat below 660px whatever was saved', () => {
    expect(storageColumns(659, false, false)).toEqual({ chat: false, tree: true });
    expect(storageColumns(659, true, false)).toEqual({ chat: false, tree: true });
  });

  it('gives the tree up when the chat is expanded by hand below 660px', () => {
    expect(storageColumns(659, true, true)).toEqual({ chat: true, tree: false });
    expect(storageColumns(659, false, true)).toEqual({ chat: true, tree: false });
  });
});

describe('StorageBoard width', () => {
  const observers = new Map<Element, (width: number) => void>();
  const resize = (width: number) => act(() => observers.get(document.querySelector('.storage-board')!)!(width));
  const chat = () => screen.queryByRole('region', { name: '나와의 채팅' });
  const tree = () => screen.queryByRole('navigation', { name: '폴더 목록' });

  beforeEach(() => {
    localStorage.clear();
    observers.clear();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private cb: ResizeObserverCallback) {}
        observe(el: Element) {
          observers.set(el, (width) => this.cb([{ target: el, contentRect: { width } } as ResizeObserverEntry], this as never));
        }
        unobserve() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('gives columns up as the board narrows and brings them back, leaving the saved choice alone', async () => {
    localStorage.setItem('tarry.pc.selfChatCollapsed', '0');
    const { user } = renderWithProviders(<StorageBoard />);
    resize(900);
    expect(chat()).toBeInTheDocument();
    expect(tree()).toBeInTheDocument();

    resize(600);
    expect(chat()).not.toBeInTheDocument();
    expect(tree()).toBeInTheDocument();
    expect(localStorage.getItem('tarry.pc.selfChatCollapsed')).toBe('0');

    await user.click(screen.getByRole('button', { name: '나와의 채팅 펼치기' }));
    expect(chat()).toBeInTheDocument();
    // hidden: neither read nor reachable
    expect(tree()).not.toBeInTheDocument();
    expect(document.querySelector('.folder-tree')!.closest('[hidden]')).not.toBeNull();

    resize(900);
    expect(chat()).toBeInTheDocument();
    expect(tree()).toBeInTheDocument();
    // widening dropped the hand-made state: shrinking collapses again
    resize(600);
    expect(chat()).not.toBeInTheDocument();
    expect(localStorage.getItem('tarry.pc.selfChatCollapsed')).toBe('0');
  });

  it('a collapse saved while wide comes back after widening, whatever was done while narrow', async () => {
    const { user } = renderWithProviders(<StorageBoard />);
    resize(900);
    await user.click(screen.getByRole('button', { name: '나와의 채팅 접기' }));
    resize(600);
    await user.click(screen.getByRole('button', { name: '나와의 채팅 펼치기' }));
    await user.click(screen.getByRole('button', { name: '나와의 채팅 접기' }));
    expect(tree()).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '나와의 채팅 펼치기' })).toHaveFocus();
    resize(900);
    expect(chat()).not.toBeInTheDocument();
    expect(localStorage.getItem('tarry.pc.selfChatCollapsed')).toBe('1');
  });

  it('a resize does not steal the focus', async () => {
    const { user } = renderWithProviders(<StorageBoard />);
    resize(900);
    await user.click(screen.getByRole('button', { name: '나와의 채팅 접기' }));
    await user.click(screen.getByRole('button', { name: '나와의 채팅 펼치기' }));
    const upload = screen.getByRole('button', { name: '파일 올리기' });
    upload.focus();
    resize(600);
    expect(upload).toHaveFocus();
  });

  it('keeps the expand button out of the folder navigation', () => {
    renderWithProviders(<StorageBoard />);
    resize(600);
    expect(within(tree()!).queryByRole('button', { name: '나와의 채팅 펼치기' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '나와의 채팅 펼치기' })).toBeInTheDocument();
  });
});
