import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createBrowserNative } from '../native/bridge';
import { renderApp } from '../test/render';

const update = { version: '0.2.0', notes: '· 기록에 사진을 넣을 수 있어요' };

describe('app updates', () => {
  it('Settings shows the version and says when it is the latest', async () => {
    const { user } = renderApp({ route: '/settings', native: createBrowserNative({ version: '0.1.0' }) });
    const section = await screen.findByLabelText('앱 버전', { selector: 'section, div' });
    expect(await within(section).findByText('Tarry 0.1.0')).toBeInTheDocument();
    expect(await within(section).findByText('최신 버전이에요')).toBeInTheDocument();
    await user.click(within(section).getByRole('button', { name: '업데이트 확인' }));
    expect(await screen.findAllByText('최신 버전이에요')).not.toHaveLength(0);
    expect(screen.queryByRole('button', { name: '업데이트' })).toBeNull();
  });

  it('a newer version shows in Settings and in the sidebar, and one click installs and restarts', async () => {
    const onRestart = vi.fn();
    const { user } = renderApp({ route: '/settings', native: createBrowserNative({ version: '0.1.0', update, onRestart }) });
    const section = await screen.findByLabelText('앱 버전', { selector: 'section, div' });
    expect(await within(section).findByText('새 버전 0.2.0')).toBeInTheDocument();
    expect(within(section).getByText('· 기록에 사진을 넣을 수 있어요')).toBeInTheDocument();
    expect(within(section).getByText(/진행 중인 작업은 멈춰요/)).toBeInTheDocument();

    const card = screen.getByRole('region', { name: '새 버전 0.2.0' });
    await user.click(within(card).getByRole('button', { name: '업데이트' }));
    await waitFor(() => expect(onRestart).toHaveBeenCalledTimes(1));
    expect(within(card).getByRole('status')).toHaveTextContent('설치하고 다시 시작해요');
  });

  it('"later" puts the sidebar card away for that version, Settings keeps offering it', async () => {
    const { user } = renderApp({ route: '/settings', native: createBrowserNative({ update }) });
    const card = await screen.findByRole('region', { name: '새 버전 0.2.0' });
    await user.click(within(card).getByRole('button', { name: '나중에' }));
    expect(screen.queryByRole('region', { name: '새 버전 0.2.0' })).toBeNull();
    const section = screen.getByLabelText('앱 버전', { selector: 'section, div' });
    expect(within(section).getByRole('button', { name: '업데이트' })).toBeInTheDocument();
  });

  it('says so when the release server cannot be asked', async () => {
    const native = createBrowserNative();
    native.checkUpdate = async () => Promise.reject(new Error('offline'));
    const { user } = renderApp({ route: '/settings', native });
    const section = await screen.findByLabelText('앱 버전', { selector: 'section, div' });
    await user.click(within(section).getByRole('button', { name: '업데이트 확인' }));
    expect(await screen.findByText('새 버전을 확인하지 못했어요')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /새 버전/ })).toBeNull();
  });
});

describe('supporting the developer', () => {
  it('Settings opens the Buy Me a Coffee page in the browser', async () => {
    const onOpenExternal = vi.fn();
    const { user } = renderApp({ route: '/settings', native: createBrowserNative({ onOpenExternal }) });
    const section = await screen.findByLabelText('개발자 응원하기', { selector: 'section, div' });
    await user.click(within(section).getByRole('button', { name: '커피 한 잔 사 주기' }));
    expect(onOpenExternal).toHaveBeenCalledWith('https://buymeacoffee.com/petercha');
  });
});
