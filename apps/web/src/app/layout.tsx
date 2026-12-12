import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { preload } from 'react-dom';
// the sliced build: a browser fetches only the slices whose characters the page uses, not the whole 2 MB font
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
import './globals.css';
import { site } from '@/content/site';

const { google, naver, bing } = site.verification;

export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  icons: { icon: '/favicon.png' },
  verification: {
    ...(google ? { google } : {}),
    other: { ...(naver ? { 'naver-site-verification': naver } : {}), ...(bing ? { 'msvalidate.01': bing } : {}) },
  },
};

export const viewport: Viewport = { themeColor: '#fbf8f4', colorScheme: 'light' };

/**
 * One document for both languages. Korean is the default; the build marks the exported English page
 * `lang="en"` afterwards (scripts/set-export-lang.mjs), because an export has a single root layout.
 */
export default function RootLayout({ children }: { children: ReactNode }) {
  // the headline is the first thing painted, so its font is asked for before the stylesheet is read
  preload('/fonts/TarryTitle.woff2', { as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' });
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
