import { useCallback, useEffect, useMemo, useRef, useImperativeHandle, useState, type ComponentRef, type Ref } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';
import { editorHtml } from '@tarry/notepad-editor/html';
import { parseFromEditor, toInjectedScript, type EditorState, type EditorTheme, type PictureWait, type ToEditor } from '@tarry/notepad-editor/bridge';
import { useTr } from '@/i18n';
import { usePorts } from '@/data/provider';
import { pickImage, takePhoto } from '@/native/filePicker';
import { fileToDataUrl, PRINT_ZOOM } from '@/native/noteFiles';
import { prepareNotePicture } from '@/native/notePicture';
import { lightColors } from '@tarry/shared/tokens';
import { useTheme, type Theme } from '@/theme';
import { ListRow, Separator } from '@/ui/primitives';
import { Sheet } from '@/ui/Sheet';
import { useToast } from '@/ui/Toast';
import { PICTURE_ARRIVE_MS, storeNotePicture } from './noteImages';
import { NoteToolbar } from './NoteToolbar';
import { useNoteImageResolver } from './useNoteImages';

export interface NotepadEditorHandle {
  /** The note as an HTML page for A4 paper, or null when the page could not make it. `markdown` has its pictures in it. */
  printPage(markdown: string, title: string): Promise<string | null>;
}

/** The page answers a print request in well under a second; after this long it is not going to. */
const PRINT_WAIT_MS = 20_000;

export interface NotepadEditorProps {
  ref?: Ref<NotepadEditorHandle>;
  /** Only for the test id and the remount: the parent keys this component by the note. */
  noteId: string;
  /** What the editor starts with. Read once, when the page says it is ready. */
  initialContent: string;
  /** The stored text changed on another device and nothing local is waiting to be saved: show it. */
  remoteContent?: string;
  editable: boolean;
  /** Shows where the note is cut into pages when it is printed. */
  pages?: boolean;
  /** The text after the user's edit (the page debounces and flushes on blur and page hide). */
  onChange: (content: string) => void;
  onReady?: () => void;
}

/** The size the PC prints at, so a note comes out the same from both. */
const PRINT_FONT_PX = 15;

/** Paper is white: the light colours, also when the app is dark. */
const PAPER_THEME: EditorTheme = { text: lightColors.text, muted: lightColors.textMuted, accent: lightColors.primary, border: lightColors.borderStrong, codeBg: lightColors.surfaceSunken, fontSize: PRINT_FONT_PX };

const NO_TOOLS: EditorState = { active: [], highlight: null };

/** The page accepts a font size from the app so the note reads like the rest of the text; it never goes below 16. */
function editorTheme(t: Theme): EditorTheme {
  // `surface` is left out on purpose: without it the page is transparent and the screen's own background shows
  // through, so there is no white flash in dark mode while the page loads. `font` is left out too: the app's
  // Pretendard is registered with the native app, which the web content process cannot see.
  return {
    text: t.colors.text,
    muted: t.colors.textMuted,
    accent: t.colors.primary,
    border: t.colors.border,
    codeBg: t.colors.surfaceSunken,
    fontSize: t.type.body.fontSize,
  };
}

/**
 * The live-Markdown editor (a page running in a WebView) behind a small React interface. The page and the app talk
 * through `@tarry/notepad-editor/bridge`: nothing can be injected before the page says `ready`.
 */
export function NotepadEditor({ ref: handle, noteId, initialContent, remoteContent, editable, pages = false, onChange, onReady }: NotepadEditorProps) {
  const t = useTheme();
  const tr = useTr();
  const ref = useRef<ComponentRef<typeof WebView>>(null);
  const [ready, setReady] = useState(false);
  // the page can be reloaded (its process may be killed); the freshest text is what a reload starts from
  const textRef = useRef(initialContent);
  // a change from the page, not yet reported back as `remoteContent`, must not be echoed into the page again
  const sentRef = useRef<string | undefined>(undefined);
  const loadedOnce = useRef(false);
  // the theme the page already has (init carries it), so a switch is sent once and `ready` does not repeat it
  const sentTheme = useRef<EditorTheme | null>(null);

  const send = useCallback((message: ToEditor) => {
    ref.current?.injectJavaScript(toInjectedScript(message));
  }, []);

  const prints = useRef(new Map<string, (html: string | null) => void>());
  const printCount = useRef(0);
  useImperativeHandle(
    handle,
    () => ({
      printPage: (content, title) =>
        new Promise((resolve) => {
          const id = String(++printCount.current);
          const done = (html: string | null) => {
            clearTimeout(timer);
            prints.current.delete(id);
            resolve(html);
          };
          const timer = setTimeout(() => done(null), PRINT_WAIT_MS);
          prints.current.set(id, done);
          send({ type: 'print', id, content, title, theme: PAPER_THEME, zoom: PRINT_ZOOM });
        }),
    }),
    [send],
  );

  // pictures: every request the page makes is answered (null when the picture is not available), unless we are gone
  const images = useNoteImageResolver();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const { storage } = usePorts();
  const toast = useToast();
  const [tools, setTools] = useState<EditorState>(NO_TOOLS);
  const [pictureSheet, setPictureSheet] = useState(false);
  const pictures = useRef(0);

  /** Shown at the caret at once, under a spinner; the note gets its reference when the picture is stored. */
  const addPicture = async (pick: typeof pickImage) => {
    setPictureSheet(false);
    // the sheet leaves before the system's own screen comes (iOS shows one at a time)
    await new Promise((r) => setTimeout(r, 260));
    const picked = await pick();
    if (!picked.ok) return toast.show({ message: picked.error, tone: 'warning' });
    if (!picked.value) return;
    const id = `${noteId}:${++pictures.current}`;
    try {
      const file = await prepareNotePicture(picked.value);
      const url = await fileToDataUrl(file.uri, file.mimeType ?? 'image/jpeg');
      if (mounted.current) send({ type: 'imageStart', id, preview: url });
      const image = await storeNotePicture(storage, file, tr('notepad.imageFolder'));
      if (!mounted.current) return toast.show({ message: tr('notepad.imageLeft'), tone: 'warning' });
      // the page has the bytes already: it must not ask for them back
      send({ type: 'image', src: image.src, url });
      send({ type: 'imageEnd', id, image });
    } catch (e) {
      if (mounted.current) send({ type: 'imageEnd', id, image: null });
      toast.show({ message: tr('notepad.imageFailed', { error: e instanceof Error ? e.message : String(e) }), tone: 'danger' });
    }
  };

  const theme = useMemo(() => editorTheme(t), [t]);
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const editableRef = useRef(editable);
  editableRef.current = editable;
  const placeholder = tr('notepad.placeholder');
  const labels = useMemo(() => ({ togglePlaceholder: tr('notepad.togglePlaceholder'), toggle: tr('notepad.toggle'), pageBreak: tr('notepad.pageBreak'), uploading: tr('notepad.imageUploading'), pictureLoading: tr('notepad.pictureLoading'), pictureMissing: tr('notepad.pictureMissing') }), [tr]);

  const onMessage = useCallback(
    (e: WebViewMessageEvent) => {
      const m = parseFromEditor(e.nativeEvent.data);
      if (!m) return;
      if (m.type === 'ready') {
        sentTheme.current = themeRef.current;
        send({ type: 'init', content: textRef.current, placeholder, editable: editableRef.current, theme: themeRef.current, labels });
        setTools(NO_TOOLS);
        setReady(true);
        // a note with nothing in it yet is there to be written in: caret and keyboard without another tap
        if (textRef.current === '' && editableRef.current) send({ type: 'focus' });
        onReady?.();
      } else if (m.type === 'change') {
        textRef.current = m.content;
        sentRef.current = undefined;
        onChange(m.content);
      } else if (m.type === 'state') {
        setTools({ active: m.active, highlight: m.highlight, canIndent: m.canIndent, canOutdent: m.canOutdent });
      } else if (m.type === 'printed') {
        prints.current.get(m.id)?.(m.html);
      } else if (m.type === 'image') {
        const src = m.src;
        const onWait = (state: PictureWait) => {
          if (mounted.current) send({ type: 'imageWait', src, state });
        };
        void images.resolve(src, PICTURE_ARRIVE_MS, onWait).then((url) => {
          if (mounted.current) send({ type: 'image', src, url });
        });
      }
    },
    [images, labels, onChange, onReady, placeholder, send],
  );

  // dark / light switch while the note is open
  useEffect(() => {
    if (!ready || sentTheme.current === theme) return;
    sentTheme.current = theme;
    send({ type: 'theme', theme });
  }, [ready, theme, send]);

  // a reloaded page says `ready` again and has no lines yet
  useEffect(() => {
    if (!ready || !pages) return;
    send({ type: 'pages', guides: { theme: PAPER_THEME, zoom: PRINT_ZOOM, labels: { page: tr('notepad.pageCut', { n: '{n}' }), total: tr('notepad.pageTotal', { n: '{n}' }) } } });
    return () => send({ type: 'pages', guides: null });
  }, [ready, pages, send, tr]);

  // another device saved this note
  useEffect(() => {
    if (!ready || remoteContent === undefined || remoteContent === sentRef.current) return;
    sentRef.current = remoteContent;
    textRef.current = remoteContent;
    send({ type: 'set', content: remoteContent });
  }, [ready, remoteContent, send]);

  // the web content process was killed (memory pressure): load the page again and start it from the latest text
  const onProcessGone = useCallback(() => {
    setReady(false);
    loadedOnce.current = false;
    ref.current?.reload();
  }, []);

  // The page is the initial document (`about:blank` for html content, or the first request seen) and nothing else.
  const shouldStart = useCallback((req: ShouldStartLoadRequest): boolean => {
    const initial = req.url === 'about:blank' || req.url.startsWith('data:') || !loadedOnce.current;
    loadedOnce.current = true;
    return initial;
  }, []);

  return (
    <View style={styles.fill} testID={`notepad-editor-${noteId}`}>
      <WebView
        ref={ref}
        testID="notepad-webview"
        source={{ html: editorHtml }}
        // `html` content has no origin of its own; without this the page is refused on iOS
        originWhitelist={['*']}
        // required: without a handler the page cannot post its messages
        onMessage={onMessage}
        // the page stays a page: every navigation after the first load is refused, so a tapped link never
        // replaces the editor (and is not opened anywhere either)
        onShouldStartLoadWithRequest={shouldStart}
        // transparent so the screen's background shows while loading (no white flash in dark mode)
        style={styles.web}
        containerStyle={styles.transparent}
        // iOS: let the page raise the keyboard itself (the `focus` message on a new note)
        keyboardDisplayRequiresUserAction={false}
        // iOS: no prev / next / Done bar above the keyboard; this is one field
        hideKeyboardAccessoryView
        // the keyboard is handled by the screen's KeyboardAvoidingView (the web view ends above the keyboard), so the
        // web view must not inset its own scroll view for the keyboard or for the safe area a second time
        removeIosKeyboardObserver
        automaticallyAdjustContentInsets={false}
        contentInsetAdjustmentBehavior="never"
        // iOS: no rubber band at the ends; Android: no overscroll glow
        bounces={false}
        overScrollMode="never"
        // iOS: phone numbers and addresses in a note stay plain text; no link peek on long press
        dataDetectorTypes="none"
        allowsLinkPreview={false}
        // Android: the system font scale must not resize the page (it uses the app's font size)
        textZoom={100}
        // Android: window.open from the page must not open a window
        setSupportMultipleWindows={false}
        onContentProcessDidTerminate={onProcessGone}
        onRenderProcessGone={onProcessGone}
        webviewDebuggingEnabled={__DEV__}
      />
      {ready ? null : (
        <View style={styles.loading} pointerEvents="none" testID="notepad-loading">
          <ActivityIndicator size="small" color={t.colors.primary} />
        </View>
      )}
      {ready && editable ? <NoteToolbar state={tools} onCommand={(name, color) => send({ type: 'command', name, ...(color !== undefined ? { color } : {}) })} onPicture={() => setPictureSheet(true)} /> : null}
      <Sheet visible={pictureSheet} onClose={() => setPictureSheet(false)} title={tr('notepad.toolPicture')}>
        <ListRow icon="images-outline" title={tr('chat.photoLibrary')} onPress={() => void addPicture(pickImage)} testID="note-picture-library" />
        <Separator />
        <ListRow icon="camera-outline" title={tr('chat.takePhoto')} onPress={() => void addPicture(takePhoto)} testID="note-picture-camera" />
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  web: { flex: 1, backgroundColor: 'transparent' },
  transparent: { backgroundColor: 'transparent' },
  loading: { ...StyleSheet.absoluteFill as object, alignItems: 'center', justifyContent: 'center' },
});
