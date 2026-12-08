import createMDX from '@next/mdx';

/**
 * The site is exported as plain files (`out/`) and served by Cloudflare as static assets.
 * Nothing here needs a server: support payments are in-app purchases in the mobile app.
 */
/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'export',
  pageExtensions: ['ts', 'tsx', 'md', 'mdx'],
  images: { unoptimized: true },
  reactStrictMode: true,
};

// Turbopack takes plugins by name (it cannot receive JavaScript functions)
const withMDX = createMDX({ options: { remarkPlugins: ['remark-gfm'] } });

export default withMDX(nextConfig);
