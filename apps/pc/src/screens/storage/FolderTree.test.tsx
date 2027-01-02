import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createMockClient } from '../../data/mock/client';
import { renderWithProviders, type RenderAppOptions } from '../../test/render';
import { StorageScreen } from './StorageScreen';

const tree = () => within(screen.getByRole('navigation', { name: '폴더 목록' }));
const node = (name: string) => tree().getByRole('button', { name });
/** The tree's rows in order, as "depth:name". */
const rows = () => tree().getAllByRole('listitem').map((li) => `${(parseInt(li.style.paddingLeft || '0', 10) || 0) / 16}:${li.textContent}`);
const fileNames = () => screen.queryAllByRole('button', { name: /열기$/ }).filter((b) => !/폴더 열기$/.test(b.getAttribute('aria-label')!)).map((b) => b.getAttribute('aria-label')!.replace(/ 열기$/, ''));

async function openStorage(opts: Omit<RenderAppOptions, 'route'> = {}) {
  localStorage.clear();
  const r = renderWithProviders(<StorageScreen />, opts);
  await screen.findByRole('navigation', { name: '폴더 목록' });
  return r;
}
/** The folder is made in the background; the row is there (and current) before that. */
const personalOpen = () => waitFor(() => expect(screen.getByRole('button', { name: '파일 목록 보기' })).toBeEnabled());

describe('저장소 folder tree', () => {
  it('lists 전체, 개인 메모, then folders indented by depth', async () => {
    await openStorage();
    await personalOpen();
    expect(rows()).toEqual(['0:전체', '0:개인 메모', '0:문서', '0:사진', '0:여행', '1:도쿄 2026', '2:영수증']);
  });

  it('opens on the chat, with the 개인 메모 folder made', async () => {
    const { client } = await openStorage();
    await personalOpen();
    expect(node('개인 메모')).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('region', { name: '나와의 채팅' })).toBeInTheDocument();
    expect(client.storage.getSnapshot().folders.filter((f) => f.name === '개인 메모')).toHaveLength(1);
  });

  it('offers 개인 메모 right after 전체 when the folder cannot be made, and says nothing', async () => {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'none' });
    client.storage.ensurePersonalFolder = async () => null;
    await openStorage({ client });
    expect(rows().slice(0, 3)).toEqual(['0:전체', '0:개인 메모', '0:문서']);
    expect(node('개인 메모')).toHaveAttribute('aria-current', 'true');
    await act(async () => {});
    // toasts are role="status" in the toast area
    expect(within(document.querySelector('.toasts') as HTMLElement).queryByRole('status')).not.toBeInTheDocument();
  });

  it('does not override a folder chosen while the personal folder is being found', async () => {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'none' });
    const real = client.storage.ensurePersonalFolder;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    client.storage.ensurePersonalFolder = async () => {
      await gate;
      return real();
    };
    const { user } = await openStorage({ client });
    expect(node('개인 메모')).toHaveAttribute('aria-current', 'true');
    await user.click(node('문서'));
    release();
    await waitFor(() => expect(client.storage.getSnapshot().personalFolderId).not.toBeNull());
    expect(node('문서')).toHaveAttribute('aria-current', 'true');
  });

  it('collapsing 여행 hides 도쿄 2026 and 영수증; expanding brings them back', async () => {
    const { user } = await openStorage();
    const close = tree().getByRole('button', { name: '여행 접기' });
    expect(close).toHaveAttribute('aria-expanded', 'true');
    expect(tree().queryByRole('button', { name: '문서 접기' })).not.toBeInTheDocument();
    await user.click(close);
    expect(tree().queryByRole('button', { name: '도쿄 2026' })).not.toBeInTheDocument();
    expect(tree().queryByRole('button', { name: '영수증' })).not.toBeInTheDocument();
    const open = tree().getByRole('button', { name: '여행 펼치기' });
    expect(open).toHaveAttribute('aria-expanded', 'false');
    await user.click(open);
    expect(node('도쿄 2026')).toBeInTheDocument();
    expect(node('영수증')).toBeInTheDocument();
  });

  it('opens the branches above a folder entered from the files', async () => {
    const { user } = await openStorage();
    await personalOpen();
    await user.click(tree().getByRole('button', { name: '여행 접기' }));
    await user.click(node('전체'));
    await user.click(screen.getByRole('button', { name: '여행 폴더 열기' }));
    expect(tree().queryByRole('button', { name: '도쿄 2026' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '도쿄 2026 폴더 열기' }));
    expect(node('도쿄 2026')).toHaveAttribute('aria-current', 'true');
  });

  it('choosing a folder shows its files on the right', async () => {
    const { user } = await openStorage();
    await personalOpen();
    await user.click(node('도쿄 2026'));
    expect(fileNames()).toEqual(['항공권.pdf', '숙소 사진.png']);
    expect(node('도쿄 2026')).toHaveAttribute('aria-current', 'true');
    expect(node('개인 메모')).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('navigation', { name: '폴더 경로' }).textContent).toBe('저장소여행도쿄 2026');
  });

  it('goes back to 전체 when the chosen folder is deleted elsewhere', async () => {
    const { user, client } = await openStorage();
    await personalOpen();
    await user.click(node('문서'));
    await client.storage.deleteFolder(client.storage.getSnapshot().folders.find((f) => f.name === '문서')!.id);
    await waitFor(() => expect(node('전체')).toHaveAttribute('aria-current', 'true'));
  });
});
