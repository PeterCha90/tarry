import type { MetadataRoute } from 'next';
import { site } from '@/content/site';

export const dynamic = 'force-static';

export default function sitemap(): MetadataRoute.Sitemap {
  const languages = { ko: `${site.url}/`, en: `${site.url}/en`, 'x-default': `${site.url}/` };
  return [
    { url: `${site.url}/`, lastModified: site.updated, alternates: { languages } },
    { url: `${site.url}/en`, lastModified: site.updated, alternates: { languages } },
  ];
}
