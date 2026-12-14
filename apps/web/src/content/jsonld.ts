import { site } from './site';
import type { Copy } from './types';

const ORG = `${site.url}/#organization`;
const WEBSITE = `${site.url}/#website`;
const APP = `${site.url}/#app`;

/**
 * What the page says, in the form search and answer engines read (schema.org JSON-LD).
 * Everything comes from the copy and site files, so it cannot say something the visible page does not.
 * The Mac and Windows apps are out, as direct downloads; there is on purpose no price offer, rating, version or release date.
 */
export function landingJsonLd(copy: Copy) {
  const ko = copy.locale === 'ko';
  const pageUrl = ko ? `${site.url}/` : `${site.url}/en`;
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': ORG,
        name: site.operator.name,
        email: site.operator.email,
        logo: { '@type': 'ImageObject', url: `${site.url}/favicon.png`, width: 128, height: 128 },
        brand: { '@type': 'Brand', name: site.wordmark },
        contactPoint: { '@type': 'ContactPoint', contactType: 'customer support', email: site.operator.email },
      },
      { '@type': 'WebSite', '@id': WEBSITE, url: `${site.url}/`, name: site.wordmark, alternateName: '태리', inLanguage: ['ko', 'en'], publisher: { '@id': ORG } },
      {
        '@type': 'WebPage',
        '@id': `${pageUrl}#webpage`,
        url: pageUrl,
        name: copy.meta.title,
        description: copy.meta.description,
        inLanguage: copy.locale,
        dateModified: site.updated,
        isPartOf: { '@id': WEBSITE },
        about: { '@id': APP },
        primaryImageOfPage: { '@type': 'ImageObject', url: `${site.url}/og.png`, width: 1200, height: 630 },
      },
      {
        '@type': 'SoftwareApplication',
        '@id': APP,
        name: site.wordmark,
        alternateName: '태리',
        description: copy.meta.description,
        applicationCategory: 'ProductivityApplication',
        operatingSystem: 'macOS, Windows, iOS, Android',
        isAccessibleForFree: true,
        inLanguage: ['ko', 'en'],
        image: `${site.url}/og.png`,
        url: `${site.url}/`,
        publisher: { '@id': ORG },
      },
      {
        '@type': 'FAQPage',
        '@id': `${pageUrl}#faq`,
        inLanguage: copy.locale,
        mainEntity: copy.faq.items.map((item) => ({ '@type': 'Question', name: item.q, acceptedAnswer: { '@type': 'Answer', text: item.a } })),
      },
      {
        '@type': 'VideoObject',
        '@id': `${pageUrl}#demo`,
        name: ko ? '태리 앱 데모' : 'Tarry app demo',
        description: copy.demo.label,
        inLanguage: copy.locale,
        thumbnailUrl: `${site.url}/video/tarry-${copy.locale}-first.webp`,
        contentUrl: `${site.url}/video/tarry-${copy.locale}.mp4`,
        uploadDate: site.updated,
        publisher: { '@id': ORG },
      },
    ],
  };
}

/** `<` is escaped so no copy text can close the script tag. */
export const jsonLdString = (data: unknown) => JSON.stringify(data).replace(/</g, '\\u003c');
