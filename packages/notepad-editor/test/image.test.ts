import { describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import { createExtensions } from '../src/extensions.js';
import { getMarkdown, makeEditor } from './helpers.js';

const withResolver = (markdown: string, resolveImage: (src: string) => Promise<string | null>) =>
  new Editor({ element: document.createElement('div'), extensions: createExtensions({ placeholder: 'Write', resolveImage }), content: markdown, contentType: 'markdown' });

describe('pictures', () => {
  it('keeps a Markdown image through load and save, alone or inside a line', () => {
    const md = 'before\n\n![cat photo](tarry-file:0f1e2d3c)\n\ntext ![in](tarry-file:abcd) line\n\nafter';
    const editor = makeEditor(md);
    expect(getMarkdown(editor)).toBe(md);
    const first = editor.getJSON().content?.[1];
    expect(first?.type).toBe('paragraph');
    expect(first?.content?.[0]).toMatchObject({ type: 'image', attrs: { src: 'tarry-file:0f1e2d3c', alt: 'cat photo' } });
  });

  it('writes brackets in the name and a title so they read back the same', () => {
    const editor = makeEditor('');
    editor.commands.insertContent({ type: 'image', attrs: { src: 'tarry-file:1', alt: 'a [b] c', title: 'say "hi"' } });
    const md = getMarkdown(editor);
    const again = makeEditor(md);
    expect(again.getJSON().content?.[0]?.content?.[0]).toMatchObject({ type: 'image', attrs: { src: 'tarry-file:1', alt: 'a [b] c', title: 'say "hi"' } });
    expect(getMarkdown(again)).toBe(md);
  });

  it('asks the host for the bytes and shows what it gets', async () => {
    const resolve = vi.fn(async (src: string) => (src === 'tarry-file:ok' ? 'blob:shown' : null));
    const editor = withResolver('![a](tarry-file:ok)\n\n![b](tarry-file:gone)', resolve);
    const imgs = () => Array.from(editor.view.dom.querySelectorAll<HTMLImageElement>('img.np-image'));
    expect(imgs().map((i) => i.dataset.state)).toEqual(['loading', 'loading']);
    await vi.waitFor(() => expect(imgs().map((i) => i.dataset.state)).toEqual(['ready', 'missing']));
    expect(imgs()[0]!.getAttribute('src')).toBe('blob:shown');
    expect(imgs()[1]!.getAttribute('src')).toMatch(/^data:image\/svg\+xml/);
    expect(imgs()[1]!.alt).toBe('b');
    expect(resolve).toHaveBeenCalledTimes(2);
  });

  it('never loads a picture from the network by itself', () => {
    const editor = makeEditor('![remote](https://example.com/x.png)');
    const img = editor.view.dom.querySelector<HTMLImageElement>('img.np-image')!;
    expect(img.dataset.state).toBe('missing');
    // a box with the name, drawn by us: nothing is fetched
    expect(img.getAttribute('src')).toMatch(/^data:image\/svg\+xml/);
    // the reference itself is kept
    expect(getMarkdown(editor)).toBe('![remote](https://example.com/x.png)');
  });

  it('shows an inline data picture as it is', () => {
    const editor = makeEditor('![dot](data:image/png;base64,AAAA)');
    expect(editor.view.dom.querySelector<HTMLImageElement>('img.np-image')!.getAttribute('src')).toBe('data:image/png;base64,AAAA');
  });

  it('does not take over an <img> pasted from a web page', () => {
    const editor = makeEditor('');
    editor.commands.insertContent('<p>hello <img src="https://example.com/t.gif" alt="t"> there</p>');
    expect(editor.view.dom.querySelector('img.np-image')).toBeNull();
  });
});
