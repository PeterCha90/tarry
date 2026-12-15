// Entry of the self-contained editor page that runs inside the phone's WebView.
// Talks to React Native through `window.ReactNativeWebView.postMessage` (page -> app) and the
// global `window.__notepad.receive(json)` that the app calls with injected JavaScript (app -> page).
import { Editor } from '@tiptap/core';
import { CHANGE_DEBOUNCE_MS, RECEIVE_FN, type EditorTheme, type FromEditor, type ToEditor } from '../bridge.js';
import { createExtensions, refreshPlaceholder } from '../extensions.js';
import { getMarkdown, setMarkdown } from '../markdown.js';

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage(data: string): void };
  }
}

/** iOS Safari zooms the page when a field with a smaller font is focused. */
const MIN_FONT_PX = 16;
const ECHO_MEMORY = 16;

const DEMO_DOC = `# Notepad

Type \`- \` for a list, \`[ ] \` for a task, \`# \` for a heading.

- [x] Markdown applies as you type
- [ ] Try **bold**, *italic*, ~~strike~~ and \`code\`
- a -> b

> A quote
`;

function post(msg: FromEditor): void {
  // Outside a WebView (a desktop browser used for testing) there is nobody to tell.
  window.ReactNativeWebView?.postMessage(JSON.stringify(msg));
}

const THEME_VARS: Record<Exclude<keyof EditorTheme, 'fontSize'>, string> = {
  text: '--np-text',
  muted: '--np-muted',
  accent: '--np-accent',
  border: '--np-border',
  surface: '--np-surface',
  codeBg: '--np-code-bg',
  font: '--np-font',
  mono: '--np-mono',
};

function applyTheme(theme: EditorTheme | undefined): void {
  if (!theme) return;
  const style = document.documentElement.style;
  for (const [key, cssVar] of Object.entries(THEME_VARS)) {
    const value = theme[key as keyof typeof THEME_VARS];
    if (value) style.setProperty(cssVar, value);
  }
  if (typeof theme.fontSize === 'number' && Number.isFinite(theme.fontSize)) {
    style.setProperty('--np-font-size', `${Math.max(MIN_FONT_PX, theme.fontSize)}px`);
  }
  // The page's own controls (checkboxes, the caret, selection handles) follow the app's theme, not the system's:
  // light text means a dark screen.
  const dark = theme.text ? isLightColor(theme.text) : null;
  if (dark !== null) style.setProperty('color-scheme', dark ? 'dark' : 'light');
}

/** True for a light colour, false for a dark one, null when it is not a hex colour. */
export function isLightColor(color: string): boolean | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return null;
  const hex = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join('') : m[1]!;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
  return (r * 299 + g * 587 + b * 114) / 1000 > 140;
}

function start(): void {
  const element = document.getElementById('editor');
  if (!element) throw new Error('#editor is missing');

  // Pictures: the page holds no bytes, so it asks the app once per reference and keeps what it gets.
  const imageUrls = new Map<string, string>();
  const imageWaiters = new Map<string, ((url: string | null) => void)[]>();
  const resolveImage = (src: string): Promise<string | null> => {
    const known = imageUrls.get(src);
    if (known) return Promise.resolve(known);
    // outside a WebView nobody can answer
    if (!window.ReactNativeWebView) return Promise.resolve(null);
    return new Promise((done) => {
      const waiting = imageWaiters.get(src);
      if (waiting) {
        waiting.push(done);
        return;
      }
      imageWaiters.set(src, [done]);
      post({ type: 'image', src });
    });
  };

  let placeholder = '';
  const editor = new Editor({
    element,
    extensions: createExtensions({ placeholder: () => placeholder, resolveImage }),
    content: '',
    contentType: 'markdown',
    // keep the line being typed clear of the keyboard's edge instead of flush against it
    editorProps: { scrollMargin: 28, scrollThreshold: 28 },
  });

  /** What the app last knew: either sent by us or handed to us. Used to skip no-op changes. */
  let known = '';
  let echoes: string[] = [''];
  let timer: ReturnType<typeof setTimeout> | undefined;

  const flush = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    const content = getMarkdown(editor);
    if (content === known) return;
    known = content;
    echoes = [content, ...echoes].slice(0, ECHO_MEMORY);
    post({ type: 'change', content });
  };

  editor.on('update', () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(flush, CHANGE_DEBOUNCE_MS);
  });
  editor.on('focus', () => post({ type: 'focus' }));
  editor.on('blur', () => {
    flush();
    post({ type: 'blur' });
  });
  // The app can suspend the page right after a keystroke; do not lose the last edit.
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });

  const replace = (content: string) => {
    // Our own echoes (and older values a slow host hands back) must not roll the text back.
    if (echoes.includes(content)) return;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    const { from, to } = editor.state.selection;
    setMarkdown(editor, content);
    known = content;
    echoes = [content];
    const max = editor.state.doc.content.size;
    editor.commands.setTextSelection({ from: Math.min(from, max), to: Math.min(to, max) });
  };

  const receive = (json: string) => {
    let msg: ToEditor;
    try {
      msg = JSON.parse(json) as ToEditor;
    } catch {
      return;
    }
    switch (msg.type) {
      case 'init':
        applyTheme(msg.theme);
        if (msg.placeholder !== undefined) {
          placeholder = msg.placeholder;
          refreshPlaceholder(editor);
        }
        if (msg.editable !== undefined) editor.setEditable(msg.editable);
        // `init` always loads, even when it equals a previous value: it is a fresh start.
        echoes = [];
        replace(msg.content);
        break;
      case 'set':
        replace(msg.content);
        break;
      case 'theme':
        applyTheme(msg.theme);
        break;
      case 'image': {
        if (msg.url) imageUrls.set(msg.src, msg.url);
        const waiting = imageWaiters.get(msg.src) ?? [];
        imageWaiters.delete(msg.src);
        for (const done of waiting) done(msg.url);
        break;
      }
      case 'focus':
        editor.commands.focus('end');
        break;
      case 'blur':
        editor.commands.blur();
        break;
    }
  };

  (window as unknown as Record<string, unknown>)[RECEIVE_FN] = { receive };

  // In a plain browser there is no app to send `init`, so start from an empty note, or the demo.
  if (!window.ReactNativeWebView && new URLSearchParams(location.search).get('demo') === '1') {
    receive(JSON.stringify({ type: 'init', content: DEMO_DOC, placeholder: 'Write something…' } satisfies ToEditor));
  } else if (!window.ReactNativeWebView) {
    receive(JSON.stringify({ type: 'init', content: '', placeholder: 'Write something…' } satisfies ToEditor));
  }

  post({ type: 'ready' });
}

start();
