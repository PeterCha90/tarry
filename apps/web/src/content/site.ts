/**
 * Facts about the site that are not copy: who runs it, where the apps can be downloaded, which legal pages exist.
 * A value left `null` (or `false`) is simply not shown, so nothing here has to be invented before launch.
 */
export const site = {
  url: 'https://tarry.here',
  /** The logo text, the same in every language (the Korean page still calls the assistant 태리 in its copy). */
  wordmark: 'Tarry',
  operator: {
    name: "Peter's Place",
    email: 'me@peters.place',
    /** Korean business details for the footer (전자상거래법 표시사항). Fill in before launch. */
    representative: null as string | null,
    businessNumber: null as string | null,
    mailOrderNumber: null as string | null,
    address: null as string | null,
  },
  /** Store or download links. `null` shows the platform as "coming soon". */
  downloads: {
    mac: 'https://relay.tarry.here/releases/pc/Tarry_0.1.18_aarch64.dmg' as string | null,
    windows: 'https://relay.tarry.here/releases/pc/Tarry_0.1.18_x64-setup.exe' as string | null,
    ios: null as string | null,
    android: null as string | null,
  },
  /** The Intel Mac build, offered in one line under the download cards. `null` leaves the line out. */
  macIntel: 'https://relay.tarry.here/releases/pc/Tarry_0.1.18_x86_64.dmg' as string | null,
  /**
   * The Product Hunt launch: the page the badge links to and the badge picture Product Hunt serves (it carries the
   * live vote count). `null` leaves the badge out. The picture's host must stay in `img-src` in `public/_headers`.
   */
  productHunt: {
    href: 'https://www.producthunt.com/products/tarry?embed=true&utm_source=badge-featured&utm_medium=badge&utm_campaign=badge-tarry-2',
    badge: 'https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=1372290&theme=light',
    alt: 'Tarry - A personal assistant that runs the AI on your own PC | Product Hunt',
  } as { href: string; badge: string; alt: string } | null,
  /**
   * The Product Hunt review badge at the top of the page: it opens the form for writing a review. Same rules as
   * `productHunt` above.
   */
  productHuntReview: {
    href: 'https://www.producthunt.com/products/tarry/reviews/new?utm_source=badge-product_review&utm_medium=badge&utm_source=badge-tarry',
    badge: 'https://api.producthunt.com/widgets/embed-image/v1/product_review.svg?product_id=1431493&theme=light',
    alt: 'Tarry - A personal assistant that runs the AI on your own PC | Product Hunt',
  } as { href: string; badge: string; alt: string } | null,
  /** Footer links to the legal pages appear only once the pages exist. */
  legal: { privacy: true, terms: false },
  /**
   * Ownership codes from the search consoles (Google Search Console, Naver Search Advisor, Bing Webmaster Tools).
   * Paste the `content` value of the meta tag each console gives; `null` leaves the tag out.
   */
  verification: { google: null as string | null, naver: null as string | null, bing: null as string | null },
  /** The day the page last changed in a way search engines should notice (sitemap lastmod, demo film date). */
  updated: '2026-12-14',
} as const;

export type Platform = keyof typeof site.downloads;

/** The ten dog pictures in `public/dogs`, in the apps' order. */
export const DOG_IDS = ['dog-01', 'dog-02', 'dog-03', 'dog-04', 'dog-05', 'dog-06', 'dog-07', 'dog-08', 'dog-09', 'dog-10'] as const;
