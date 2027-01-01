import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createMockClient } from '../data/mock/client';
import { renderApp } from '../test/render';

describe('auth screen', () => {
  it('redirects signed-out users to /auth and signs in with a password', async () => {
    const { user } = renderApp({ route: '/todo', mock: { signedIn: false } });
    expect(await screen.findByRole('heading', { name: '다시 만나서 반가워요' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('이메일'), 'peter@example.com');
    await user.type(screen.getByLabelText('비밀번호'), 'password1');
    await user.click(screen.getByRole('button', { name: '로그인' }));
    // sign-in sends the user back to where they were heading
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

describe('profile picker', () => {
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
