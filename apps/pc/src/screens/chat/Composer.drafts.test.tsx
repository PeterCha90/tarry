import { act, fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { renderWithProviders } from '../../test/render';
import { Composer } from './Composer';
import { getDraft, resetDrafts } from './drafts';
import type { Uploader } from './uploads';

// Mirrors ChatPane: one Composer per conversation, remounted through `key`.
function Harness({ onSend, onUpload }: { onSend: (text: string, files: File[]) => void | boolean | Promise<void | boolean>; onUpload?: Uploader }) {
  const [id, setId] = useState('A');
  return (
    <>
      <button onClick={() => setId('A')}>go A</button>
      <button onClick={() => setId('B')}>go B</button>
      <Composer key={id} draftKey={id} onSend={onSend} onUpload={onUpload} />
    </>
  );
}

const box = () => screen.getByRole('textbox') as HTMLTextAreaElement;

beforeEach(() => resetDrafts());

describe('composer drafts', () => {
  it('keeps a draft per conversation: A -> B is empty, back to A restores the text', async () => {
    const { user } = renderWithProviders(<Harness onSend={vi.fn()} />);
    await user.type(box(), 'hello A');
    await user.click(screen.getByText('go B'));
    expect(box().value).toBe('');
    await user.type(box(), 'in B');
    await user.click(screen.getByText('go A'));
    expect(box().value).toBe('hello A');
    await user.click(screen.getByText('go B'));
    expect(box().value).toBe('in B');
  });

  it('restores picked files too', async () => {
    const { user } = renderWithProviders(<Harness onSend={vi.fn()} />);
    fireEvent.change(screen.getByTestId('attach-input'), { target: { files: [new File(['x'], 'a.txt')] } });
    expect(screen.getByText(/a\.txt/)).toBeInTheDocument();
    await user.click(screen.getByText('go B'));
    expect(screen.queryByText(/a\.txt/)).toBeNull();
    await user.click(screen.getByText('go A'));
    expect(screen.getByText(/a\.txt/)).toBeInTheDocument();
  });

  it('a send clears only the draft of its own conversation', async () => {
    const { user } = renderWithProviders(<Harness onSend={vi.fn()} />);
    await user.type(box(), 'for A');
    await user.click(screen.getByText('go B'));
    await user.type(box(), 'for B');
    await user.keyboard('{Enter}');
    expect(getDraft('B').text).toBe('');
    expect(getDraft('A').text).toBe('for A');
    await user.click(screen.getByText('go A'));
    expect(box().value).toBe('for A');
  });

  it('a failed send keeps the draft', async () => {
    const { user } = renderWithProviders(<Harness onSend={vi.fn().mockResolvedValue(false)} />);
    fireEvent.change(screen.getByTestId('attach-input'), { target: { files: [new File(['x'], 'a.txt')] } });
    await user.type(box(), 'keep');
    await user.keyboard('{Enter}');
    await act(async () => {});
    expect(getDraft('A').text).toBe('keep');
    expect(getDraft('A').files).toHaveLength(1);
  });

  it('an upload that finishes after switching rooms clears the origin draft and leaves the new room alone', async () => {
    let finish!: (ok: boolean) => void;
    const onSend = vi.fn(() => new Promise<boolean>((r) => (finish = r)));
    const { user } = renderWithProviders(<Harness onSend={onSend} />);
    fireEvent.change(screen.getByTestId('attach-input'), { target: { files: [new File(['x'], 'a.txt')] } });
    await user.type(box(), 'with file');
    await user.keyboard('{Enter}');
    expect(onSend).toHaveBeenCalledTimes(1);
    await user.click(screen.getByText('go B'));
    await user.type(box(), 'typing in B');
    await act(async () => finish(true));
    expect(getDraft('A')).toEqual({ text: '', files: [] });
    expect(getDraft('B').text).toBe('typing in B');
    expect(box().value).toBe('typing in B');
  });

  it('sizes the textarea for a restored multi-line draft on mount', async () => {
    const { user } = renderWithProviders(<Harness onSend={vi.fn()} />);
    await user.type(box(), 'a{Shift>}{Enter}{/Shift}b{Shift>}{Enter}{/Shift}c');
    await user.click(screen.getByText('go B'));
    const sh = vi.spyOn(HTMLTextAreaElement.prototype, 'scrollHeight', 'get').mockReturnValue(90);
    await user.click(screen.getByText('go A'));
    expect(box().value).toBe('a\nb\nc');
    expect(box().style.height).toBe('90px');
    sh.mockRestore();
  });

  it('a file in a draft is uploaded once, however often its conversation is opened again', async () => {
    const onUpload = vi.fn<Uploader>(async (file) => ({ id: 'up-1', name: file.name, size: file.size, mime: null }));
    const { user } = renderWithProviders(<Harness onSend={vi.fn()} onUpload={onUpload} />);
    fireEvent.change(screen.getByTestId('attach-input'), { target: { files: [new File(['x'], 'a.txt')] } });
    expect(await screen.findByText('a.txt')).toBeInTheDocument();
    await user.click(screen.getByText('go B'));
    expect(screen.queryByText('a.txt')).not.toBeInTheDocument();
    await user.click(screen.getByText('go A'));
    expect(screen.getByText('a.txt')).toBeInTheDocument();
    expect(onUpload).toHaveBeenCalledTimes(1);
  });
});
