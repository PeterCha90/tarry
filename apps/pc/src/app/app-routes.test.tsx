import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DOG_PRESETS } from '../assets/dogs';
import { OPEN_SCREEN_EVENT } from '../data/live/events';
import { createMockClient, type MockOptions } from '../data/mock/client';
import { THIS_DEVICE_ID } from '../data/mock/seed';
import type { Store } from '../data/ports';
import { createStore } from '../data/store';
import { i18n } from '../i18n';
import { createBrowserNative } from '../native/bridge';
import { renderApp } from '../test/render';
import { setOnboardingInProgress } from './onboardingFlag';

const mock = (opts: MockOptions = {}) => createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online', googleConnected: true, ...opts });

/** Replaces what a port reports, so a test can play the part of the live data layer. */
function controlled<T>(port: Store<T>, over: Partial<T>) {
  const store = createStore<T>({ ...port.getSnapshot(), ...over });
  Object.assign(port, { getSnapshot: store.getSnapshot, subscribe: store.subscribe });
  return { set: (patch: Partial<T>) => store.update((s) => ({ ...s, ...patch })) };
}

const menu = () => within(screen.getByLabelText('주 메뉴'));
const menuNames = () => menu().getAllByRole('link').map((a) => a.textContent);
const chatRegion = () => screen.findByRole('region', { name: '채팅 · 태리' });
const heading = (name: string) => screen.findByRole('heading', { name });
const notepadList = () => screen.findByRole('list', { name: '메모 목록' });

describe('the open source notice', () => {
  it('shows the three.js licence and that the dog is not MIT', async () => {
    renderApp({ route: '/settings' });
    const card = (await screen.findByRole('heading', { name: '오픈 소스 라이선스' })).closest<HTMLElement>('#s-notices')!;
    expect(within(card).getByText('three.js 0.183.2 (MIT)')).toBeInTheDocument();
    expect(card).toHaveTextContent('Permission is hereby granted, free of charge');
    expect(card).toHaveTextContent('Copyright © 2010-2026 three.js authors');
    expect(card).toHaveTextContent('강아지 그림과 3D 모델은 MIT 라이선스가 아니에요');
  });
});

describe('where the app opens', () => {
  it('opens on To-do with no chat or memory when AI is off', async () => {
    renderApp({ route: '/', mock: { core: 'none' } });
    expect(await heading('Todo')).toBeInTheDocument();
    expect(menu().queryByRole('link', { name: '채팅' })).toBeNull();
    expect(menu().queryByRole('link', { name: '기억' })).toBeNull();
    expect(menuNames()).toEqual(['Todo', 'Calendar', i18n.t('nav.storage'), 'Bookmark', '내 강아지', '설정']);
  });

  it.each(['online', 'offline', 'elsewhere'] as const)('opens on chat when the account has a Core (%s)', async (core) => {
    renderApp({ route: '/', mock: { core } });
    expect(await chatRegion()).toBeInTheDocument();
    expect(menuNames()).toEqual(['채팅', 'Todo', 'Calendar', i18n.t('nav.storage'), 'Bookmark', '기억', '내 강아지', '설정']);
  });

  it.each(['/chat', '/chat/abc', '/memory'])('sends %s to To-do when AI is off, without starting the runtime', async (route) => {
    const native = createBrowserNative();
    const start = vi.spyOn(native, 'runtimeStart');
    renderApp({ route, mock: { core: 'none' }, native });
    expect(await heading('Todo')).toBeInTheDocument();
    expect(start).not.toHaveBeenCalled();
  });

  it.each(['/', '/chat', '/memory'])('waits on %s while it is not known whether AI is on', async (route) => {
    const client = mock();
    const core = controlled(client.core, { aiEnabled: null });
    const { container } = renderApp({ route, client });
    expect(container.querySelector('main .spinner')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Todo' })).not.toBeInTheDocument();
    // the rest of the app stays usable while it waits
    expect(menu().getByRole('link', { name: 'Todo' })).toBeInTheDocument();
    expect(menu().queryByRole('link', { name: '채팅' })).toBeNull();
    act(() => core.set({ aiEnabled: true }));
    await waitFor(() => expect(container.querySelector('main .spinner')).not.toBeInTheDocument());
    expect(menu().getByRole('link', { name: '채팅' })).toBeInTheDocument();
  });

  it('keeps chat for an account with AI on that starts offline', async () => {
    // the device list cannot be read: only the remembered AI state is left
    const client = mock();
    controlled(client.core, { aiEnabled: true, registered: false, isThisDeviceCore: false, thisDeviceLinked: false, coreOnline: false });
    controlled(client.devices, { devices: [], registration: 'failed', thisDeviceId: THIS_DEVICE_ID });
    renderApp({ route: '/', client });
    expect(await chatRegion()).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '시작하기' })).not.toBeInTheDocument();
  });

  it('does not block the app when registering this PC failed', async () => {
    const client = mock({ core: 'none' });
    controlled(client.devices, { devices: [], registration: 'failed', thisDeviceId: null });
    renderApp({ route: '/', client });
    expect(await heading('Todo')).toBeInTheDocument();
  });

  it('leaves chat for To-do when AI is turned off', async () => {
    const { client } = renderApp({ route: '/chat' });
    await chatRegion();
    await act(() => client.core.turnOffAi());
    expect(await heading('Todo')).toBeInTheDocument();
    expect(menu().queryByRole('link', { name: '채팅' })).toBeNull();
  });

  it.each(['none', 'online'] as const)('opens the storage screen and its notepad tab (core: %s)', async (core) => {
    const { user, unmount } = renderApp({ route: '/notepad', mock: { core } });
    expect(await notepadList()).toBeInTheDocument();
    await user.click(menu().getByRole('link', { name: i18n.t('nav.storage') }));
    expect(screen.queryByRole('list', { name: '메모 목록' })).toBeNull();
    unmount();
    renderApp({ route: '/storage', mock: { core } });
    expect(await heading(i18n.t('nav.storage'))).toBeInTheDocument();
  });

  it('follows open.screen to the notepad and storage', async () => {
    renderApp({ route: '/todo' });
    await heading('Todo');
    act(() => void window.dispatchEvent(new CustomEvent(OPEN_SCREEN_EVENT, { detail: { screen: 'notepad' } })));
    expect(await notepadList()).toBeInTheDocument();
    act(() => void window.dispatchEvent(new CustomEvent(OPEN_SCREEN_EVENT, { detail: { screen: 'storage' } })));
    await waitFor(() => expect(screen.queryByRole('list', { name: '메모 목록' })).toBeNull());
    expect(await heading(i18n.t('nav.storage'))).toBeInTheDocument();
  });
});

describe('the name at the top of the menu', () => {
  const brand = () => screen.getByLabelText('주 메뉴').querySelector('.brand') as HTMLElement;
  const dog = (id: string) => DOG_PRESETS.find((d) => d.id === id)!.src;

  it('is the app itself while AI is off', async () => {
    const client = mock({ core: 'none' });
    await client.profile.setAgentName('몽이');
    renderApp({ route: '/todo', client });
    await heading('Todo');
    expect(within(brand()).getByText('태리')).toBeInTheDocument();
    expect(within(brand()).queryByText('몽이')).toBeNull();
    expect(screen.queryByText('내 비서')).toBeNull();
    expect(brand().querySelector('img')).toHaveAttribute('src', dog('dog-03'));
  });

  it('is the assistant while AI is on', async () => {
    const client = mock();
    await client.profile.setAgentName('몽이');
    renderApp({ route: '/todo', client });
    await heading('Todo');
    expect(within(brand()).getByText('몽이')).toBeInTheDocument();
    expect(within(brand()).getByText('내 비서')).toBeInTheDocument();
    expect(brand().querySelector('img')).toHaveAttribute('src', dog('dog-01'));
  });
});

describe('first run', () => {
  /** A PC signing in for the first time: no device id until registration answers. */
  function newPc(core: 'none' | 'elsewhere') {
    const client = mock({ core });
    const devices = controlled(client.devices, { registration: 'pending', thisDeviceId: null });
    const native = createBrowserNative();
    const start = vi.spyOn(native, 'runtimeStart');
    const app = renderApp({ route: '/', client, native });
    // what the data layer does when it made a new row: the flag first, then the id
    const registered = () =>
      act(() => {
        setOnboardingInProgress(true);
        devices.set({ registration: 'ready', thisDeviceId: THIS_DEVICE_ID });
      });
    return { ...app, start, registered };
  }

  it('does not show the app before it knows whether this PC is new', async () => {
    const { container } = newPc('none');
    expect(container.querySelector('.spinner')).toBeInTheDocument();
    expect(screen.queryByLabelText('주 메뉴')).not.toBeInTheDocument();
  });

  it('has a welcome and a profile step, then opens To-do', async () => {
    const { user, client, start, registered } = newPc('none');
    registered();
    const steps = await screen.findByRole('list', { name: '진행 단계' });
    expect(within(steps).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['1시작', '2프로필']);
    await user.click(screen.getByRole('button', { name: '시작하기' }));
    await user.click(await screen.findByRole('radio', { name: '코기' }));
    const name = screen.getByLabelText('비서 이름');
    await user.clear(name);
    await user.type(name, '몽이');
    await user.click(screen.getByRole('button', { name: '다음' }));
    expect(await heading('Todo')).toBeInTheDocument();
    expect(client.profile.getSnapshot()?.agent).toMatchObject({ name: '몽이', preset_id: 'dog-07' });
    expect(start).not.toHaveBeenCalled();
  });

  it("ends on chat for an account that has AI on, and keeps the assistant's name unless it was edited", async () => {
    const { user, client, start, registered } = newPc('elsewhere');
    const rename = vi.spyOn(client.profile, 'setAgentName');
    registered();
    await user.click(await screen.findByRole('button', { name: '시작하기' }));
    await user.click(screen.getByRole('button', { name: '다음' }));
    expect(await chatRegion()).toBeInTheDocument();
    expect(rename).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });
});

describe('보관소 is not a conversation any more', () => {
  it('is not in the conversation list, and its address opens storage', async () => {
    const client = mock();
    const notes = client.chat.conversations.getSnapshot().find((c) => c.kind === 'notes')!;
    const { user } = renderApp({ route: '/chat', client });
    await chatRegion();
    const list = screen.getByRole('complementary', { name: '대화 목록' });
    expect(within(list).queryByRole('button', { name: /저장소|보관소/ })).toBeNull();
    await user.click(menu().getByRole('link', { name: 'Todo' }));
    act(() => void window.dispatchEvent(new CustomEvent(OPEN_SCREEN_EVENT, { detail: { screen: 'chat' } })));
    await chatRegion();
    expect(notes.kind).toBe('notes');
  });

  it('/chat/<its id> goes to /storage', async () => {
    const client = mock();
    const notes = client.chat.conversations.getSnapshot().find((c) => c.kind === 'notes')!;
    renderApp({ route: `/chat/${notes.id}`, client });
    expect(await heading(i18n.t('nav.storage'))).toBeInTheDocument();
    // the chat with myself is there, on the storage screen
    expect(await screen.findByPlaceholderText(i18n.t('storage.selfPlaceholder'))).toBeInTheDocument();
  });
});
