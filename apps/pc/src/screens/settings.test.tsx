import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createBrowserNative } from '../native/bridge';
import { renderApp } from '../test/render';

describe('settings', () => {
  it('lists devices and revokes a non-Core device', async () => {
    const { user, client } = renderApp({ route: '/settings' });
    const section = await screen.findByLabelText('연동된 기기', { selector: 'section, div' });
    expect(within(section).getByText('iPhone 16')).toBeInTheDocument();
    expect(within(section).getByText('Core')).toBeInTheDocument();
    await user.click(within(section).getAllByRole('button', { name: '연동 해제' })[0]!);
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '해제' }));
    await waitFor(() => expect(client.devices.getSnapshot().devices.some((d) => d.name === 'iPhone 16')).toBe(false));
  });

  it('force release dialog: submit is disabled until a code is requested and filled in', async () => {
    const { user, client } = renderApp({ route: '/settings', mock: { password: 'password1', core: 'elsewhere' } });
    const win = client.devices.getSnapshot().devices.find((d) => d.name === '사무실 Windows PC')!;
    await screen.findByLabelText('연동된 기기', { selector: 'section, div' });
    const banner = await screen.findByText('Core PC를 쓸 수 없나요?');
    expect(banner).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '강제 해제' }));
    const dialog = await screen.findByRole('dialog');
    const submit = within(dialog).getByRole('button', { name: '강제 해제' });
    expect(submit).toBeDisabled();
    await user.type(within(dialog).getByLabelText('비밀번호'), 'password1');
    expect(submit).toBeDisabled(); // no code requested yet
    await user.click(within(dialog).getByRole('button', { name: '코드 받기' }));
    await user.type(within(dialog).getByLabelText('이메일 인증 코드'), '123456');
    expect(submit).toBeEnabled();
    await user.click(submit);
    await waitFor(() => expect(client.devices.getSnapshot().devices.some((d) => d.id === win.id)).toBe(false));
  });

  it('force release with a wrong code shows an error and keeps the Core', async () => {
    const { user, client } = renderApp({ route: '/settings', mock: { password: 'password1', core: 'elsewhere' } });
    const win = client.devices.getSnapshot().devices.find((d) => d.name === '사무실 Windows PC')!;
    await user.click(await screen.findByRole('button', { name: '강제 해제' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('비밀번호'), 'password1');
    await user.click(within(dialog).getByRole('button', { name: '코드 받기' }));
    await user.type(within(dialog).getByLabelText('이메일 인증 코드'), '000000');
    await user.click(within(dialog).getByRole('button', { name: '강제 해제' }));
    expect(await within(dialog).findByText(/맞지 않아요/)).toBeInTheDocument();
    expect(client.devices.getSnapshot().devices.some((d) => d.id === win.id)).toBe(true);
  });

  it('delete account asks for a confirmation phrase', async () => {
    const { user, client } = renderApp({ route: '/settings' });
    await user.click((await screen.findAllByRole('button', { name: '계정 삭제' }))[0]!);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: '영구 삭제' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('확인 문구');
    expect(client.auth.getSnapshot().status).toBe('signedIn');
    await user.type(within(dialog).getByLabelText('삭제 확인'), '삭제');
    await user.click(within(dialog).getByRole('button', { name: '영구 삭제' }));
    await waitFor(() => expect(client.auth.getSnapshot().status).toBe('signedOut'));
  });

  it('profile: rename the agent', async () => {
    const { user, client } = renderApp({ route: '/settings' });
    const input = await screen.findByLabelText('비서 이름');
    await user.clear(input);
    await user.type(input, '뭉치');
    await user.click(within(input.closest('.field') as HTMLElement).getByRole('button', { name: '저장' }));
    expect(client.profile.getSnapshot()?.agent.name).toBe('뭉치');
  });

  it('reminder defaults can be changed (NOTI-3)', async () => {
    const { user, client } = renderApp({ route: '/settings' });
    const section = await screen.findByLabelText('알림 기본값', { selector: 'section, div' });
    await user.selectOptions(within(section).getByLabelText('알림 시간 선택'), '30');
    await user.click(within(section).getAllByRole('button', { name: '추가' })[0]!);
    expect(client.reminders.getSnapshot().defaults.offsets_min).toEqual([120, 30]);
  });

  it('workspace folder allowlist add and remove', async () => {
    const { user, client } = renderApp({ route: '/settings' });
    const section = await screen.findByLabelText('작업 폴더 허용 목록', { selector: 'section, div' });
    await user.type(within(section).getByLabelText('폴더 경로'), '/Users/peter/notes{Enter}');
    expect(client.settings.getSnapshot().workspaceFolders).toContain('/Users/peter/notes');
    await user.click(within(section).getByRole('button', { name: '/Users/peter/notes 제거' }));
    expect(client.settings.getSnapshot().workspaceFolders).not.toContain('/Users/peter/notes');
  });

  it('API keys go to the native keychain and the UI only learns that a key exists', async () => {
    const native = createBrowserNative();
    const { user } = renderApp({ route: '/settings', native });
    const section = await screen.findByLabelText('엔진 API 키', { selector: 'section, div' });
    const input = within(section).getByLabelText('claude-code API 키');
    await user.type(input, 'sk-ant-secret');
    await user.click(within(input.closest('.key-field') as HTMLElement).getByRole('button', { name: '저장' }));
    await waitFor(async () => expect(await native.engineKeyExists('claude-code')).toBe(true));
    expect(await within(section).findByText('키체인에 저장됨')).toBeInTheDocument();
    expect(input).toHaveValue('');
    expect(document.body.textContent).not.toContain('sk-ant-secret');
  });

  it('shows the subscription status', async () => {
    renderApp({ route: '/settings' });
    const section = await screen.findByLabelText('구독', { selector: 'section, div' });
    expect(within(section).getByText('무료 체험 중')).toBeInTheDocument();
  });

  it('Core PC section controls the runtime and ai-memory', async () => {
    const native = createBrowserNative();
    const { user } = renderApp({ route: '/settings', native });
    const section = await screen.findByLabelText('Core PC', { selector: 'section, div' });
    await user.click(await within(section).findByRole('button', { name: '시작' }));
    expect(await within(section).findByText('실행 중')).toBeInTheDocument();
    await user.click(within(section).getByRole('button', { name: '멈추기' }));
    expect(await within(section).findByText('멈춤')).toBeInTheDocument();
    await user.click(within(section).getByRole('switch', { name: '기억 켜기' }));
    expect(await within(section).findByText('사용할 수 없음')).toBeInTheDocument();
  });
});
