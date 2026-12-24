import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { setOnboardingInProgress } from '../app/onboardingFlag';
import { createMockClient } from '../data/mock/client';
import { createStore } from '../data/store';
import { createBrowserNative } from '../native/bridge';
import { renderApp } from '../test/render';

describe('auth screen', () => {
  it('redirects signed-out users to /auth and signs in with a password', async () => {
    const { user } = renderApp({ route: '/todo', mock: { signedIn: false } });
    expect(await screen.findByRole('heading', { name: '다시 만나서 반가워요' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('이메일'), 'peter@example.com');
    await user.type(screen.getByLabelText('비밀번호'), 'password1');
    await user.click(screen.getByRole('button', { name: '로그인' }));
    // Core exists in this fixture, so we land in the app.
    expect(await screen.findByRole('heading', { name: 'Todo' })).toBeInTheDocument();
  });

  it('shows an error for a wrong password', async () => {
    const { user } = renderApp({ route: '/auth', mock: { signedIn: false, password: 'rightpass1' } });
    await user.type(await screen.findByLabelText('이메일'), 'peter@example.com');
    await user.type(screen.getByLabelText('비밀번호'), 'wrongpass1');
    await user.click(screen.getByRole('button', { name: '로그인' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('이메일 또는 비밀번호가 맞지 않아요');
  });

  it('signs in with an email OTP code', async () => {
    const { user } = renderApp({ route: '/auth', mock: { signedIn: false } });
    await user.click(await screen.findByRole('button', { name: '이메일 코드로 로그인' }));
    await user.type(screen.getByLabelText('이메일'), 'peter@example.com');
    await user.click(screen.getByRole('button', { name: '인증 코드 받기' }));
    expect(await screen.findByText(/6자리 코드를 보냈어요/)).toBeInTheDocument();
    await user.type(screen.getByLabelText('인증 코드'), '123456');
    await user.click(screen.getByRole('button', { name: '코드 확인' }));
    expect(await screen.findByRole('region', { name: '채팅 · 태리' })).toBeInTheDocument();
  });

  it('sign-up validates password length', async () => {
    const { user } = renderApp({ route: '/auth', mock: { signedIn: false } });
    await user.click(await screen.findByRole('radio', { name: '회원가입' }));
    await user.type(screen.getByLabelText('이메일'), 'new@example.com');
    await user.type(screen.getByLabelText('비밀번호'), 'short');
    await user.click(screen.getByRole('button', { name: '가입하기' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('8자 이상');
  });
});

// useAuth() spreads the port at render time, so the spy must be in place before the screen renders
function renderSignedOut() {
  const client = createMockClient({ streamDelayMs: 0, signedIn: false, core: 'online' });
  const spy = vi.spyOn(client.auth, 'signInWithProvider');
  return { ...renderApp({ route: '/auth', client }), client, spy };
}

describe('auth screen: Google / Apple', () => {
  it('renders both buttons and signs in through the chosen provider', async () => {
    const { user, client, spy } = renderSignedOut();
    const apple = await screen.findByRole('button', { name: 'Apple로 계속하기' });
    expect(screen.getByRole('button', { name: 'Google로 계속하기' })).toBeInTheDocument();
    expect(screen.getByRole('separator')).toHaveTextContent('또는');
    await user.click(apple);
    expect(spy).toHaveBeenCalledWith('apple');
    await waitFor(() => expect(client.auth.getSnapshot().status).toBe('signedIn'));
  });

  it('calls the port with google', async () => {
    const { user, spy } = renderSignedOut();
    spy.mockResolvedValue({ cancelled: true });
    await user.click(await screen.findByRole('button', { name: 'Google로 계속하기' }));
    expect(spy).toHaveBeenCalledWith('google');
  });

  it('shows nothing when the person cancelled', async () => {
    const { user, spy } = renderSignedOut();
    spy.mockResolvedValue({ cancelled: true });
    await user.click(await screen.findByRole('button', { name: 'Google로 계속하기' }));
    await waitFor(() => expect(spy).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Google로 계속하기' })).not.toHaveAttribute('aria-busy'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows the error when sign-in fails', async () => {
    const { user, spy } = renderSignedOut();
    spy.mockRejectedValue(new Error('이 로그인 방법은 아직 준비 중이에요'));
    await user.click(await screen.findByRole('button', { name: 'Google로 계속하기' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('아직 준비 중이에요');
  });

  it('keeps the other buttons usable while waiting, and the newest click wins', async () => {
    const { user, spy } = renderSignedOut();
    let first!: (v: { cancelled: boolean }) => void;
    spy
      .mockImplementationOnce(() => new Promise((r) => { first = r; }))
      .mockImplementationOnce(() => new Promise(() => undefined));
    await user.click(await screen.findByRole('button', { name: 'Google로 계속하기' }));
    const waiting = await screen.findByRole('button', { name: '브라우저에서 계속해 주세요…' });
    expect(waiting).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Apple로 계속하기' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Apple로 계속하기' }));
    expect(spy).toHaveBeenLastCalledWith('apple');
    first({ cancelled: true }); // the older wait ends quietly and must not clear the newer waiting state
    await waitFor(() => expect(screen.getByRole('button', { name: '브라우저에서 계속해 주세요…' })).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Google로 계속하기' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('hides the provider buttons on the code-entry step', async () => {
    const { user } = renderApp({ route: '/auth', mock: { signedIn: false } });
    await user.click(await screen.findByRole('button', { name: '이메일 코드로 로그인' }));
    expect(screen.getByRole('button', { name: 'Google로 계속하기' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('이메일'), 'peter@example.com');
    await user.click(screen.getByRole('button', { name: '인증 코드 받기' }));
    await screen.findByLabelText('인증 코드');
    expect(screen.queryByRole('button', { name: 'Google로 계속하기' })).not.toBeInTheDocument();
  });
});

describe('Core onboarding wizard (PRD 8.1)', () => {
  it('forces Core registration before the app is usable', async () => {
    renderApp({ route: '/todo', mock: { core: 'none' } });
    expect(await screen.findByRole('heading', { name: '환영해요! 먼저 이 PC를 설정할게요' })).toBeInTheDocument();
  });

  it('moves on instead of registering again when this PC already is the Core', async () => {
    // the wizard reopened at its first step although this PC is registered: the server would refuse a second time
    const { user, client } = renderApp({ route: '/onboarding', mock: { core: 'online' }, native: createBrowserNative() });
    const again = vi.spyOn(client.core, 'registerThisDevice').mockRejectedValue(new Error('core_device_exists'));
    await user.click(await screen.findByRole('button', { name: '시작하기' }));
    await user.click(await screen.findByRole('button', { name: '이 PC를 Core로 등록' }));
    expect(await screen.findByRole('heading', { name: '쓸 AI 도구를 골라요' })).toBeInTheDocument();
    expect(again).not.toHaveBeenCalled();
  });

  it('waits for the Core status before it picks the step to resume at', async () => {
    // a reload in the middle of the wizard: the device list is still loading when the screen opens
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online', googleConnected: true });
    const real = client.core.getSnapshot();
    const status = createStore<typeof real>({ ...real, registered: false, isThisDeviceCore: false, loading: true });
    Object.assign(client.core, { getSnapshot: status.getSnapshot, subscribe: status.subscribe });
    renderApp({ route: '/onboarding', client, native: createBrowserNative() });
    setOnboardingInProgress(true);
    expect(screen.queryByRole('button', { name: '시작하기' })).not.toBeInTheDocument();
    act(() => status.set(real));
    expect(await screen.findByRole('heading', { name: '쓸 AI 도구를 골라요' })).toBeInTheDocument();
    setOnboardingInProgress(false);
  });

  it('walks through all six steps, including recovery-key confirmation with two re-typed words', async () => {
    const native = createBrowserNative();
    const { user, client } = renderApp({ route: '/', mock: { core: 'none' }, native });

    // 1 welcome
    await user.click(await screen.findByRole('button', { name: '시작하기' }));
    // 2 register
    await user.click(await screen.findByRole('button', { name: '이 PC를 Core로 등록' }));
    await waitFor(() => expect(client.core.getSnapshot().registered).toBe(true));
    // 3 engines: Claude Code + Codex are detected by the stand-in
    expect(await screen.findByRole('heading', { name: '쓸 AI 도구를 골라요' })).toBeInTheDocument();
    await screen.findByText('Claude Code');
    await user.click(await screen.findByRole('button', { name: '다음' }));
    expect(client.core.getSnapshot().engine).toBe('claude-code');
    expect(client.core.getSnapshot().availableEngines).toEqual(['claude-code', 'codex']);

    // 4 recovery key
    expect(await screen.findByRole('heading', { name: '복구 키를 보관해 주세요' })).toBeInTheDocument();
    const grid = await screen.findByTestId('recovery-key');
    await waitFor(() => expect(grid.querySelectorAll('.recovery-word')).toHaveLength(13));
    const words = [...grid.querySelectorAll('.recovery-word .mono')].map((n) => n.textContent ?? '');
    const next = screen.getByRole('button', { name: '다음: 확인하기' });
    expect(next).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: /안전한 곳에 적어 두었어요/ }));
    await user.click(next);

    // wrong words are rejected
    expect(await screen.findByRole('heading', { name: '복구 키를 잘 적어 두셨는지 확인해요' })).toBeInTheDocument();
    const inputs = [screen.getByLabelText(/번째 묶음/, { selector: '#confirm-0' }), screen.getByLabelText(/번째 묶음/, { selector: '#confirm-1' })];
    await user.type(inputs[0]!, 'ZZZZ');
    await user.type(inputs[1]!, 'ZZZZ');
    await user.click(screen.getByRole('button', { name: '확인했어요' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('맞지 않아요');

    // the right words (by the indices the challenge asks for) pass
    const idx = [0, 1].map((i) => Number(/(\d+)번째/.exec(screen.getByText(/번째 묶음/, { selector: `label[for="confirm-${i}"]` }).textContent ?? '')![1]) - 1);
    await user.clear(inputs[0]!);
    await user.clear(inputs[1]!);
    await user.type(inputs[0]!, words[idx[0]!]!);
    await user.type(inputs[1]!, words[idx[1]!]!);
    await user.click(screen.getByRole('button', { name: '확인했어요' }));

    // 5 profile: pick Corgi, rename
    expect(await screen.findByRole('heading', { name: '비서의 얼굴과 이름을 정해요' })).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: '코기' }));
    expect(client.profile.getSnapshot()?.agent.preset_id).toBe('dog-07');
    const name = screen.getByLabelText('비서 이름');
    await user.clear(name);
    await user.type(name, '몽이');
    await user.click(screen.getByRole('button', { name: '다음' }));
    expect(client.profile.getSnapshot()?.agent.name).toBe('몽이');

    // 6 pairing: QR + 6-digit code + countdown
    expect(await screen.findByRole('heading', { name: '모바일 앱을 연결해요' })).toBeInTheDocument();
    const code = await screen.findByTestId('pairing-code');
    await waitFor(() => expect(code.textContent).toMatch(/^\d{3} \d{3}$/));
    expect(screen.getByTestId('pairing-countdown')).toHaveTextContent(/[45]:\d{2} 뒤 만료/);
    expect(document.querySelector('svg[role="img"], svg title')).not.toBeNull();

    await user.click(screen.getByRole('button', { name: '설정 마치기' }));
    // lands in the chat with the new agent name
    expect(await screen.findByRole('region', { name: '채팅 · 몽이' })).toBeInTheDocument();
    expect((await native.runtimeStatus()).state).toBe('ready');
  });

  it('the profile picker offers 11 dog presets and no upload', async () => {
    const { user } = renderApp({ route: '/settings' });
    const group = await screen.findByRole('radiogroup', { name: '프로필 이미지' });
    expect(within(group).getAllByRole('radio')).toHaveLength(11);
    expect(within(group).queryByRole('button')).toBeNull();
    expect(document.querySelector('input[type="file"][data-testid="profile-file"]')).toBeNull();
    await user.click(within(group).getByRole('radio', { name: '허스키' }));
    expect(within(group).getByRole('radio', { name: '허스키' })).toHaveAttribute('aria-checked', 'true');
  });
});
