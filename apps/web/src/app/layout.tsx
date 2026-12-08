import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import 'pretendard/dist/web/variable/pretendardvariable.css';
import './globals.css';
import { site } from '@/content/site';

export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  icons: { icon: '/favicon.png' },
};

export const viewport: Viewport = { themeColor: '#fbf8f4', colorScheme: 'light' };

/** One document for both languages: Korean is the default, and the English page marks itself with `lang="en"`. */
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
