import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MarkdownText } from '@tarry/a2ui-react';
import { Button, errMessage, Modal, Spinner } from '../../components/ui';
import type { AttachmentRef } from '../../data/ports';
import { useNative, useTarryClient } from '../../data/provider';
import { imageMime } from '../../lib/attachmentLocal';
import { useTheme } from '../../theme/ThemeProvider';
import { decodeText, type PreviewKind } from './previewKind';

// pdf.js is large: it is fetched the first time a PDF is opened, not with the app
const PdfPreview = lazy(() => import('./PdfPreview'));

type Load = { status: 'loading' } | { status: 'ready'; bytes: Uint8Array } | { status: 'error'; message: string };

/** The picture as an address an `<img>` can show; released again when the preview closes. */
function useObjectUrl(bytes: Uint8Array | null, type: string): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!bytes || typeof URL.createObjectURL !== 'function') return;
    const u = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
    setUrl(u);
    return () => {
      setUrl(null);
      URL.revokeObjectURL(u);
    };
  }, [bytes, type]);
  return url;
}

/**
 * A look at a file before anything lands in Downloads: pictures, PDFs, Markdown and plain text.
 * The bytes come the same way a download gets them (this PC's copy first, then the relay).
 * `kind` null: nothing to show for this type, so the dialog says so and offers the download. Nothing is fetched.
 */
export function FilePreview({ name, mime, file, kind, downloading, onDownload, onClose }: { name: string; mime: string | null | undefined; file: AttachmentRef; kind: PreviewKind | null; downloading: boolean; onDownload: () => void; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const client = useTarryClient();
  const native = useNative();
  const { theme } = useTheme();
  const [load, setLoad] = useState<Load>({ status: 'loading' });

  useEffect(() => {
    if (!kind) return;
    let alive = true;
    setLoad({ status: 'loading' });
    client.chat.fetchAttachment(file, { restore: true }).then(
      (f) => alive && setLoad({ status: 'ready', bytes: f.bytes }),
      (e) => alive && setLoad({ status: 'error', message: errMessage(e, t('storage.previewFailed')) }),
    );
    return () => {
      alive = false;
    };
    // one fetch per file: the wording of a failure does not start another
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, file.id, kind]);

  const bytes = load.status === 'ready' ? load.bytes : null;
  const text = useMemo(() => (bytes && (kind === 'text' || kind === 'markdown') ? decodeText(bytes) : null), [bytes, kind]);
  const imageUrl = useObjectUrl(kind === 'image' ? bytes : null, imageMime(name, mime));
  const unreadable = useCallback(() => setLoad({ status: 'error', message: t('storage.previewFailed') }), [t]);
  const wait = (
    <div className="preview-wait" role="status">
      <Spinner size={20} />
      <span className="sr-only">{t('storage.previewLoading')}</span>
    </div>
  );

  return (
    <Modal
      open
      title={name}
      onClose={onClose}
      width={kind === 'image' ? 1040 : kind ? 880 : 480}
      footer={
        <Button icon="download" loading={downloading} onClick={onDownload}>
          {t('storage.menuDownload')}
        </Button>
      }
    >
      {!kind && <p className="preview-none">{t('storage.previewNone')}</p>}
      {kind && load.status === 'loading' && wait}
      {kind && load.status === 'error' && (
        <p className="preview-error" role="alert">
          {load.message}
        </p>
      )}
      {bytes && kind === 'pdf' && (
        <Suspense fallback={wait}>
          <PdfPreview bytes={bytes} onFail={unreadable} />
        </Suspense>
      )}
      {bytes && kind === 'image' && (
        <div className="preview-stage preview-image">{imageUrl ? <img src={imageUrl} alt={name} onError={unreadable} /> : wait}</div>
      )}
      {text && (
        <div className="preview-stage" tabIndex={0} aria-label={t('storage.previewOf', { name })}>
          {kind === 'markdown' ? (
            <div className="preview-md">
              <MarkdownText content={text.text} theme={theme} language={i18n.language === 'en' ? 'en' : 'ko'} onOpenUrl={(url) => void native.openExternal(url)} />
            </div>
          ) : (
            <pre className="preview-text">{text.text}</pre>
          )}
          {text.cut && <p className="preview-note muted">{t('storage.previewTextCut')}</p>}
        </div>
      )}
    </Modal>
  );
}
