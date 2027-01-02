// The phone page itself (src/web/main.ts), driven the way the app drives it.
import { describe, expect, it, vi } from 'vitest';
import { RECEIVE_FN, type ToEditor } from '../src/bridge.js';

describe('the phone page', () => {
  it('adds the status to a picture only when the app says it is waiting on another device', async () => {
    document.body.innerHTML = '<div id="editor"></div>';
    const postMessage = vi.fn();
    window.ReactNativeWebView = { postMessage };
    await import('../src/web/main.js');
    const send = (message: ToEditor) => (window as unknown as Record<string, { receive(json: string): void }>)[RECEIVE_FN]!.receive(JSON.stringify(message));
    send({ type: 'init', content: '![cat](tarry-file:1)\n\n![cat again](tarry-file:1)', labels: { pictureLoading: 'WAIT', pictureMissing: 'NONE' } });
    const imgs = () => Array.from(document.querySelectorAll<HTMLImageElement>('img.np-image'));
    const boxes = () => imgs().map((i) => decodeURIComponent(i.src));

    expect(postMessage.mock.calls.filter(([data]) => JSON.parse(data as string).type === 'image')).toHaveLength(1);
    for (const box of boxes()) expect(box).not.toMatch(/WAIT|NONE/);

    send({ type: 'imageWait', src: 'tarry-file:1', state: 'waiting' });
    for (const box of boxes()) expect(box).toContain('WAIT');

    send({ type: 'imageWait', src: 'tarry-file:1', state: 'missed' });
    send({ type: 'image', src: 'tarry-file:1', url: null });
    await vi.waitFor(() => expect(imgs().map((i) => i.dataset.state)).toEqual(['missing', 'missing']));
    for (const box of boxes()) expect(box).toContain('NONE');
  });
});
