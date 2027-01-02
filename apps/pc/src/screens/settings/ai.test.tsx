import { readFileSync } from 'node:fs';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { TarryError } from '@tarry/client';
import { AppProviders } from '../../app/AppProviders';
import { createMockClient, type MockOptions } from '../../data/mock/client';
import type { TarryClient } from '../../data/ports';
import { createBrowserNative, type EngineInfo, type NativeApi } from '../../native/bridge';
import { renderApp } from '../../test/render';
import { SettingsScreen } from './SettingsScreen';

const GROUPS = Array.from({ length: 13 }, (_, i) => `AB${String.fromCharCode(65 + i)}D`);

function setup(core: MockOptions['core'] = 'none', mock: MockOptions = {}) {
  localStorage.clear();
  const client = createMockClient({ streamDelayMs: 0, signedIn: true, googleConnected: true, ...mock, core });
  const native: NativeApi = {
    ...createBrowserNative(),
    recoveryGenerate: vi.fn(async () => ({ groups: GROUPS, challenge: [0, 1] as [number, number] })),
    recoveryVerify: vi.fn(async () => true),
    recoveryCommit: vi.fn(async () => undefined),
    recoveryDiscard: vi.fn(async () => undefined),
  };
  return { client, native };
}

/** Settings alone, with a stand-in for the chat screen it leads to. */
function open({ client, native }: { client: TarryClient; native: NativeApi }) {
  const user = userEvent.setup();
  render(
    <AppProviders client={client} native={native}>
      <MemoryRouter initialEntries={['/settings']}>
        <Routes>
          <Route path="/settings" element={<SettingsScreen />} />
          <Route path="/chat" element={<p>chat screen</p>} />
        </Routes>
      </MemoryRouter>
    </AppProviders>,
  );
  return user;
}

const section = (id: string) => document.getElementById(id) as HTMLElement;
const turnOnDialog = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(within(section('s-ai')).getByRole('button', { name: 'AI 켜기' }));
  return screen.findByRole('dialog', { name: 'AI 켜기' });
};
const toFinish = async (user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) => {
  const next = within(dialog).getByRole('button', { name: '다음' });
  await waitFor(() => expect(next).toBeEnabled());
  await user.click(next);
  await user.click(await within(dialog).findByRole('checkbox'));
  await user.click(within(dialog).getByRole('button', { name: /다음|확인/ }));
  await user.type(within(dialog).getByLabelText(/^1/), GROUPS[0]!);
  await user.type(within(dialog).getByLabelText(/^2/), GROUPS[1]!);
  await user.click(within(dialog).getByRole('button', { name: '확인했어요' }));
  return within(dialog).findByRole('button', { name: '켜기' });
};

const HERE_ONLY = ['s-gmail', 's-keys', 's-folders'];
const HERE_ONLY_NAV = ['Gmail', 'API 키', '작업 폴더'];

describe('API keys, work folders and Gmail', () => {
  const nav = (name: string) => within(screen.getByRole('navigation')).queryByRole('button', { name });

  it('are there on the PC that runs AI', () => {
    open(setup('online'));
    for (const id of HERE_ONLY) expect(section(id), id).toBeInTheDocument();
    for (const name of HERE_ONLY_NAV) expect(nav(name), name).toBeInTheDocument();
  });

  it('are hidden when another PC runs it, while history stays', () => {
    open(setup('elsewhere'));
    for (const id of HERE_ONLY) expect(section(id), id).toBeNull();
    for (const name of HERE_ONLY_NAV) expect(nav(name), name).toBeNull();
    expect(section('s-history')).toBeInTheDocument();
  });

  it('connects Google for the calendar only when another PC runs AI', async () => {
    const s = setup('elsewhere', { googleConnected: false, gmail: 'disconnected' });
    const google = vi.spyOn(s.client.calendar, 'connectGoogle');
    const gmail = vi.spyOn(s.client.gmail, 'connect');
    const user = open(s);
    const gcal = within(section('s-gcal'));
    expect(gcal.getByText(/한 번 연결하면 캘린더를 쓸 수 있어요/)).toBeInTheDocument();
    await user.click(gcal.getByRole('button', { name: /Google/ }));
    await waitFor(() => expect(google).toHaveBeenCalled());
    await screen.findByText(/회사/);
    expect(gmail).not.toHaveBeenCalled();
  });

  it.each([
    ['none', false],
    ['elsewhere', false],
    ['online', true],
  ] as const)('the calendar page asks for Gmail only on the PC that runs AI (%s)', async (core, mail) => {
    const { user, client } = renderApp({ route: '/calendar', mock: { core, googleConnected: false, gmail: 'disconnected' } });
    const google = vi.spyOn(client.calendar, 'connectGoogle');
    const gmail = vi.spyOn(client.gmail, 'connect');
    expect(await screen.findByText(mail ? /캘린더와 Gmail에만 써요/ : /캘린더에만 써요/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Google 계정 연결|Google/ }));
    await waitFor(() => expect(google).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText(/캘린더(와 Gmail)?에만 써요/)).toBeNull());
    await new Promise((r) => setTimeout(r, 20));
    expect(gmail).toHaveBeenCalledTimes(mail ? 1 : 0);
  });
});

describe('settings without AI', () => {
  it('shows only what works without it', () => {
    open(setup());
    for (const id of ['s-ai', 's-profile', 's-devices', 's-gcal', 's-general', 's-notify', 's-appearance', 's-language', 's-version', 's-support', 's-account']) expect(section(id), id).toBeInTheDocument();
    for (const id of ['s-engine', 's-core', 's-skills', 's-gmail', 's-keys', 's-folders', 's-history']) expect(section(id), id).toBeNull();
    for (const name of HERE_ONLY_NAV) expect(within(screen.getByRole('navigation')).queryByRole('button', { name }), name).toBeNull();
    const nav = within(screen.getByRole('navigation'));
    expect(nav.getByRole('button', { name: 'AI' })).toBeInTheDocument();
    expect(nav.queryByRole('button', { name: 'AI를 켠 PC' })).toBeNull();
    expect(nav.queryByRole('button', { name: 'AI 엔진' })).toBeNull();
  });

  it('turns autostart on from the general section', async () => {
    const s = setup();
    const set = vi.spyOn(s.native, 'setAutostart');
    const user = open(s);
    await user.click(within(section('s-general')).getByRole('switch', { name: '자동 시작' }));
    expect(set).toHaveBeenCalledWith(true);
  });

  it('shows how much storage is used, and nothing when it cannot be asked', async () => {
    const s = setup();
    s.client.storage.usage = async () => ({ usedBytes: 335544320, quotaBytes: 1073741824 });
    open(s);
    expect(await within(section('s-general')).findByText('사용 중 320MB / 1GB')).toBeInTheDocument();
  });

  it('hides the storage line when the usage request fails', async () => {
    const s = setup();
    const usage = vi.fn(async () => Promise.reject(new Error('offline')));
    s.client.storage.usage = usage;
    open(s);
    await waitFor(() => expect(usage).toHaveBeenCalled());
    expect(screen.queryByText(/사용 중/)).toBeNull();
  });

  it('connects Google for the calendar only', async () => {
    const s = setup('none', { googleConnected: false, gmail: 'disconnected' });
    const google = vi.spyOn(s.client.calendar, 'connectGoogle');
    const gmail = vi.spyOn(s.client.gmail, 'connect');
    const user = open(s);
    await user.click(within(section('s-gcal')).getByRole('button', { name: /Google/ }));
    await waitFor(() => expect(google).toHaveBeenCalled());
    await screen.findByText(/회사/);
    expect(gmail).not.toHaveBeenCalled();
  });
});

describe('turning AI on', () => {
  it('numbers each step once, in a row without list markers', async () => {
    const s = setup();
    const dialog = await turnOnDialog(open(s));
    const list = within(dialog).getByRole('list', { name: '진행 단계' });
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['1. 엔진 고르기', '2. 복구 키', '3. 켜기']);
    // the browser would draw its own numbers and indent otherwise (jsdom does not apply the stylesheet)
    expect(list).toHaveClass('ai-steps');
    expect(readFileSync('src/styles/app.css', 'utf8')).toMatch(/\.ai-steps \{[^}]*padding: 0;[^}]*list-style: none;/);
  });

  it('starts each step at the top of the dialog', async () => {
    const s = setup();
    const user = open(s);
    const dialog = await turnOnDialog(user);
    const body = dialog.querySelector('.modal-body')!;
    // jsdom has no layout: stand in for a body the user scrolled down to reach the button
    let top = 164;
    Object.defineProperty(body, 'scrollTop', { configurable: true, get: () => top, set: (v: number) => void (top = v) });
    const next = within(dialog).getByRole('button', { name: '다음' });
    await waitFor(() => expect(next).toBeEnabled());
    await user.click(next);
    await within(dialog).findByRole('checkbox');
    expect(top).toBe(0);
  });

  it('goes engine, key, recovery key, then turns it on once and opens the chat', async () => {
    const s = setup();
    const turnOn = vi.spyOn(s.client.core, 'turnOnAi');
    const user = open(s);
    const dialog = await turnOnDialog(user);
    await user.type(await within(dialog).findByLabelText('claude-code API 키'), 'sk-ant-x');
    await user.click(within(dialog).getAllByRole('button', { name: '저장' })[0]!);
    await waitFor(async () => expect(await s.native.engineKeyExists('claude-code')).toBe(true));
    const finish = await toFinish(user, dialog);
    expect(turnOn).not.toHaveBeenCalled();
    await user.click(finish);
    expect(await screen.findByText('chat screen')).toBeInTheDocument();
    expect(turnOn).toHaveBeenCalledTimes(1);
  });

  it('refuses wrong recovery words and accepts the right ones', async () => {
    const s = setup();
    // the browser stand-in really compares the words, unlike the stubs above
    const real = createBrowserNative();
    s.native.recoveryGenerate = real.recoveryGenerate;
    s.native.recoveryVerify = real.recoveryVerify;
    s.native.recoveryCommit = vi.fn(real.recoveryCommit);
    s.native.recoveryDiscard = real.recoveryDiscard;
    const user = open(s);
    const dialog = await turnOnDialog(user);
    const next = within(dialog).getByRole('button', { name: '다음' });
    await waitFor(() => expect(next).toBeEnabled());
    await user.click(next);
    const grid = await within(dialog).findByTestId('recovery-key');
    await waitFor(() => expect(grid.querySelectorAll('.recovery-word')).toHaveLength(13));
    const groups = [...grid.querySelectorAll('.recovery-word .mono')].map((e) => e.textContent!);
    await user.click(within(dialog).getByRole('checkbox'));
    await user.click(within(dialog).getByRole('button', { name: '다음: 확인하기' }));
    const inputs = within(dialog).getAllByRole('textbox');
    const asked = inputs.map((i) => Number(within(dialog).getByText((_, el) => el?.getAttribute('for') === i.id).textContent!.match(/\d+/)![0]) - 1);
    for (const input of inputs) await user.type(input, '0000');
    await user.click(within(dialog).getByRole('button', { name: '확인했어요' }));
    expect(await within(dialog).findByText(/복구 키와 맞지 않아요/)).toBeInTheDocument();
    expect(s.native.recoveryCommit).not.toHaveBeenCalled();
    expect(within(dialog).queryByRole('button', { name: '켜기' })).toBeNull();
    for (const [n, input] of inputs.entries()) {
      await user.clear(input);
      await user.type(input, groups[asked[n]!]!);
    }
    await user.click(within(dialog).getByRole('button', { name: '확인했어요' }));
    expect(await within(dialog).findByRole('button', { name: '켜기' })).toBeInTheDocument();
    expect(s.native.recoveryCommit).toHaveBeenCalledTimes(1);
  });

  it('goes on without a key when the engine is already signed in', async () => {
    const user = open(setup());
    const dialog = await turnOnDialog(user);
    expect(await within(dialog).findByText('이미 로그인되어 있으면 키 없이 넘어가도 돼요')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: '다음' }));
    expect(await within(dialog).findByTestId('recovery-key')).toBeInTheDocument();
  });

  it('cannot go on without an installed engine, and looks again on request', async () => {
    const s = setup();
    const none: EngineInfo[] = [{ id: 'claude-code', installed: false, path: null, version: null, reachable: null }];
    const detect = vi.fn(async () => none);
    s.native.detectEngines = detect;
    const user = open(s);
    const dialog = await turnOnDialog(user);
    expect(await within(dialog).findByText('Claude Code나 Codex를 설치한 뒤 다시 확인해 주세요')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '다음' })).toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: '다시 확인' }));
    await waitFor(() => expect(detect).toHaveBeenCalledTimes(2));
  });

  it('brings back the memory this PC had on before', async () => {
    const s = setup();
    const start = vi.spyOn(s.native, 'memoryStart');
    const user = open(s);
    await turnOnDialog(user);
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
  });

  it.each(['the engine step', 'the recovery step'])('discards the pending key when closed on %s', async (where) => {
    const s = setup();
    const turnOn = vi.spyOn(s.client.core, 'turnOnAi');
    const stopMemory = vi.spyOn(s.native, 'memoryStop');
    const user = open(s);
    const dialog = await turnOnDialog(user);
    if (where === 'the recovery step') {
      await waitFor(() => expect(within(dialog).getByRole('button', { name: '다음' })).toBeEnabled());
      await user.click(within(dialog).getByRole('button', { name: '다음' }));
      await within(dialog).findByTestId('recovery-key');
    }
    await user.click(within(dialog).getByRole('button', { name: '닫기' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(s.native.recoveryDiscard).toHaveBeenCalled();
    expect(stopMemory).toHaveBeenCalled();
    expect(turnOn).not.toHaveBeenCalled();
  });

  it('keeps the reason in the dialog when another PC already runs the AI', async () => {
    const s = setup();
    s.client.core.turnOnAi = vi.fn(async () => Promise.reject(new TarryError('core_device_exists', '다른 PC에서 이미 AI가 켜져 있어요')));
    const user = open(s);
    const dialog = await turnOnDialog(user);
    await user.click(await toFinish(user, dialog));
    expect(await within(dialog).findByText('다른 PC에서 이미 AI가 켜져 있어요')).toBeInTheDocument();
    expect(screen.queryByText('chat screen')).toBeNull();
  });

  it('says it failed, and can be tried again, on any other error', async () => {
    const s = setup();
    const turnOn = vi.fn(async () => Promise.reject(new Error('network down')));
    s.client.core.turnOnAi = turnOn;
    const user = open(s);
    const dialog = await turnOnDialog(user);
    const finish = await toFinish(user, dialog);
    await user.click(finish);
    expect(await within(dialog).findByText('AI를 켜지 못했어요')).toBeInTheDocument();
    await user.click(finish);
    expect(turnOn).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('chat screen')).toBeNull();
  });
});

describe('turning AI off', () => {
  const confirm = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(within(section('s-ai')).getByRole('button', { name: 'AI 끄기' }));
    const dialog = await screen.findByRole('dialog', { name: 'AI를 끌까요?' });
    await user.click(within(dialog).getByRole('button', { name: 'AI 끄기' }));
    return dialog;
  };

  it('asks first, calls once and keeps the keys', async () => {
    const s = setup('online');
    await s.native.setEngineKey('claude-code', 'sk-ant-x');
    const turnOff = vi.spyOn(s.client.core, 'turnOffAi');
    const user = open(s);
    await confirm(user);
    await waitFor(() => expect(section('s-engine')).toBeNull());
    expect(turnOff).toHaveBeenCalledTimes(1);
    expect(await s.native.engineKeyExists('claude-code')).toBe(true);
  });

  it('says so and leaves AI on when it fails', async () => {
    const s = setup('online');
    s.client.core.turnOffAi = vi.fn(async () => Promise.reject(new Error('offline')));
    const user = open(s);
    const dialog = await confirm(user);
    expect(await within(dialog).findByText('AI를 끄지 못했어요. 다시 시도해 주세요')).toBeInTheDocument();
    expect(section('s-engine')).toBeInTheDocument();
    expect(s.client.core.getSnapshot().aiEnabled).toBe(true);
  });

  it('only says where the AI runs when it is another PC', () => {
    open(setup('elsewhere'));
    const ai = within(section('s-ai'));
    expect(ai.getByText('AI는 사무실 Windows PC에서 돌고 있어요')).toBeInTheDocument();
    expect(ai.queryByRole('button', { name: /AI (켜기|끄기)/ })).toBeNull();
    expect(section('s-engine')).toBeNull();
    expect(section('s-core')).toBeNull();
  });

  it('no longer has the autostart switch in the Core section', () => {
    open(setup('online'));
    expect(within(section('s-core')).queryByRole('switch', { name: '자동 시작' })).toBeNull();
    expect(within(section('s-general')).getByRole('switch', { name: '자동 시작' })).toBeInTheDocument();
  });
});

describe('the sign-out hint', () => {
  const hint = '로그아웃하면 이 PC의 AI도 꺼져요.';

  it('shows under the account row on the PC that runs AI', () => {
    open(setup('online'));
    expect(within(section('s-account')).getByText(hint)).toBeInTheDocument();
  });

  it('does not take away the line above account deletion', () => {
    // the hint sits between the two rows, so the row-after-row border rule no longer reaches the second one
    expect(readFileSync('src/styles/app.css', 'utf8')).toMatch(/\.setting-row\.danger-zone \{[^}]*border-top: 1px solid/);
  });

  it.each(['none', 'elsewhere'] as const)('is absent when this PC does not run it (%s)', (core) => {
    open(setup(core));
    expect(screen.queryByText(hint)).toBeNull();
  });

  it.each([
    ['online', hint],
    ['elsewhere', '로그아웃'],
  ] as const)('is the tooltip of the sidebar button only on that PC (%s)', async (core, title) => {
    renderApp({ route: '/settings', mock: { core } });
    const rail = within(await screen.findByRole('complementary'));
    expect(rail.getByRole('button', { name: '로그아웃' })).toHaveAttribute('title', title);
  });
});

describe('devices', () => {
  it('has no Core badge, no pairing and no force release', () => {
    open(setup('elsewhere'));
    const devices = within(section('s-devices'));
    expect(devices.getByText('iPhone 16')).toBeInTheDocument();
    expect(devices.queryByText('Core')).toBeNull();
    expect(devices.queryByRole('button', { name: /기기 추가|강제 해제|Core/ })).toBeNull();
  });

  it('signs another device out after asking', async () => {
    const s = setup();
    const signOut = vi.spyOn(s.client.devices, 'signOutDevice');
    const user = open(s);
    const row = within(section('s-devices')).getByText('iPhone 16').closest('li')!;
    await user.click(within(row).getByRole('button', { name: '로그아웃시키기' }));
    expect(signOut).not.toHaveBeenCalled();
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '로그아웃시키기' }));
    await waitFor(() => expect(within(section('s-devices')).queryByText('iPhone 16')).toBeNull());
    expect(signOut).toHaveBeenCalledWith('00000000-0000-4000-8000-0000000000b1');
  });

  it('goes to sign-in after this device signs itself out', async () => {
    const { user, client } = renderApp({ route: '/settings' });
    const signOut = vi.spyOn(client.devices, 'signOutDevice');
    const mine = (await screen.findByText('이 기기')).closest('li')!;
    await user.click(within(mine).getByRole('button', { name: '로그아웃시키기' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '로그아웃시키기' }));
    await waitFor(() => expect(client.auth.getSnapshot().status).toBe('signedOut'));
    expect(signOut).toHaveBeenCalledWith(expect.any(String));
    await waitFor(() => expect(screen.queryByLabelText('연동된 기기')).toBeNull());
  });

  it('says the account is full and lets it try again', async () => {
    const s = setup();
    const full = { ...s.client.devices.getSnapshot(), registration: 'limit' as const };
    const retry = vi.fn(async () => undefined);
    s.client.devices = { ...s.client.devices, getSnapshot: () => full, retryRegistration: retry };
    const user = open(s);
    expect(screen.getByText('기기를 더 등록할 수 없어요')).toBeInTheDocument();
    await user.click(within(section('s-devices')).getByRole('button', { name: '다시 시도' }));
    expect(retry).toHaveBeenCalled();
  });
});
