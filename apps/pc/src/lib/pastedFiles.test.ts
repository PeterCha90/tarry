import { describe, expect, it } from 'vitest';
import { pastedFiles } from './pastedFiles';

/** What the webview hands a paste handler. */
function clip(files: File[], text: Record<string, string> = {}): DataTransfer {
  return {
    files,
    items: files.map((f) => ({ kind: 'file', type: f.type, getAsFile: () => f })),
    types: [...Object.keys(text), ...(files.length > 0 ? ['Files'] : [])],
    getData: (type: string) => text[type] ?? '',
  } as unknown as DataTransfer;
}

const png = (name = 'image.png') => new File(['png'], name, { type: 'image/png' });
const at = new Date(2026, 11, 11, 9, 5, 7);

describe('pastedFiles', () => {
  it('a screen capture is attached under a name of its own', () => {
    const [f, ...rest] = pastedFiles(clip([png()]), '붙여넣은 이미지', at);
    expect(rest).toHaveLength(0);
    expect(f!.name).toBe('붙여넣은 이미지 2026-12-11 09.05.07.png');
    expect(f!.type).toBe('image/png');
    expect(f!.size).toBe(3);
  });

  it('two captures in one paste get different names', () => {
    const names = pastedFiles(clip([png(), png('image.PNG')]), 'Pasted image', at).map((f) => f.name);
    expect(names).toEqual(['Pasted image 2026-12-11 09.05.07.png', 'Pasted image 2026-12-11 09.05.07 (2).png']);
  });

  it('a file copied in Finder keeps its name, and its name is not typed into the box', () => {
    const pdf = new File(['x'], '견적서.pdf', { type: 'application/pdf' });
    expect(pastedFiles(clip([pdf], { 'text/plain': '견적서.pdf' }), 'x', at)).toEqual([pdf]);
    // a real file that happens to be called image.png is not a picture type here: left alone
    const odd = new File(['x'], 'image.png', { type: '' });
    expect(pastedFiles(clip([odd]), 'x', at)).toEqual([odd]);
  });

  it('a picture copied in a browser is attached even though its address comes along', () => {
    const got = pastedFiles(clip([png()], { 'text/html': '<img src="https://a.b/c.png">', 'text/plain': 'https://a.b/c.png' }), 'p', at);
    expect(got).toHaveLength(1);
  });

  it('text copied from a document stays text, though a picture of it comes along', () => {
    expect(pastedFiles(clip([png()], { 'text/plain': '1\t2\n3\t4', 'text/html': '<table></table>' }), 'p', at)).toEqual([]);
    expect(pastedFiles(clip([png()], { 'text/plain': '안녕', 'text/rtf': '{\\rtf1}' }), 'p', at)).toEqual([]);
  });

  it('plain text and an empty clipboard attach nothing', () => {
    expect(pastedFiles(clip([], { 'text/plain': '안녕' }), 'p', at)).toEqual([]);
    expect(pastedFiles(clip([]), 'p', at)).toEqual([]);
    expect(pastedFiles(null, 'p', at)).toEqual([]);
  });

  it('reads the items when the webview leaves the file list empty', () => {
    const f = png('shot.png');
    const data = { files: [], items: [{ kind: 'string', getAsFile: () => null }, { kind: 'file', getAsFile: () => f }], types: ['Files'], getData: () => '' } as unknown as DataTransfer;
    expect(pastedFiles(data, 'p', at)).toEqual([f]);
  });
});
