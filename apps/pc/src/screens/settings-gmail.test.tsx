import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GmailPort, GmailStatus } from '../data/ports';
import { createMockClient } from '../data/mock/client';
import { gmailStatusFromEvent } from '../data/live/localControls';
import { renderApp } from '../test/render';

function fakeClient(initial: GmailStatus | null, over: Partial<GmailPort> = {}) {
  const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online', googleConnected: true });
  let state = initial;
  const listeners = new Set<(s: GmailStatus) => void>();
  const gmail: GmailPort = {
    status: vi.fn(async () => state),
    connect: vi.fn(async () => undefined),
    disconnect: vi.fn(async () => { state = { configured: true, connected: false }; }),
    subscribe: (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    ...over,
  };
  client.gmail = gmail;
  return { client, gmail, set: (s: GmailStatus) => { state = s; }, push: (s: GmailStatus) => { state = s; for (const cb of listeners) cb(s); } };
}

async function gmailSection() {
  const h = await screen.findByRole('heading', { name: 'Gmail' });
  return h.closest('section, .section') as HTMLElement;
}

afterEach(() => vi.useRealTimers());

describe('settings: Gmail', () => {
  it('runtime not reachable: quiet text, no button', async () => {
    const f = fakeClient(null);
    renderApp({ route: '/settings', client: f.client });
    const sec = await gmailSection();
    expect(await within(sec).findByText(/AI를 켠 PC에서 태리가 실행 중일 때/)).toBeInTheDocument();
    expect(within(sec).queryByRole('button')).toBeNull();
  });

  it('not configured: "아직 준비 중이에요" and no button', async () => {
    const f = fakeClient({ configured: false, connected: false });
    renderApp({ route: '/settings', client: f.client });
    const sec = await gmailSection();
    expect(await within(sec).findByText('아직 준비 중이에요')).toBeInTheDocument();
    expect(within(sec).queryByRole('button')).toBeNull();
  });

  it('not connected: honest explanation and a connect button; connect then wait, cancel stops waiting', async () => {
    const f = fakeClient({ configured: true, connected: false });
    const { user } = renderApp({ route: '/settings', client: f.client });
    const sec = await gmailSection();
    expect(await within(sec).findByText(/승인할 때만 보내요/)).toBeInTheDocument();
    expect(within(sec).getByText(/열쇠는 이 PC에만 보관돼요/)).toBeInTheDocument();
    await user.click(within(sec).getByRole('button', { name: 'Gmail 연결하기' }));
    expect(f.gmail.connect).toHaveBeenCalledTimes(1);
    expect(await within(sec).findByText('브라우저에서 계정을 고르고 허용해 주세요')).toBeInTheDocument();
    await user.click(within(sec).getByRole('button', { name: '취소' }));
    expect(within(sec).queryByText('브라우저에서 계정을 고르고 허용해 주세요')).toBeNull();
    expect(within(sec).getByRole('button', { name: 'Gmail 연결하기' })).toBeInTheDocument();
  });

  it('polls status every 2 s after connect and shows the address when connected', async () => {
    const f = fakeClient({ configured: true, connected: false });
    const { user } = renderApp({ route: '/settings', client: f.client });
    const sec = await gmailSection();
    await user.click(await within(sec).findByRole('button', { name: 'Gmail 연결하기' }));
    await within(sec).findByText('브라우저에서 계정을 고르고 허용해 주세요');
    f.set({ configured: true, connected: true, email: 'me@gmail.com' });
    expect(await within(sec).findByText('me@gmail.com 계정에 연결돼 있어요', {}, { timeout: 4000 })).toBeInTheDocument();
    expect(within(sec).queryByText('브라우저에서 계정을 고르고 허용해 주세요')).toBeNull();
  });

  it('stops waiting early on the runtime event', async () => {
    const f = fakeClient({ configured: true, connected: false });
    const { user } = renderApp({ route: '/settings', client: f.client });
    const sec = await gmailSection();
    await user.click(await within(sec).findByRole('button', { name: 'Gmail 연결하기' }));
    await within(sec).findByText('브라우저에서 계정을 고르고 허용해 주세요');
    act(() => f.push({ configured: true, connected: true, email: 'push@gmail.com' }));
    expect(await within(sec).findByText('push@gmail.com 계정에 연결돼 있어요')).toBeInTheDocument();
  });

  it('a failed connect shows the error and leaves the button', async () => {
    const f = fakeClient({ configured: true, connected: false }, { connect: vi.fn(async () => { throw new Error('boom'); }) });
    const { user } = renderApp({ route: '/settings', client: f.client });
    const sec = await gmailSection();
    await user.click(await within(sec).findByRole('button', { name: 'Gmail 연결하기' }));
    expect(await screen.findByText('boom')).toBeInTheDocument();
    expect(within(sec).getByRole('button', { name: 'Gmail 연결하기' })).toBeInTheDocument();
  });

  it('connected: address, and disconnect asks first', async () => {
    const f = fakeClient({ configured: true, connected: true, email: 'me@gmail.com' });
    const { user } = renderApp({ route: '/settings', client: f.client });
    const sec = await gmailSection();
    expect(await within(sec).findByText('me@gmail.com 계정에 연결돼 있어요')).toBeInTheDocument();
    await user.click(within(sec).getByRole('button', { name: '연결 끊기' }));
    expect(f.gmail.disconnect).not.toHaveBeenCalled();
    const dlg = await screen.findByRole('dialog');
    await user.click(within(dlg).getByRole('button', { name: '연결 끊기' }));
    await waitFor(() => expect(f.gmail.disconnect).toHaveBeenCalledTimes(1));
    expect(await within(sec).findByRole('button', { name: 'Gmail 연결하기' })).toBeInTheDocument();
  });

  it('needs reconnect: message and a reconnect button', async () => {
    const f = fakeClient({ configured: true, connected: true, email: 'me@gmail.com', needsReconnect: true });
    const { user } = renderApp({ route: '/settings', client: f.client });
    const sec = await gmailSection();
    expect(await within(sec).findByText(/연결이 만료됐어요/)).toBeInTheDocument();
    await user.click(within(sec).getByRole('button', { name: '다시 연결하기' }));
    expect(f.gmail.connect).toHaveBeenCalledTimes(1);
  });

  it('one Google connect: the calendar first, then the Gmail sign-in starts by itself', async () => {
    const f = fakeClient({ configured: true, connected: false });
    f.client.mockControls!.setGoogleConnected(false);
    const calConnect = vi.spyOn(f.client.calendar, 'connectGoogle');
    const { user } = renderApp({ route: '/settings', client: f.client });
    await user.click(await screen.findByRole('button', { name: 'Google 연결하기' }));
    await waitFor(() => expect(f.gmail.connect).toHaveBeenCalledTimes(1));
    expect(calConnect).toHaveBeenCalledTimes(1);
    expect(calConnect.mock.invocationCallOrder[0]).toBeLessThan((f.gmail.connect as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0]!);
    expect(await screen.findByText(/이어서 Gmail 허용 창이 열려요/)).toBeInTheDocument();
    const sec = await gmailSection();
    expect(await within(sec).findByText('브라우저에서 계정을 고르고 허용해 주세요')).toBeInTheDocument();
  });

  it('one Google connect: Gmail already connected or not set up is left alone', async () => {
    for (const status of [{ configured: true, connected: true, email: 'me@gmail.com' }, { configured: false, connected: false }]) {
      const f = fakeClient(status);
      f.client.mockControls!.setGoogleConnected(false);
      const { user, unmount } = renderApp({ route: '/settings', client: f.client });
      await user.click(await screen.findByRole('button', { name: 'Google 연결하기' }));
      expect(await screen.findByText('Google 캘린더를 연결했어요')).toBeInTheDocument();
      expect(f.gmail.connect).not.toHaveBeenCalled();
      unmount();
    }
  });

  it('one Google connect: a Gmail failure keeps the calendar connected and says so', async () => {
    const f = fakeClient({ configured: true, connected: false }, { connect: vi.fn(async () => { throw new Error('boom'); }) });
    f.client.mockControls!.setGoogleConnected(false);
    const { user } = renderApp({ route: '/settings', client: f.client });
    await user.click(await screen.findByRole('button', { name: 'Google 연결하기' }));
    expect(await screen.findByText(/Gmail은 설정에서 따로 연결해 주세요/)).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: '지금 동기화' })).toBeInTheDocument();
  });

  it('mock mode: connected with a demo address; disconnect and connect toggle', async () => {
    const { user } = renderApp({ route: '/settings' });
    const sec = await gmailSection();
    expect(await within(sec).findByText('tarry.demo@gmail.com 계정에 연결돼 있어요')).toBeInTheDocument();
    await user.click(within(sec).getByRole('button', { name: '연결 끊기' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '연결 끊기' }));
    await user.click(await within(sec).findByRole('button', { name: 'Gmail 연결하기' }));
    expect(await within(sec).findByText('tarry.demo@gmail.com 계정에 연결돼 있어요')).toBeInTheDocument();
  });
});

describe('gmail_status event parsing', () => {
  const s = { configured: true, connected: true, email: 'a@b.c' };
  it('accepts bare, wrapped and custom-event shapes and ignores the rest', () => {
    expect(gmailStatusFromEvent({ type: 'gmail_status', ...s })).toEqual(s);
    expect(gmailStatusFromEvent({ type: 'gmail_status', status: s })).toEqual(s);
    expect(gmailStatusFromEvent({ runId: 'r', seq: 1, event: { type: 'CUSTOM', name: 'gmail_status', value: s } })).toEqual(s);
    expect(gmailStatusFromEvent({ type: 'TEXT_MESSAGE_START' })).toBeNull();
    expect(gmailStatusFromEvent(null)).toBeNull();
  });
});
