import { renderPrintHtml, type PageGuideOptions, type PageLabels } from '@tarry/notepad-editor';
import css from '@tarry/notepad-editor/styles.css?inline';
import { lightColors } from '@tarry/shared/tokens';
import fontUrl from 'pretendard/dist/web/variable/woff2/PretendardVariable.woff2?url';
import { toBase64 } from './noteImages';

/** The app's own font, written into the page: the window that prints it loads nothing. */
async function fontCss(): Promise<string> {
  try {
    const res = await fetch(fontUrl);
    if (!res.ok) return '';
    const data = toBase64(new Uint8Array(await res.arrayBuffer()));
    return `@font-face { font-family: 'Pretendard Variable'; font-weight: 45 920; src: url(data:font/woff2;base64,${data}) format('woff2'); }`;
  } catch {
    // the computer's own font does
    return '';
  }
}

/** Paper is white: the light colours, also when the app is dark. */
const PAPER_THEME = {
  text: lightColors.text,
  muted: lightColors.textMuted,
  accent: lightColors.primary,
  border: lightColors.borderStrong,
  codeBg: lightColors.surfaceSunken,
  font: "'Pretendard Variable', system-ui, -apple-system, 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif",
};

/** For the lines that show where `notePage` will be cut into pages. */
export const notePageGuides = (labels: PageLabels): PageGuideOptions => ({ css, theme: PAPER_THEME, labels });

/** The note as a page for A4 paper, always in the light colours. `markdown` has its pictures written into it. */
export async function notePage(markdown: string, title: string): Promise<string> {
  return renderPrintHtml({
    markdown,
    css,
    title,
    fontCss: await fontCss(),
    theme: PAPER_THEME,
  });
}
