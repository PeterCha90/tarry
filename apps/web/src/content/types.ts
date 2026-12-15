import type { Platform } from './site';

/**
 * "Because ___, you can ___. In other words, ___." (feature, benefit, what it means).
 * A card that is a plain statement leaves `because` out; `meaning` may run over two lines ("\n").
 */
export interface Bullet {
  because?: string;
  benefit: string;
  meaning: string;
  /** The app tab this card is about (Todo, Bookmark, Calendar), shown as a label on the card. */
  tag?: string;
  /** One saved item as that tab shows it: its name, the line under it, and a chip (a category, a calendar). */
  sample?: { name: string; detail: string; badge?: string };
}

/**
 * Every visible string of the landing page, in one language.
 * Keys ending in `title` or `headline` are set in the title font: scripts/build-title-font.py reads them
 * to decide which glyphs the web subset carries.
 */
export interface Copy {
  locale: 'ko' | 'en';
  meta: { title: string; description: string };
  brand: string;
  nav: { demo: string; name: string; faq: string; cta: string; other: { label: string; href: string; lang: string } };
  hero: { headline: string; sub: string; secondary: string };
  /** The demo film in the hero. `label` describes it to people who cannot see it; `caption` sits under the phone. */
  demo: { label: string; caption: string };
  /**
   * Other assistants only say "saved"; Tarry shows what was saved. Both panels answer the same request.
   * `shot` is the picture of the app's Calendar tab holding the saved event (public/video/calendar-<locale>.webp).
   */
  problem: {
    title: string;
    body: string;
    ask: string;
    other: { label: string; reply: string; hidden: string; note: string };
    tarry: { label: string; reply: string; shot: { tab: string; alt: string }; note: string };
  };
  /** Cards in order: one assistant, from anywhere, then the Todo, Bookmark and Calendar tabs. */
  method: { title: string; bullets: [Bullet, Bullet, Bullet, Bullet, Bullet] };
  /** What else the app does: small cards after the three tabs. `head` is a card heading in the body font. */
  more: { title: string; items: { head: string; body: string }[] };
  name: { title: string; body: string; aside: string };
  dogs: { title: string; body: string; breeds: string[] };
  faq: { title: string; items: { q: string; a: string }[] };
  start: {
    title: string;
    body: string;
    platforms: Record<Platform, string>;
    get: string;
    soon: string;
    /** The line under the cards for Intel Macs: lead-in, then the link text. */
    intel: string;
    intelGet: string;
  };
  footer: {
    contact: string;
    representative: string;
    businessNumber: string;
    mailOrderNumber: string;
    privacy: string;
    terms: string;
    font: string;
  };
  notFound: { title: string; body: string; home: string };
}
