import type { Metadata } from 'next';
import type { Copy } from './types';

/** Page metadata for the landing page in one language, with links to the other language for search engines. */
export function landingMetadata(copy: Copy): Metadata {
  const path = copy.locale === 'ko' ? '/' : '/en';
  return {
    title: { absolute: copy.meta.title },
    description: copy.meta.description,
    alternates: { canonical: path, languages: { ko: '/', en: '/en', 'x-default': '/' } },
    openGraph: {
      type: 'website',
      url: path,
      siteName: copy.brand,
      title: copy.meta.title,
      description: copy.meta.description,
      locale: copy.locale === 'ko' ? 'ko_KR' : 'en_US',
      alternateLocale: copy.locale === 'ko' ? 'en_US' : 'ko_KR',
      images: [{ url: '/og.png', width: 1200, height: 630, type: 'image/png', alt: copy.meta.title }],
    },
    twitter: { card: 'summary_large_image' },
  };
}
