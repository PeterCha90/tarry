// The message contract between the React Native app and the editor page that runs inside its
// WebView. Types and constants only: this file is imported by React Native, so it must not
// touch the DOM or pull in TipTap.

/** Theme values the host can hand to the page. Every field is optional. */
export type EditorTheme = Partial<
  Record<'text' | 'muted' | 'accent' | 'border' | 'surface' | 'codeBg' | 'font' | 'mono', string>
> & { fontSize?: number };

/** What the app's toolbar can ask the editor to do at the caret. */
export const EDITOR_COMMANDS = ['heading', 'bold', 'underline', 'strike', 'highlight', 'bulletList', 'taskList', 'toggle', 'quote', 'outdent', 'indent', 'pageBreak', 'undo', 'redo'] as const;
export type EditorCommand = (typeof EDITOR_COMMANDS)[number];

/** The colours of the highlighter, as saved in the note. The first is what a highlight without a colour is. */
export const HIGHLIGHT_COLORS = ['yellow', 'orange', 'pink', 'purple', 'blue', 'green'] as const;
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number];
export const DEFAULT_HIGHLIGHT: HighlightColor = HIGHLIGHT_COLORS[0];

/** How a palette shows each colour. On the text it is the same colour, see-through (see styles.css). */
export const HIGHLIGHT_SWATCHES: Record<HighlightColor, string> = {
  yellow: '#ffd60a',
  orange: '#ff9f43',
  pink: '#ff6fa5',
  purple: '#b18cff',
  blue: '#5ab0ff',
  green: '#5ccf7a',
};

/** What is on at the caret, for a toolbar. */
export interface EditorState {
  active: EditorCommand[];
  /** The highlighter's colour there, or null. */
  highlight: HighlightColor | null;
  /** Whether the list item at the caret can go one level in or out. Left out when it cannot (also outside a list). */
  canIndent?: boolean;
  canOutdent?: boolean;
}

/** Texts the page shows itself, in the app's language. */
export interface EditorLabels {
  /** Shown in an empty toggle title. */
  togglePlaceholder?: string;
  /** Written on a page break. */
  pageBreak?: string;
  /** Spoken name of a toggle's arrow. */
  toggle?: string;
  /** Spoken name of the spinner on a picture that is being stored. */
  uploading?: string;
  /** Under a picture's name while another device is being waited for. */
  pictureLoading?: string;
  /** Under a picture's name when that wait ended without it. */
  pictureMissing?: string;
}

/** Where the app's wait for another device's copy of a picture stands. */
export type PictureWait = 'waiting' | 'missed';

/** A4 and the margins a printed note has, in points (1/72 inch), for the hosts' print settings. */
export const A4_POINTS = { width: 595, height: 842, marginX: 51, marginY: 54 } as const;

/** What the page guides say; `{n}` is the number. */
export interface PageLabels {
  /** At a cut: the page that starts there. */
  page: string;
  /** Under the note: how many pages it makes. */
  total: string;
}

/** React Native -> page */
export type ToEditor =
  | { type: 'init'; content: string; placeholder?: string; editable?: boolean; theme?: EditorTheme; labels?: EditorLabels }
  /** Replace the document (a remote update from another device). */
  | { type: 'set'; content: string }
  | { type: 'focus' }
  | { type: 'blur' }
  | { type: 'theme'; theme: EditorTheme }
  /** `color` is for `highlight` only: the colour to put on, or null to take it off. */
  | { type: 'command'; name: EditorCommand; color?: HighlightColor | null }
  /** A picture was picked: shown at once at the caret under a spinner. `preview` is a data URL. */
  | { type: 'imageStart'; id: string; preview: string }
  /** It is stored (`image`), or could not be (null): the spinner is replaced by the picture or goes away. */
  | { type: 'imageEnd'; id: string; image: { src: string; alt: string } | null }
  /** The answer to the page's `image` request: something an `<img>` can show (a data URL), or null when the picture is not available. */
  | { type: 'image'; src: string; url: string | null }
  /** Before that answer, and only when another device has to send the picture. Without it the box shows the name only. */
  | { type: 'imageWait'; src: string; state: PictureWait }
  /** Shows where the note is cut into pages when it is printed with this theme and zoom (see pageGuides.ts); null hides it. */
  | { type: 'pages'; guides: { theme: EditorTheme; zoom: number; labels: PageLabels } | null }
  /** Asks for a note as a printable page (see print.ts). `content` has its pictures written into it. */
  | { type: 'print'; id: string; content: string; title: string; theme: EditorTheme; zoom: number };

/** page -> React Native */
export type FromEditor =
  | { type: 'ready' }
  | { type: 'change'; content: string }
  /** The note shows a picture written as `src`: the app answers with a `ToEditor` `image` message. */
  | { type: 'image'; src: string }
  /** What is on at the caret, for the toolbar. Posted when it changes. */
  | ({ type: 'state' } & EditorState)
  /** The answer to `print`: a whole HTML document, or null when it could not be made. */
  | { type: 'printed'; id: string; html: string | null }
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
    const msg = JSON.parse(data) as { type?: unknown; content?: unknown; src?: unknown; active?: unknown; highlight?: unknown; canIndent?: unknown; canOutdent?: unknown; id?: unknown; html?: unknown };
    switch (msg.type) {
      case 'ready':
      case 'focus':
      case 'blur':
        return { type: msg.type };
      case 'change':
        return typeof msg.content === 'string' ? { type: 'change', content: msg.content } : null;
      case 'image':
        return typeof msg.src === 'string' && msg.src.length > 0 ? { type: 'image', src: msg.src } : null;
      case 'printed':
        return typeof msg.id === 'string' ? { type: 'printed', id: msg.id, html: typeof msg.html === 'string' ? msg.html : null } : null;
      case 'state':
        return Array.isArray(msg.active) ? { type: 'state', active: EDITOR_COMMANDS.filter((c) => (msg.active as unknown[]).includes(c)), highlight: HIGHLIGHT_COLORS.find((c) => c === msg.highlight) ?? null, ...(msg.canIndent === true ? { canIndent: true } : {}), ...(msg.canOutdent === true ? { canOutdent: true } : {}) } : null;
      default:
        return null;
    }
  } catch {
    return null;
  }
}
