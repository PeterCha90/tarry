import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Spinner } from '../../components/ui';
// The "legacy" build runs on the older system webviews Tauri still supports; the default one needs a very new browser.
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;

/** Copied next to the app by scripts/pdfjs-assets.mjs. Absolute, because the worker resolves from its own address. */
const assets = (dir: string) => new URL(`pdfjs/${dir}/`, document.baseURI).href;

/** Pages past this are not listed: a preview is for a look, the whole file is one click away. */
export const MAX_PDF_PAGES = 200;
const GAP = 12;

/**
 * One page. It is drawn only while it is near the visible part and its picture is dropped again when it scrolls
 * far away, so a long document costs a few pages of memory, not all of them.
 */
function PdfPage({ doc, n, root, width, firstRatio }: { doc: PDFDocumentProxy; n: number; root: HTMLElement; width: number; firstRatio: number }) {
  const { t } = useTranslation();
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);
  const [ratio, setRatio] = useState(firstRatio);

  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => setNear(entries.some((e) => e.isIntersecting)), { root, rootMargin: '800px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [root]);

  useEffect(() => {
    const cv = canvas.current;
    if (!near || !cv || width <= 0) return;
    let task: RenderTask | null = null;
    let dead = false;
    void doc
      .getPage(n)
      .then((page) => {
        if (dead) return;
        const base = page.getViewport({ scale: 1 });
        setRatio(base.width / base.height);
        // sharp on a dense screen, but never more than double: a page is already millions of pixels
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale: (width / base.width) * dpr });
        cv.width = Math.floor(viewport.width);
        cv.height = Math.floor(viewport.height);
        task = page.render({ canvas: cv, viewport });
        return task.promise;
      })
      // cancelled on the way out, or a page pdf.js cannot draw: the blank sheet stays
      .catch(() => undefined);
    return () => {
      dead = true;
      task?.cancel();
      cv.width = 0;
      cv.height = 0;
    };
  }, [doc, n, near, width]);

  return (
    <div ref={holder} className="preview-pdf-page" style={{ width, height: Math.round(width / ratio) }}>
      <canvas ref={canvas} role="img" aria-label={t('storage.previewPage', { n })} />
    </div>
  );
}

/** A PDF as a column of pages. Loaded on demand (see FilePreview) so pdf.js is not part of the app's first load. */
export default function PdfPreview({ bytes, onFail }: { bytes: Uint8Array; onFail: () => void }) {
  const { t } = useTranslation();
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [doc, setDoc] = useState<{ pdf: PDFDocumentProxy; ratio: number } | null>(null);
  const [width, setWidth] = useState(0);
  const failed = useRef(onFail);
  failed.current = onFail;

  useEffect(() => {
    let dead = false;
    // pdf.js takes the buffer for itself: hand it a copy, the caller still downloads from the original
    const task = getDocument({
      data: bytes.slice(),
      cMapUrl: assets('cmaps'),
      cMapPacked: true,
      standardFontDataUrl: assets('standard_fonts'),
      wasmUrl: assets('wasm'),
      // the app's content policy has no WebAssembly; pdf.js then uses its plain-script decoders
      useWasm: false,
    });
    task.promise
      .then(async (pdf) => {
        const first = (await pdf.getPage(1)).getViewport({ scale: 1 });
        if (!dead) setDoc({ pdf, ratio: first.width / first.height });
      })
      // not a PDF after all, damaged, or locked with a password
      .catch(() => {
        if (!dead) failed.current();
      });
    return () => {
      dead = true;
      void task.destroy();
    };
  }, [bytes]);

  useEffect(() => {
    if (!root) return;
    const fit = () => setWidth(Math.max(0, Math.floor(root.clientWidth - GAP * 2)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(root);
    return () => ro.disconnect();
  }, [root]);

  const shown = doc ? Math.min(doc.pdf.numPages, MAX_PDF_PAGES) : 0;
  return (
    <div ref={setRoot} className="preview-pdf" tabIndex={0} aria-busy={!doc || undefined}>
      {!doc && (
        <div className="preview-wait" role="status">
          <Spinner size={20} />
          <span className="sr-only">{t('storage.previewLoading')}</span>
        </div>
      )}
      {doc && root && width > 0 && Array.from({ length: shown }, (_, i) => <PdfPage key={i + 1} doc={doc.pdf} n={i + 1} root={root} width={width} firstRatio={doc.ratio} />)}
      {doc && doc.pdf.numPages > shown && <p className="preview-note muted">{t('storage.previewPagesCut', { count: shown })}</p>}
    </div>
  );
}
