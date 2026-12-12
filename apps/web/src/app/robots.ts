import type { MetadataRoute } from 'next';
import { site } from '@/content/site';

export const dynamic = 'force-static';

/**
 * Everything may be read by everyone. The crawlers are still named, because some answer engines only
 * trust a rule that names them, and so that opting one out later is a one-word change.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      // search and answer engines: these decide whether Tarry can be found and quoted
      {
        userAgent: ['Googlebot', 'Bingbot', 'Applebot', 'Yeti', 'Daumoa', 'OAI-SearchBot', 'ChatGPT-User', 'Claude-SearchBot', 'Claude-User', 'PerplexityBot', 'Perplexity-User'],
        allow: '/',
      },
      // crawlers that collect text to train models: allowed, change to `disallow: '/'` to opt out
      { userAgent: ['GPTBot', 'ClaudeBot', 'Google-Extended', 'Applebot-Extended', 'CCBot', 'cohere-ai'], allow: '/' },
      { userAgent: '*', allow: '/' },
    ],
    sitemap: `${site.url}/sitemap.xml`,
  };
}
