import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp } from '../../test/render';

describe('a second PC of an account that already has a Core', () => {
  it('is sent to the link screen instead of into the app', async () => {
    renderApp({ route: '/chat', mock: { core: 'unlinked' } });
    expect(await screen.findByRole('heading', { name: '이 PC를 연결해요' })).toBeInTheDocument();
    // the Core PC is named, so the user knows where to get the code
    expect(screen.getAllByText(/사무실 Windows PC/).length).toBeGreaterThan(0);
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  it('a wrong code says so and stays; the right code links this PC and opens the chat', async () => {
    const { user, client } = renderApp({ route: '/chat', mock: { core: 'unlinked' } });
    const submit = await screen.findByRole('button', { name: '연결하기' });
    expect(submit).toBeDisabled();
    const code = screen.getByLabelText('연동 코드');
    await user.type(code, '999999');
    await user.click(submit);
    expect(await screen.findByText('연동 코드가 올바르지 않아요')).toBeInTheDocument();
    expect(client.core.getSnapshot().thisDeviceLinked).toBe(false);

    await user.clear(code);
    await user.type(code, '123 456');
    await user.click(screen.getByRole('button', { name: '연결하기' }));
    await waitFor(() => expect(client.core.getSnapshot().thisDeviceLinked).toBe(true));
    // linked as an extra device: the Core stays where it was
    const me = client.devices.getSnapshot().devices.find((d) => d.id === client.devices.getSnapshot().thisDeviceId)!;
    expect(me).toMatchObject({ type: 'pc', is_core: false });
    expect(client.core.getSnapshot().isThisDeviceCore).toBe(false);
    await waitFor(() => expect(screen.queryByRole('heading', { name: '이 PC를 연결해요' })).not.toBeInTheDocument());
    expect(await screen.findByRole('navigation')).toBeInTheDocument();
  });

  it('a linked PC never sees the link screen', async () => {
    renderApp({ route: '/link', mock: { core: 'elsewhere' } });
    expect(await screen.findByRole('navigation')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '이 PC를 연결해요' })).not.toBeInTheDocument();
  });

  it('a lost Core can be released from the link screen, which leads to registering this PC as the Core', async () => {
    const { user } = renderApp({ route: '/chat', mock: { core: 'unlinked', password: 'password1' } });
    await user.click(await screen.findByRole('button', { name: '강제 해제' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('비밀번호'), 'password1');
    await user.click(within(dialog).getByRole('button', { name: '코드 받기' }));
    await user.type(within(dialog).getByLabelText('이메일 인증 코드'), '123456');
    await user.click(within(dialog).getByRole('button', { name: '강제 해제' }));
    // no Core any more: the normal onboarding takes over
    await waitFor(() => expect(screen.queryByRole('heading', { name: '이 PC를 연결해요' })).not.toBeInTheDocument());
    expect(await screen.findByRole('list', { name: /진행|단계/ })).toBeInTheDocument();
  });
});

describe('adding a device from the Core PC', () => {
  it('settings on the Core PC shows a pairing code for a phone or another PC', async () => {
    const { user } = renderApp({ route: '/settings' });
    const section = await screen.findByLabelText('연동된 기기', { selector: 'section, div' });
    await user.click(within(section).getByRole('button', { name: '기기 추가' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByTestId('pairing-code').textContent).toMatch(/^\d{3} \d{3}$/));
  });

  it('a PC that is not the Core cannot make codes, so it has no such button', async () => {
    renderApp({ route: '/settings', mock: { core: 'elsewhere' } });
    const section = await screen.findByLabelText('연동된 기기', { selector: 'section, div' });
    expect(within(section).queryByRole('button', { name: '기기 추가' })).not.toBeInTheDocument();
  });
});
