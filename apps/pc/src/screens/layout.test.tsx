import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp } from '../test/render';

describe('collapsible layout', () => {
  it('the sidebar collapses to an icon rail, keeps labelled links and remembers the state', async () => {
    const { user, container, unmount } = renderApp({ route: '/todo' });
    const toggle = await screen.findByRole('button', { name: '사이드바 접기' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(container.querySelector('.shell')).toHaveAttribute('data-sidebar', 'expanded');

    await user.click(toggle);
    const open = screen.getByRole('button', { name: '사이드바 펼치기' });
    expect(open).toHaveAttribute('aria-expanded', 'false');
    expect(container.querySelector('.shell')).toHaveAttribute('data-sidebar', 'collapsed');
    // icon-only links keep an accessible name and tooltip
    expect(screen.getByRole('link', { name: '채팅' })).toHaveAttribute('title', '채팅');
    expect(localStorage.getItem('tarry.pc.sidebarCollapsed')).toBe('1');

    // a remount (app restart) restores it
    unmount();
    const again = renderApp({ route: '/todo', keepStorage: true });
    const reopen = await screen.findByRole('button', { name: '사이드바 펼치기' });
    await again.user.click(reopen);
    expect(localStorage.getItem('tarry.pc.sidebarCollapsed')).toBe('0');
  });

  it('the conversation list sits right of the chat and can be hidden; the choice is remembered', async () => {
    const { user, container } = renderApp({ route: '/chat' });
    const toggle = await screen.findByRole('button', { name: '대화 목록 접기' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const chat = container.querySelector('.chat') as HTMLElement;
    // DOM order: chat pane first, list after it (right column)
    const kids = Array.from(chat.children).map((c) => c.className);
    expect(kids.findIndex((c) => c.includes('chat-pane'))).toBeLessThan(kids.findIndex((c) => c.includes('convs-wrap')));
    expect(screen.getByRole('complementary', { name: '대화 목록' })).toBeVisible();

    await user.click(toggle);
    expect(screen.getByRole('button', { name: '대화 목록 펼치기' })).toHaveAttribute('aria-expanded', 'false');
    expect(chat).toHaveAttribute('data-convs', 'closed');
    expect(screen.queryByRole('complementary', { name: '대화 목록' })).not.toBeInTheDocument();
    expect(localStorage.getItem('tarry.pc.convsCollapsed')).toBe('1');

    await user.click(screen.getByRole('button', { name: '대화 목록 펼치기' }));
    expect(screen.getByRole('complementary', { name: '대화 목록' })).toBeVisible();
    expect(localStorage.getItem('tarry.pc.convsCollapsed')).toBe('0');
  });

  it('renders a drag strip across the top of the window', async () => {
    const { container } = renderApp({ route: '/chat' });
    await screen.findByRole('button', { name: '대화 목록 접기' });
    expect(container.querySelector('.titlebar-drag[data-tauri-drag-region]')).not.toBeNull();
  });
});
