import type { MetadataRoute } from 'next';
import { site } from '@/content/site';

export const dynamic = 'force-static';

export default function sitemap(): MetadataRoute.Sitemap {
  const languages = { ko: `${site.url}/`, en: `${site.url}/en`, 'x-default': `${site.url}/` };
  const privacy = { ko: `${site.url}/privacy`, en: `${site.url}/en/privacy`, 'x-default': `${site.url}/privacy` };
  return [
    { url: `${site.url}/`, lastModified: site.updated, alternates: { languages } },
    { url: `${site.url}/en`, lastModified: site.updated, alternates: { languages } },
    { url: `${site.url}/privacy`, lastModified: '2026-12-14', alternates: { languages: privacy } },
    { url: `${site.url}/en/privacy`, lastModified: '2026-12-14', alternates: { languages: privacy } },
  ];
}
