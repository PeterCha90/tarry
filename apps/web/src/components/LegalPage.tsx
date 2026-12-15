import type { ReactNode } from 'react';
import { site } from '@/content/site';

interface Props {
  locale: 'ko' | 'en';
  children: ReactNode;
}

const TEXT = {
  ko: { home: '/', other: { href: '/en/privacy', label: 'English', lang: 'en' } },
  en: { home: '/en', other: { href: '/privacy', label: '한국어', lang: 'ko' } },
} as const;

/** A plain reading page for legal documents: the wordmark back to the landing page, the text, a link to the other language. */
export function LegalPage({ locale, children }: Props) {
  const t = TEXT[locale];
  return (
    <div className="min-h-[100dvh] bg-bg text-ink">
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between px-5 py-6 sm:px-8">
        <a href={t.home} className="font-title text-2xl">
          {site.wordmark}
        </a>
        <a href={t.other.href} lang={t.other.lang} hrefLang={t.other.lang} className="text-sm text-muted hover:text-ink">
          {t.other.label}
        </a>
      </header>
      <main className="mx-auto w-full max-w-3xl px-5 pb-20 sm:px-8">
        <article className="prose prose-neutral max-w-none prose-h1:text-3xl prose-h2:mt-12 prose-h2:text-xl prose-table:text-sm prose-th:align-top prose-td:align-top prose-a:text-[var(--c-primary-ink)]">
          {children}
        </article>
      </main>
      <footer className="border-t border-line py-8 text-center text-sm text-muted">© 2026 {site.operator.name}</footer>
    </div>
  );
}
