import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockClient } from '../../data/mock/client';
import { i18n } from '../../i18n';
import { renderWithProviders, type RenderAppOptions } from '../../test/render';
import { StorageBoard } from './StorageBoard';

beforeEach(() => localStorage.clear());

const newClient = (demo = true) => createMockClient({ streamDelayMs: 0, signedIn: true, core: 'none', demo });
const render = (opts: Omit<RenderAppOptions, 'route'> = {}) => renderWithProviders(<StorageBoard />, opts);

const chat = () => screen.queryByRole('region', { name: '나와의 채팅' });
const path = () => screen.queryByRole('navigation', { name: '폴더 경로' });
const tree = () => within(screen.getByRole('navigation', { name: '폴더 목록' }));
const node = (name: string) => tree().getByRole('button', { name });
const showFiles = () => screen.getByRole('button', { name: '파일 목록 보기' });
const showChat = () => screen.queryByRole('button', { name: '나와의 채팅 보기' });
const fileNames = () => screen.queryAllByRole('button', { name: /열기$/ }).filter((b) => !/폴더 열기$/.test(b.getAttribute('aria-label')!)).map((b) => b.getAttribute('aria-label')!.replace(/ 열기$/, ''));
/** The personal folder is made in the background: wait for the button that needs it. */
const ready = () => waitFor(() => expect(showFiles()).toBeEnabled());

/** A client whose personal folder does not exist until `release` is called. */
function gated() {
  const client = newClient();
  const real = client.storage.ensurePersonalFolder;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  client.storage.ensurePersonalFolder = async () => {
    await gate;
    return real();
  };
  return { client, release: () => act(async () => void release()) };
}

async function personalFile(client: ReturnType<typeof newClient>, name: string) {
  const folder = (await client.storage.ensurePersonalFolder())!;
  await client.storage.upload(new File(['x'], name), folder.id);
  return folder;
}

describe('StorageBoard', () => {
  it('opens on the chat, with the tree after it and 개인 메모 current', async () => {
    render();
    expect(chat()).toBeInTheDocument();
    expect(path()).not.toBeInTheDocument();
    expect(node('개인 메모')).toHaveAttribute('aria-current', 'true');
    const nav = screen.getByRole('navigation', { name: '폴더 목록' });
    expect(chat()!.compareDocumentPosition(nav) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await ready();
  });

  it('shows the chat and a 개인 메모 row before the folder exists, and after it could not be made', async () => {
    const client = newClient();
    client.storage.ensurePersonalFolder = async () => null;
    const { user } = render({ client });
    expect(chat()).toBeInTheDocument();
    const rows = tree().getAllByRole('listitem').map((li) => li.textContent);
    expect(rows.slice(0, 2)).toEqual(['전체', '개인 메모']);
    expect(node('개인 메모')).toHaveAttribute('aria-current', 'true');
    expect(node('전체')).not.toHaveAttribute('aria-current');
    expect(showFiles()).toBeDisabled();
    await user.click(node('문서'));
    expect(node('개인 메모')).not.toHaveAttribute('aria-current');
    await user.click(node('개인 메모'));
    expect(chat()).toBeInTheDocument();
  });

  it('keeps the focus on the 개인 메모 row when the folder appears', async () => {
    const { client, release } = gated();
    const { user } = render({ client });
    await user.click(node('개인 메모'));
    await release();
    await ready();
    expect(node('개인 메모')).toHaveFocus();
    expect(tree().getAllByRole('button', { name: '개인 메모' })).toHaveLength(1);
  });

  it('a late personal folder does not override the folder the user chose', async () => {
    const { client, release } = gated();
    const { user } = render({ client });
    await user.click(node('문서'));
    await release();
    await waitFor(() => expect(client.storage.getSnapshot().personalFolderId).not.toBeNull());
    expect(node('문서')).toHaveAttribute('aria-current', 'true');
    expect(chat()).not.toBeInTheDocument();
  });

  it("choosing another folder replaces the chat with that folder's files, and keeps the focus in the tree", async () => {
    const { user } = render();
    await ready();
    await user.click(node('도쿄 2026'));
    expect(chat()).not.toBeInTheDocument();
    expect(fileNames()).toEqual(['항공권.pdf', '숙소 사진.png']);
    expect(node('도쿄 2026')).toHaveFocus();
    expect(node('도쿄 2026')).toHaveAttribute('aria-current', 'true');
    expect(showChat()).not.toBeInTheDocument();
  });

  it('전체 shows the top level, and 개인 메모 shows the chat again', async () => {
    const { user } = render();
    await ready();
    await user.click(node('전체'));
    expect(chat()).not.toBeInTheDocument();
    expect(fileNames()).toContain('가계부.xlsx');
    await user.click(node('개인 메모'));
    expect(chat()).toBeInTheDocument();
    expect(path()).not.toBeInTheDocument();
    expect(node('개인 메모')).toHaveFocus();
  });

  it("the files button shows the folder's files, the back button the chat, focus on the counterpart", async () => {
    const client = newClient();
    await personalFile(client, '남은 파일.txt');
    const { user } = render({ client });
    await ready();
    await user.click(showFiles());
    expect(chat()).not.toBeInTheDocument();
    expect(fileNames()).toEqual(['남은 파일.txt']);
    expect(path()).toHaveTextContent('저장소개인 메모');
    expect(node('개인 메모')).toHaveAttribute('aria-current', 'true');
    expect(showChat()).toHaveFocus();
    await user.click(showChat()!);
    expect(chat()).toBeInTheDocument();
    expect(showFiles()).toHaveFocus();
    // choosing it in the tree always lands on the chat
    await user.click(showFiles());
    await user.click(node('개인 메모'));
    expect(chat()).toBeInTheDocument();
  });

  it('entering 개인 메모 from a tile in 전체 lands on the chat, with the focus in it', async () => {
    const { user } = render();
    await ready();
    await user.click(node('전체'));
    await user.click(screen.getByRole('button', { name: '개인 메모 폴더 열기' }));
    expect(chat()).toBeInTheDocument();
    expect(node('개인 메모')).toHaveAttribute('aria-current', 'true');
    expect(showFiles()).toHaveFocus();
  });

  it('a subfolder of 개인 메모 shows files, and its breadcrumb back up lands on the chat', async () => {
    const client = newClient();
    const personal = (await client.storage.ensurePersonalFolder())!;
    await client.storage.createFolder('하위', personal.id);
    const { user } = render({ client });
    await ready();
    await user.click(node('하위'));
    expect(chat()).not.toBeInTheDocument();
    expect(showChat()).not.toBeInTheDocument();
    await user.click(within(path()!).getByRole('button', { name: '개인 메모' }));
    expect(chat()).toBeInTheDocument();
    expect(showFiles()).toHaveFocus();
  });

  it('keeps an upload in progress, with its cancel button, across a visit to the chat', async () => {
    const client = newClient();
    client.storage.upload = () => new Promise(() => {});
    const { user } = render({ client });
    await ready();
    await user.click(node('문서'));
    await user.upload(screen.getByTestId('storage-input'), new File(['1'], 'big.bin'));
    await user.click(node('개인 메모'));
    expect(screen.queryByRole('progressbar', { name: 'big.bin 업로드 진행률' })).not.toBeInTheDocument();
    await user.click(node('문서'));
    expect(screen.getByRole('button', { name: 'big.bin 업로드 취소' })).toBeInTheDocument();
  });

  it('leaving for the chat ends the selection mode', async () => {
    const { user } = render();
    await ready();
    await user.click(node('전체'));
    await user.click(screen.getByRole('button', { name: '선택' }));
    await user.click(node('개인 메모'));
    await user.click(node('전체'));
    expect(screen.queryByRole('toolbar', { name: '선택' })).not.toBeInTheDocument();
  });

  it('keeps the draft while the files are shown', async () => {
    const { user } = render();
    await ready();
    await user.type(await screen.findByPlaceholderText('나에게 메모 남기기'), '쓰다 만 메모');
    await user.click(node('전체'));
    await user.click(node('개인 메모'));
    expect(await screen.findByPlaceholderText('나에게 메모 남기기')).toHaveValue('쓰다 만 메모');
  });

  it('a send in progress survives a visit to another folder, and nothing is sent twice', async () => {
    const client = newClient();
    const real = client.chat.uploadAttachment;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const upload = vi.fn(async (...args: Parameters<typeof real>) => {
      await gate;
      return real(...args);
    });
    client.chat.uploadAttachment = upload;
    const send = vi.spyOn(client.chat, 'send');
    const { user } = render({ client });
    await ready();
    const box = await screen.findByPlaceholderText('나에게 메모 남기기');
    await user.upload(screen.getByTestId('attach-input'), new File(['1'], 'big.pdf', { type: 'application/pdf' }));
    await user.type(box, '큰 파일{Enter}');
    await user.click(node('문서'));
    await user.click(node('개인 메모'));
    expect(screen.getByRole('button', { name: '보내기' })).toBeDisabled();
    await user.type(screen.getByPlaceholderText('나에게 메모 남기기'), '{Enter}');
    await act(async () => void release());
    await waitFor(() => expect(screen.getByPlaceholderText('나에게 메모 남기기')).toHaveValue(''));
    expect(send).toHaveBeenCalledTimes(1);
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it('after a visit to 전체, a file dropped on the chat goes to the message box only', async () => {
    const client = newClient();
    const upload = vi.spyOn(client.storage, 'upload');
    const { user } = render({ client });
    await ready();
    await screen.findByPlaceholderText('나에게 메모 남기기');
    await user.click(node('전체'));
    await user.click(node('개인 메모'));
    const drop = { dataTransfer: { types: ['Files'], files: [new File(['x'], 'drop.txt')] } };
    fireEvent.dragEnter(chat()!, drop);
    expect(screen.getAllByTestId('drop-overlay')).toHaveLength(1);
    expect(chat()).toContainElement(screen.getByTestId('drop-overlay'));
    fireEvent.drop(chat()!, drop);
    expect(await within(chat()!).findByRole('button', { name: /drop\.txt/ })).toBeInTheDocument();
    expect(upload).not.toHaveBeenCalled();
  });

  it('falls back to 전체 when the 개인 메모 folder being listed is deleted elsewhere', async () => {
    const client = newClient();
    const personal = await personalFile(client, '남은 파일.txt');
    const { user } = render({ client });
    await ready();
    await user.click(showFiles());
    await act(() => client.storage.deleteFolder(personal.id));
    expect(node('전체')).toHaveAttribute('aria-current', 'true');
    // its files moved to the top level
    expect(fileNames()).toEqual(expect.arrayContaining(['남은 파일.txt', '가계부.xlsx']));
    expect(showChat()).not.toBeInTheDocument();
    await user.click(node('개인 메모'));
    expect(chat()).toBeInTheDocument();
    expect(showFiles()).toBeDisabled();
  });

  it('has the two button texts in both languages', () => {
    const say = (key: 'storage.selfFiles' | 'storage.selfBack') => ['ko', 'en'].map((lng) => i18n.t(key, { lng }));
    expect(say('storage.selfFiles')).toEqual(['파일 목록 보기', 'Show files']);
    expect(say('storage.selfBack')).toEqual(['나와의 채팅 보기', 'Show chat']);
  });
});
