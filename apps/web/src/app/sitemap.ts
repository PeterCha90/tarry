import type { MetadataRoute } from 'next';
import { site } from '@/content/site';

export const dynamic = 'force-static';

export default function sitemap(): MetadataRoute.Sitemap {
  const languages = { ko: `${site.url}/`, en: `${site.url}/en` };
  return [
    { url: `${site.url}/`, alternates: { languages } },
    { url: `${site.url}/en`, alternates: { languages } },
  ];
}
