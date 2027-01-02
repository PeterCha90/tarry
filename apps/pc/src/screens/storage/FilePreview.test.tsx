import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockClient } from '../../data/mock/client';
import { resetAttachmentCache } from '../../lib/attachmentLocal';
import { createBrowserNative } from '../../native/bridge';
import { renderWithProviders, type RenderAppOptions } from '../../test/render';
import { StorageScreen } from './StorageScreen';

// pdf.js needs a real canvas and a worker: the page drawing is checked in a browser, not here
vi.mock('./PdfPreview', () => ({ default: ({ bytes }: { bytes: Uint8Array }) => <div data-testid="pdf-pages">{bytes.length} bytes</div> }));

beforeEach(() => {
  resetAttachmentCache();
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:preview'), revokeObjectURL: vi.fn() }));
});

const mockClient = () => createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' });

async function openStorage(opts: Omit<RenderAppOptions, 'route'> = {}) {
  localStorage.clear();
  // these files are at the top level: go to 전체 (the screen opens on the chat)
  const client = opts.client ?? mockClient();
  client.storage.ensurePersonalFolder = async () => null;
  const r = renderWithProviders(<StorageScreen />, { ...opts, client });
  await r.user.click(within(screen.getByRole('navigation', { name: '폴더 목록' })).getByRole('button', { name: '전체' }));
  await screen.findByRole('navigation', { name: '폴더 경로' });
  return r;
}

describe('저장소 file preview', () => {
  it('a text file opens in a dialog instead of going to Downloads; Download in the dialog saves it', async () => {
    const onDownload = vi.fn();
    const client = mockClient();
    await client.storage.upload(new File(['첫 줄\n둘째 줄'], '메모.txt', { type: 'text/plain' }), null);
    const { user } = await openStorage({ client, native: createBrowserNative({ onDownload, onReveal: vi.fn() }) });
    await user.click(screen.getByRole('button', { name: '메모.txt 열기' }));
    const dialog = await screen.findByRole('dialog', { name: '메모.txt' });
    expect(await within(dialog).findByText(/첫 줄\s+둘째 줄/)).toBeInTheDocument();
    expect(onDownload).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: '다운로드' }));
    await waitFor(() => expect(onDownload).toHaveBeenCalledWith('메모.txt', expect.anything()));
    // Esc closes it again
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('a Markdown file is shown formatted, not as raw marks', async () => {
    const client = mockClient();
    await client.storage.upload(new File(['# 여행 계획\n\n- 항공권\n- 숙소'], 'plan.md'), null);
    const { user } = await openStorage({ client });
    await user.click(screen.getByRole('button', { name: 'plan.md 열기' }));
    const dialog = await screen.findByRole('dialog', { name: 'plan.md' });
    expect(await within(dialog).findByRole('heading', { name: '여행 계획' })).toBeInTheDocument();
    expect(within(dialog).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['항공권', '숙소']);
    expect(dialog).not.toHaveTextContent('# 여행 계획');
  });

  it('a picture is shown large', async () => {
    const client = mockClient();
    await client.storage.upload(new File(['png'], '풍경.png', { type: 'image/png' }), null);
    const { user } = await openStorage({ client });
    await user.click(screen.getByRole('button', { name: '풍경.png 열기' }));
    const dialog = await screen.findByRole('dialog', { name: '풍경.png' });
    expect(await within(dialog).findByRole('img', { name: '풍경.png' })).toHaveAttribute('src', 'blob:preview');
  });

  it('a PDF opens its pages in the dialog and nothing is saved', async () => {
    const onDownload = vi.fn();
    const { user } = await openStorage({ client: mockClient(), native: createBrowserNative({ onDownload, onReveal: vi.fn() }) });
    await user.click(screen.getByRole('button', { name: '계약서 초안.pdf 열기' }));
    const dialog = await screen.findByRole('dialog', { name: '계약서 초안.pdf' });
    expect(await within(dialog).findByTestId('pdf-pages')).toBeInTheDocument();
    expect(onDownload).not.toHaveBeenCalled();
  });

  it('the menu of every file offers a plain download', async () => {
    const onDownload = vi.fn();
    const { user } = await openStorage({ client: mockClient(), native: createBrowserNative({ onDownload, onReveal: vi.fn() }) });
    const tile = screen.getByRole('button', { name: '계약서 초안.pdf 열기' }).closest('li') as HTMLElement;
    await user.click(within(tile).getByRole('button', { name: '계약서 초안.pdf 메뉴' }));
    await user.click(screen.getByRole('menuitem', { name: '다운로드' }));
    await waitFor(() => expect(onDownload).toHaveBeenCalledWith('계약서 초안.pdf', expect.anything()));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // a file with no preview has it as well: opening it only shows the dialog
    const other = screen.getByRole('button', { name: '가계부.xlsx 열기' }).closest('li') as HTMLElement;
    await user.click(within(other).getByRole('button', { name: '가계부.xlsx 메뉴' }));
    expect(screen.getByRole('menuitem', { name: '다운로드' })).toBeInTheDocument();
  });

  it('when the file cannot be fetched the dialog says so and still offers the download', async () => {
    const client = mockClient();
    await client.storage.upload(new File(['x'], 'gone.txt'), null);
    vi.spyOn(client.chat, 'fetchAttachment').mockRejectedValue(new Error('파일이 만료되었거나 이미 지워졌어요'));
    const { user } = await openStorage({ client });
    await user.click(screen.getByRole('button', { name: 'gone.txt 열기' }));
    const dialog = await screen.findByRole('dialog', { name: 'gone.txt' });
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('파일이 만료되었거나 이미 지워졌어요');
    expect(within(dialog).getByRole('button', { name: '다운로드' })).toBeInTheDocument();
  });
});
