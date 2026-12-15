// The message contract between the React Native app and the editor page that runs inside its
// WebView. Types and constants only: this file is imported by React Native, so it must not
// touch the DOM or pull in TipTap.

/** Theme values the host can hand to the page. Every field is optional. */
export type EditorTheme = Partial<
  Record<'text' | 'muted' | 'accent' | 'border' | 'surface' | 'codeBg' | 'font' | 'mono', string>
> & { fontSize?: number };

/** React Native -> page */
export type ToEditor =
  | { type: 'init'; content: string; placeholder?: string; editable?: boolean; theme?: EditorTheme }
  /** Replace the document (a remote update from another device). */
  | { type: 'set'; content: string }
  | { type: 'focus' }
  | { type: 'blur' }
  | { type: 'theme'; theme: EditorTheme }
  /** The answer to the page's `image` request: something an `<img>` can show (a data URL), or null when the picture is not available. */
  | { type: 'image'; src: string; url: string | null };

/** page -> React Native */
export type FromEditor =
  | { type: 'ready' }
  | { type: 'change'; content: string }
  /** The note shows a picture written as `src`: the app answers with a `ToEditor` `image` message. */
  | { type: 'image'; src: string }
  | { type: 'focus' }
  | { type: 'blur' };

/** Name of the global the host calls (through injected JavaScript) to deliver a `ToEditor` message. */
export const RECEIVE_FN = '__notepad';

/** How long the page waits after the last keystroke before it posts a `change`. */
export const CHANGE_DEBOUNCE_MS = 150;

/**
 * The JavaScript string a host passes to `webview.injectJavaScript` to deliver a message.
 * The payload is JSON-encoded twice so quotes, newlines and U+2028 in the Markdown cannot break
 * out of the string literal. The trailing `true;` is required by react-native-webview.
 */
export function toInjectedScript(message: ToEditor): string {
  return `window.${RECEIVE_FN} && window.${RECEIVE_FN}.receive(${JSON.stringify(JSON.stringify(message))}); true;`;
}

/** Parse what the page posted; returns null for anything that is not a known `FromEditor` message. */
export function parseFromEditor(data: string): FromEditor | null {
  try {
    const msg = JSON.parse(data) as { type?: unknown; content?: unknown; src?: unknown };
    switch (msg.type) {
      case 'ready':
      case 'focus':
      case 'blur':
        return { type: msg.type };
      case 'change':
        return typeof msg.content === 'string' ? { type: 'change', content: msg.content } : null;
      case 'image':
        return typeof msg.src === 'string' && msg.src.length > 0 ? { type: 'image', src: msg.src } : null;
      default:
        return null;
    }
  } catch {
    return null;
  }
}
