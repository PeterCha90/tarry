import { describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import type { PictureWait } from '../src/bridge.js';
import { createExtensions, IMAGE_RETRY_MS, statusLines, type ResolveImage } from '../src/extensions.js';
import { dragCrop } from '../src/crop.js';
import { getMarkdown, makeEditor } from './helpers.js';

/** A host that asked another device and got nothing. */
const missed = async (_src: string, onWait?: (state: PictureWait) => void) => {
  onWait?.('missed');
  return null;
};

const withResolver = (markdown: string, resolveImage: ResolveImage) =>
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

  /** A host whose answers and reports the test drives: one entry per time the page asks. */
  const driven = () => {
    const asks: Array<{ answer: (url: string | null) => void; tell: (state: PictureWait) => void }> = [];
    const resolve = (_src: string, onWait?: (state: PictureWait) => void) => new Promise<string | null>((r) => { asks.push({ answer: r, tell: onWait! }); });
    const editor = new Editor({
      element: document.createElement('div'),
      extensions: createExtensions({ placeholder: 'Write', resolveImage: resolve, pictureStatus: () => ({ loading: 'WAIT', missing: 'NONE' }) }),
      content: '![cat](tarry-file:1)',
      contentType: 'markdown',
    });
    const img = editor.view.dom.querySelector<HTMLImageElement>('img.np-image')!;
    const box = () => decodeURIComponent(img.src);
    return { editor, img, box, asks };
  };

  it('shows only the name while a picture is looked for, and never a status for one that is here', async () => {
    const { img, box, asks } = driven();
    expect(img.dataset.state).toBe('loading');
    expect(box()).toContain('cat');
    expect(box()).not.toMatch(/WAIT|NONE/);
    expect(img.getAttribute('aria-label')).toBe('cat');
    asks[0]!.answer('blob:here');
    await vi.waitFor(() => expect(img.dataset.state).toBe('ready'));
    expect(img.getAttribute('src')).toBe('blob:here');
  });

  it('says it comes from another device once the host asked, and where to get it once that wait ended empty', async () => {
    const { img, box, asks } = driven();
    asks[0]!.tell('waiting');
    expect(box()).toContain('cat');
    expect(box()).toContain('WAIT');
    expect(img.getAttribute('aria-label')).toBe('cat. WAIT');
    asks[0]!.tell('missed');
    asks[0]!.answer(null);
    await vi.waitFor(() => expect(img.dataset.state).toBe('missing'));
    expect(box()).toContain('NONE');
    expect(box()).not.toContain('WAIT');
    expect(img.getAttribute('aria-label')).toBe('cat. NONE');
  });

  it('replaces a missing box with a picture that arrives on a later try', async () => {
    const { img, asks } = driven();
    asks[0]!.tell('missed');
    asks[0]!.answer(null);
    await vi.waitFor(() => expect(img.dataset.state).toBe('missing'));
    window.dispatchEvent(new Event('focus'));
    asks[1]!.answer('blob:late');
    await vi.waitFor(() => expect(img.dataset.state).toBe('ready'));
    expect(img.getAttribute('src')).toBe('blob:late');
    expect(img.hasAttribute('aria-label')).toBe(false);
  });

  it('labels the box with the name alone for a host that has no status texts', async () => {
    const editor = withResolver('![cat](tarry-file:1)', missed);
    const img = editor.view.dom.querySelector<HTMLImageElement>('img.np-image')!;
    await vi.waitFor(() => expect(img.dataset.state).toBe('missing'));
    expect(img.getAttribute('aria-label')).toBe('cat');
    expect(decodeURIComponent(img.src)).toContain('width="260"');
  });

  it('keeps a picture that failed without a wait to its name', async () => {
    const { img, box, asks } = driven();
    asks[0]!.answer(null);
    await vi.waitFor(() => expect(img.dataset.state).toBe('missing'));
    expect(box()).toContain('cat');
    expect(box()).not.toMatch(/WAIT|NONE/);
    expect(img.getAttribute('aria-label')).toBe('cat');
  });

  it('drops the text when the wait ended with an upload that could not be fetched', async () => {
    const { img, box, asks } = driven();
    asks[0]!.tell('waiting');
    asks[0]!.answer(null);
    await vi.waitFor(() => expect(img.dataset.state).toBe('missing'));
    expect(box()).not.toMatch(/WAIT|NONE/);
    expect(img.getAttribute('aria-label')).toBe('cat');
  });

  it('keeps saying where to get it while a retry waits again', async () => {
    const { img, box, asks } = driven();
    asks[0]!.tell('missed');
    asks[0]!.answer(null);
    await vi.waitFor(() => expect(img.dataset.state).toBe('missing'));
    window.dispatchEvent(new Event('focus'));
    asks[1]!.tell('waiting');
    expect(box()).toContain('NONE');
    expect(box()).not.toContain('WAIT');
  });

  it('shows each whole status text in the phone box, in as many lines as it needs', async () => {
    const texts = ['다른 기기에서 가져오는 중이에요', 'Getting this from another device', '이 사진이 있는 기기에서 태리를 열면 가져와요', 'Open Tarry on the device that has this picture'];
    for (const text of texts) {
      const lines = statusLines(text);
      expect(lines.join(' ')).toBe(text);
      const editor = new Editor({
        element: document.createElement('div'),
        extensions: createExtensions({ placeholder: 'Write', resolveImage: missed, pictureStatus: () => ({ missing: text }) }),
        content: '![cat](tarry-file:1)',
        contentType: 'markdown',
      });
      const img = editor.view.dom.querySelector<HTMLImageElement>('img.np-image')!;
      await vi.waitFor(() => expect(img.dataset.state).toBe('missing'));
      const svg = decodeURIComponent(img.src);
      expect(svg).toContain('width="300"');
      for (const line of lines) expect(svg).toContain(line);
    }
  });

  it('keeps a web picture to its name when it fails, since no device has it', async () => {
    const resolve = vi.fn(missed);
    const editor = new Editor({
      element: document.createElement('div'),
      extensions: createExtensions({ placeholder: 'Write', resolveImage: resolve, pictureStatus: () => ({ loading: 'WAIT', missing: 'NONE' }) }),
      content: '![remote](https://example.com/x.png)',
      contentType: 'markdown',
    });
    const img = editor.view.dom.querySelector<HTMLImageElement>('img.np-image')!;
    expect(decodeURIComponent(img.src)).not.toContain('WAIT');
    await vi.waitFor(() => expect(img.dataset.state).toBe('missing'));
    expect(decodeURIComponent(img.src)).toContain('remote');
    expect(decodeURIComponent(img.src)).not.toContain('NONE');
    expect(img.getAttribute('aria-label')).toBe('remote');
  });

  it('keeps the status when the picture is renamed while it waits', async () => {
    const editor = new Editor({
      element: document.createElement('div'),
      extensions: createExtensions({ placeholder: 'Write', resolveImage: missed, pictureStatus: () => ({ missing: 'NONE' }) }),
      content: '![cat](tarry-file:1)',
      contentType: 'markdown',
    });
    const img = editor.view.dom.querySelector<HTMLImageElement>('img.np-image')!;
    await vi.waitFor(() => expect(img.dataset.state).toBe('missing'));
    editor.view.dispatch(editor.state.tr.setNodeMarkup(1, undefined, { src: 'tarry-file:1', alt: 'dog', width: null }));
    expect(decodeURIComponent(img.src)).toContain('dog');
    expect(decodeURIComponent(img.src)).toContain('NONE');
    expect(img.getAttribute('aria-label')).toBe('dog. NONE');
  });

  it('asks again for a picture that was not there yet, and stops once the note is closed', async () => {
    vi.useFakeTimers();
    try {
      let here = false;
      const resolve = vi.fn(async () => (here ? 'blob:late' : null));
      const editor = withResolver('![a](tarry-file:late)\n\n![b](https://example.com/x.png)', resolve);
      const imgs = Array.from(editor.view.dom.querySelectorAll<HTMLImageElement>('img.np-image'));
      await vi.advanceTimersByTimeAsync(0);
      expect(imgs.map((i) => i.dataset.state)).toEqual(['missing', 'missing']);
      expect(resolve).toHaveBeenCalledTimes(2);
      here = true;
      await vi.advanceTimersByTimeAsync(IMAGE_RETRY_MS[0]!);
      expect(imgs.map((i) => i.dataset.state)).toEqual(['ready', 'missing']);
      expect(imgs[0]!.getAttribute('src')).toBe('blob:late');
      // the web picture was not asked for again
      expect(resolve).toHaveBeenCalledTimes(3);

      here = false;
      const other = withResolver('![a](tarry-file:x)', resolve);
      await vi.advanceTimersByTimeAsync(0);
      other.destroy();
      await vi.advanceTimersByTimeAsync(300_000);
      window.dispatchEvent(new Event('focus'));
      expect(resolve).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('looks again when the window gets the focus back', async () => {
    let here = false;
    const editor = withResolver('![a](tarry-file:x)', async () => (here ? 'blob:x' : null));
    const img = editor.view.dom.querySelector<HTMLImageElement>('img.np-image')!;
    await vi.waitFor(() => expect(img.dataset.state).toBe('missing'));
    here = true;
    window.dispatchEvent(new Event('focus'));
    await vi.waitFor(() => expect(img.dataset.state).toBe('ready'));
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

  it('keeps a width in the name and shows the picture that wide', () => {
    const md = '![cat photo|320](tarry-file:0f1e2d3c)';
    const editor = makeEditor(md);
    expect(editor.getJSON().content?.[0]?.content?.[0]).toMatchObject({ type: 'image', attrs: { alt: 'cat photo', width: 320 } });
    const img = editor.view.dom.querySelector<HTMLImageElement>('img.np-image')!;
    expect(img.alt).toBe('cat photo');
    expect(img.style.width).toBe('320px');
    expect(getMarkdown(editor)).toBe(md);
  });

  it('leaves a name that only looks sized alone when the number is no width', () => {
    const md = '![a|5](tarry-file:1)';
    const editor = makeEditor(md);
    expect(editor.getJSON().content?.[0]?.content?.[0]).toMatchObject({ attrs: { alt: 'a|5', width: null } });
    expect(getMarkdown(editor)).toBe(md);
  });

  it('resizes by dragging the corner and writes the note once, on release', () => {
    const editor = makeEditor('![cat](tarry-file:1)');
    const onUpdate = vi.fn();
    editor.on('update', onUpdate);
    const handle = editor.view.dom.querySelector<HTMLElement>('.np-image-handle')!;
    const img = editor.view.dom.querySelector<HTMLImageElement>('img.np-image')!;
    const fire = (type: string, clientX: number) => handle.dispatchEvent(new MouseEvent(type, { clientX, button: 0, bubbles: true, cancelable: true }));
    fire('pointerdown', 100);
    fire('pointermove', 260);
    expect(img.style.width).toBe('160px');
    expect(onUpdate).not.toHaveBeenCalled();
    fire('pointermove', 340);
    fire('pointerup', 340);
    expect(onUpdate).toHaveBeenCalledTimes(1);
    expect(getMarkdown(editor)).toBe('![cat|240](tarry-file:1)');
    expect(editor.view.dom.querySelector<HTMLImageElement>('img.np-image')!.style.width).toBe('240px');
  });

  it('goes back to its own size on a double click of the corner, and cannot be resized when read-only', () => {
    const editor = makeEditor('![cat|240](tarry-file:1)');
    const handle = () => editor.view.dom.querySelector<HTMLElement>('.np-image-handle')!;
    editor.setEditable(false);
    handle().dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    expect(getMarkdown(editor)).toBe('![cat|240](tarry-file:1)');
    editor.setEditable(true);
    handle().dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    expect(getMarkdown(editor)).toBe('![cat](tarry-file:1)');
    expect(editor.view.dom.querySelector<HTMLImageElement>('img.np-image')!.style.width).toBe('');
  });
});

describe('cropping', () => {
  const labels = { done: 'Done', reset: 'All', cancel: 'Cancel', frame: 'Crop' };
  const DATA = 'data:image/png;base64,AAAA';
  /** An editor in the page whose picture has bytes of 400 x 200 (jsdom does not decode any). */
  const cropEditor = (name: string, cropLabels: typeof labels | undefined = labels) => {
    const element = document.createElement('div');
    document.body.replaceChildren(element);
    const editor = new Editor({ element, extensions: createExtensions({ cropLabels: () => cropLabels }), content: `![${name}](${DATA})`, contentType: 'markdown' });
    const img = editor.view.dom.querySelector<HTMLImageElement>('img.np-image')!;
    Object.defineProperties(img, { naturalWidth: { value: 400 }, naturalHeight: { value: 200 } });
    img.dispatchEvent(new Event('load'));
    const root = () => element.querySelector<HTMLElement>('.np-crop');
    const open = () => {
      img.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
      const r = root();
      if (r) r.getBoundingClientRect = () => ({ width: 400, height: 200 }) as DOMRect;
      return r;
    };
    const drag = (grip: string, dx: number, dy: number) => {
      const area = root()!.querySelector<HTMLElement>('.np-crop-area')!;
      const fire = (on: HTMLElement, type: string, clientX: number, clientY: number) => on.dispatchEvent(new MouseEvent(type, { clientX, clientY, button: 0, bubbles: true, cancelable: true }));
      fire(area.querySelector<HTMLElement>(`[data-grip="${grip}"]`) ?? area, 'pointerdown', 0, 0);
      fire(area, 'pointermove', dx, dy);
      fire(area, 'pointerup', dx, dy);
    };
    const key = (k: string) => root()!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    const frame = () => element.querySelector<HTMLElement>('.np-image-frame')!;
    return { editor, img, root, open, drag, key, frame };
  };

  it('keeps the part that shows in the name, with and without a width, and leaves other names alone', () => {
    for (const name of ['cat|crop:10,0,80.5,50|320', 'cat|crop:10,0,80.5,50', 'cat|crop:a,b', 'crop:1,2,3,4']) {
      const md = `![${name}](tarry-file:1)`;
      expect(getMarkdown(makeEditor(md))).toBe(md);
    }
    expect(makeEditor('![cat|crop:10,0,80.5,50|320](tarry-file:1)').getJSON().content?.[0]?.content?.[0]).toMatchObject({ attrs: { alt: 'cat', width: 320, crop: { x: 10, y: 0, w: 80.5, h: 50 } } });
  });

  it('shows only that part', () => {
    const { img, frame } = cropEditor('cat|crop:25,50,50,50|100');
    expect(frame().dataset.cropped).toBe('');
    expect(frame().style.width).toBe('100px');
    expect(img.style.width).toBe('200%');
    // 50% of a height that is half of the width, at twice the size of the frame
    expect(img.style.margin).toBe('-50% 0px 0px -50%');
  });

  it('double click, drag two sides, Enter: the part is kept at the size it had, and one undo brings all back', () => {
    const c = cropEditor('cat');
    expect(c.open()).not.toBeNull();
    c.drag('nw', 100, 50);
    c.key('Enter');
    expect(c.root()).toBeNull();
    expect(getMarkdown(c.editor)).toBe(`![cat|crop:25,25,75,75](${DATA})`);
    c.editor.commands.undo();
    expect(getMarkdown(c.editor)).toBe(`![cat](${DATA})`);
  });

  it('opens on the kept part again, moves it, and can go back to the whole picture', () => {
    const c = cropEditor('cat|crop:0,0,50,50');
    c.open();
    expect(c.frame().dataset.cropped).toBeUndefined();
    c.drag('area', 40, 1000);
    // a press anywhere else uses it
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(getMarkdown(c.editor)).toContain('|crop:10,50,50,50');
    const root = c.open()!;
    const [reset, , done] = root.querySelectorAll('button');
    reset!.click();
    done!.click();
    expect(getMarkdown(c.editor)).not.toContain('crop');
  });

  it('Escape gives up, typing does not replace the picture, and nothing changed writes nothing', () => {
    const c = cropEditor('cat');
    const onUpdate = vi.fn();
    c.editor.on('update', onUpdate);
    c.open();
    c.drag('e', -100, 0);
    c.key('x');
    c.key('Escape');
    expect(c.root()).toBeNull();
    c.open();
    c.key('Enter');
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('is not offered when read-only or when the host gives no texts', () => {
    const c = cropEditor('cat');
    c.editor.setEditable(false);
    expect(c.open()).toBeNull();
    const off = makeEditor(`![cat](${DATA})`);
    off.view.dom.querySelector('img')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(off.view.dom.querySelector('.np-crop')).toBeNull();
  });

  it('a change from elsewhere closes the frame', () => {
    const c = cropEditor('cat');
    c.open();
    c.editor.view.dispatch(c.editor.state.tr.setNodeMarkup(1, undefined, { src: DATA, alt: 'dog', width: 100 }));
    expect(c.root()).toBeNull();
    expect(getMarkdown(c.editor)).toBe(`![dog|100](${DATA})`);
  });

  it('a side stops at the edge of the picture and before the other side', () => {
    const all = { x: 0, y: 0, w: 100, h: 100 };
    expect(dragCrop(all, 'w', -30, 0)).toEqual(all);
    expect(dragCrop(all, 'w', 300, 0, 10)).toEqual({ x: 90, y: 0, w: 10, h: 100 });
    expect(dragCrop({ x: 20, y: 20, w: 50, h: 50 }, 'move', 90, -90)).toEqual({ x: 50, y: 0, w: 50, h: 50 });
  });
});
