import type { CSSProperties, ReactNode } from 'react';
import { DemoFilm } from './DemoFilm';
import { Marquee } from './Marquee';
import { WorkingDog, type WorkKind } from './WorkingDog';
import { jsonLdString, landingJsonLd } from '@/content/jsonld';
import { DOG_IDS, site, type Platform } from '@/content/site';
import type { Bullet, Copy } from '@/content/types';

const WRAP = 'mx-auto w-full max-w-6xl px-5 sm:px-8';
const H2 = 'font-title text-3xl leading-[1.25] text-balance sm:text-4xl lg:text-[2.75rem]';
const PLATFORMS: Platform[] = ['mac', 'windows', 'ios', 'android'];
/** What each dog in the gallery is busy with, in order. Neighbours never do the same thing. */
const WORK: WorkKind[] = ['search', 'read', 'write', 'think', 'code', 'think', 'write', 'search', 'code', 'read'];
/** The gallery is two rows that pass each other: the first five dogs, then the other five. */
const DOG_ROWS = [DOG_IDS.slice(0, 5), DOG_IDS.slice(5)];

function Dog({ id, alt = '', className = '', eager = false }: { id: string; alt?: string; className?: string; eager?: boolean }) {
  return <img src={`/dogs/${id}.webp`} alt={alt} width={512} height={512} loading={eager ? 'eager' : 'lazy'} decoding="async" className={className} />;
}

/** One reason to use Tarry: the feature, what it lets you do, what that means. */
function Reason({ bullet, className = '', children }: { bullet: Bullet; className?: string; children?: ReactNode }) {
  return (
    <li className={`reveal flex flex-col justify-between gap-8 rounded-3xl p-7 sm:p-9 ${className}`}>
      <div>
        {bullet.tag ? <p className="mb-4 w-fit rounded-full bg-primary-soft px-3 py-1 text-sm font-semibold text-primary-ink">{bullet.tag}</p> : null}
        {bullet.because ? <p className="mb-2 text-sm text-muted">{bullet.because}</p> : null}
        <p className="text-xl font-semibold leading-snug text-balance sm:text-2xl">{bullet.benefit}</p>
        <p className="mt-3 whitespace-pre-line text-primary-ink">{bullet.meaning}</p>
      </div>
      {children}
    </li>
  );
}

/**
 * One saved item, drawn the way its tab shows it: a to-do with its checkbox, a bookmark with its picture,
 * an event with its colour bar. A picture of the result, so screen readers skip it.
 */
function Saved({ kind, sample }: { kind: 'todo' | 'bookmark' | 'calendar'; sample: NonNullable<Bullet['sample']> }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-line bg-bg px-4 py-3" aria-hidden="true">
      {kind === 'todo' ? <span className="size-5 shrink-0 rounded-md border-2 border-line" /> : null}
      {kind === 'bookmark' ? <span className="size-10 shrink-0 rounded-lg bg-primary-soft" /> : null}
      {kind === 'calendar' ? <span className="w-1 shrink-0 self-stretch rounded-full bg-primary" /> : null}
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{sample.name}</span>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
          {sample.detail}
          {sample.badge ? <span className="rounded-full bg-sunken px-2.5 py-0.5 text-xs">{sample.badge}</span> : null}
        </span>
      </span>
    </div>
  );
}

/** The whole landing page in one language. Rendered at `/` (Korean) and `/en` (English). */
export function Landing({ copy }: { copy: Copy }) {
  const home = copy.locale === 'ko' ? '/' : '/en';
  const [one, anywhere, todo, bookmark, calendar] = copy.method.bullets;
  const { operator } = site;
  const [claim, ...rest] = copy.hero.headline.split('\n');

  return (
    <div lang={copy.locale}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdString(landingJsonLd(copy)) }} />
      <header className="sticky top-0 z-10 border-b border-line/70 bg-bg/85 backdrop-blur">
        <div className={`${WRAP} flex h-16 items-center gap-6`}>
          <a href={home} className="flex items-center gap-2">
            <img src="/favicon.png" alt="" width={32} height={32} className="size-8 rounded-xl" />
            <span className="font-title text-2xl leading-none">{site.wordmark}</span>
          </a>
          <nav className="ml-auto hidden items-center gap-7 text-sm text-muted md:flex">
            <a href="#demo" className="hover:text-ink">
              {copy.nav.demo}
            </a>
            <a href="#name" className="hover:text-ink">
              {copy.nav.name}
            </a>
            <a href="#faq" className="hover:text-ink">
              {copy.nav.faq}
            </a>
          </nav>
          <a href={copy.nav.other.href} lang={copy.nav.other.lang} hrefLang={copy.nav.other.lang} className="ml-auto text-sm text-muted hover:text-ink md:ml-0">
            {copy.nav.other.label}
          </a>
          {site.github && (
            <a
              href={site.github}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="GitHub"
              className="-mx-2 flex size-10 items-center justify-center text-muted transition hover:text-ink"
            >
              <svg viewBox="0 0 16 16" width={20} height={20} fill="currentColor" aria-hidden="true">
                <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
              </svg>
            </a>
          )}
          <a
            href="#start"
            className="hidden min-h-10 items-center rounded-full bg-primary px-5 text-sm font-semibold text-on-primary transition hover:bg-primary-hover active:scale-[0.97] sm:flex"
          >
            {copy.nav.cta}
          </a>
        </div>
      </header>

      <main>
        <section className={`${WRAP} grid items-center gap-12 pt-10 pb-20 lg:grid-cols-[1.05fr_0.95fr] lg:gap-14 lg:pt-16 lg:pb-24`}>
          <div>
            {/* Latin letters run wider than Hangul, so the English headline is set smaller to stay on two lines */}
            <h1
              className={`enter font-title leading-[1.25] whitespace-pre-line sm:leading-[1.2] ${
                copy.locale === 'ko' ? 'text-[2rem] sm:text-5xl lg:text-[3.5rem]' : 'text-[1.75rem] sm:text-[2.5rem] lg:text-[2.625rem]'
              }`}
            >
              {/* the first line is the claim, so it gets the pen stroke under it (globals.css, `.stroke`) */}
              <span className="stroke">{claim}</span>
              {'\n'}
              {rest.join('\n')}
            </h1>
            <p className="enter mt-6 max-w-[34rem] text-lg leading-relaxed text-muted" style={{ '--i': 1 } as CSSProperties}>
              {copy.hero.sub}
            </p>
            <div className="enter mt-8 flex flex-wrap items-center gap-3" style={{ '--i': 2 } as CSSProperties}>
              <a
                href="#start"
                className="flex min-h-13 items-center rounded-full bg-primary px-7 text-lg font-semibold text-on-primary transition hover:bg-primary-hover active:scale-[0.97]"
              >
                {copy.nav.cta}
              </a>
              <a href="#demo" className="flex min-h-13 items-center rounded-full border border-line px-6 font-semibold transition hover:border-primary active:scale-[0.97] lg:hidden">
                {copy.hero.secondary}
              </a>
            </div>
            {site.productHunt && (
              <a
                href={site.productHunt.href}
                target="_blank"
                rel="noopener noreferrer"
                className="enter mt-6 inline-block transition hover:opacity-85"
                style={{ '--i': 3 } as CSSProperties}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={site.productHunt.badge} alt={site.productHunt.alt} width={250} height={54} />
              </a>
            )}
          </div>
          <div id="demo" className="enter scroll-mt-24" style={{ '--i': 3 } as CSSProperties}>
            <DemoFilm locale={copy.locale} copy={copy.demo} />
          </div>
        </section>

        <section id="why" className="bg-sunken py-20 lg:py-28">
          <div className={WRAP}>
            <h2 className={`${H2} reveal max-w-3xl`}>{copy.problem.title}</h2>
            <p className="reveal mt-5 max-w-2xl text-lg leading-relaxed text-muted">{copy.problem.body}</p>
            {/* the same request twice: one answer is only words, the other comes with the app's Calendar tab holding the event */}
            <div className="mt-12 grid gap-5 md:grid-cols-2">
              <div className="reveal flex flex-col rounded-3xl border border-dashed border-line p-7 sm:p-9">
                <p className="font-semibold text-muted">{copy.problem.other.label}</p>
                <div className="mt-6 flex flex-1 flex-col gap-3">
                  <p className="max-w-[85%] self-end rounded-2xl rounded-br-md bg-bg px-4 py-2.5 text-muted">{copy.problem.ask}</p>
                  <p className="self-start rounded-2xl rounded-bl-md bg-bg px-4 py-2.5">{copy.problem.other.reply}</p>
                  <p className="flex min-h-24 flex-1 items-center justify-center rounded-2xl border border-dashed border-line px-4 text-center text-sm text-muted">
                    {copy.problem.other.hidden}
                  </p>
                </div>
                <p className="mt-6 text-muted">{copy.problem.other.note}</p>
              </div>
              <div className="reveal lift flex flex-col rounded-3xl border border-line bg-surface p-7 sm:p-9">
                <p className="flex items-center gap-2.5 font-semibold">
                  <Dog id="dog-01" className="size-8 rounded-xl" />
                  {copy.problem.tarry.label}
                </p>
                <div className="mt-6 flex flex-1 flex-col gap-3">
                  <p className="max-w-[85%] self-end rounded-2xl rounded-br-md bg-primary-soft px-4 py-2.5">{copy.problem.ask}</p>
                  <p className="self-start rounded-2xl rounded-bl-md bg-sunken px-4 py-2.5">{copy.problem.tarry.reply}</p>
                  <figure className="mx-auto mt-2 w-full max-w-[22rem] overflow-hidden rounded-2xl border border-line bg-bg">
                    <figcaption className="border-b border-line px-4 py-2 text-xs font-semibold text-primary-ink">{copy.problem.tarry.shot.tab}</figcaption>
                    <img src={`/video/calendar-${copy.locale}.webp`} alt={copy.problem.tarry.shot.alt} width={780} height={1016} loading="lazy" decoding="async" className="w-full" />
                  </figure>
                </div>
                <p className="mt-6 text-primary-ink">{copy.problem.tarry.note}</p>
              </div>
            </div>
          </div>
        </section>

        <section id="how" className={`${WRAP} py-20 lg:py-28`}>
          <h2 className={`${H2} reveal max-w-3xl`}>{copy.method.title}</h2>
          <ul className="mt-12 grid gap-5 lg:grid-cols-6">
            <Reason bullet={one} className="bg-primary-soft lg:col-span-4 lg:flex-row lg:items-end">
              <Dog id="dog-07" className="size-36 shrink-0 self-end rounded-3xl sm:size-44" />
            </Reason>
            <Reason bullet={anywhere} className="border border-line lg:col-span-2" />
            {/* the three tabs where what you ask for ends up, each with one saved item as that tab shows it */}
            {(
              [
                ['todo', todo],
                ['bookmark', bookmark],
                ['calendar', calendar],
              ] as const
            ).map(([kind, bullet]) => (
              <Reason key={kind} bullet={bullet} className="lift border border-line bg-surface lg:col-span-2">
                {bullet.sample ? <Saved kind={kind} sample={bullet.sample} /> : null}
              </Reason>
            ))}
          </ul>
        </section>

        <section id="more" className="bg-sunken py-20 lg:py-28">
          <div className={WRAP}>
            <h2 className={`${H2} reveal max-w-3xl`}>{copy.more.title}</h2>
            <ul className="mt-12 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
              {copy.more.items.map((item) => (
                <li key={item.head} className="reveal lift rounded-3xl border border-line bg-surface p-7 sm:p-8">
                  <p className="text-xl font-semibold leading-snug text-balance">{item.head}</p>
                  <p className="mt-3 leading-relaxed text-muted">{item.body}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="name" className="overflow-hidden border-y border-line py-20 lg:py-28">
          <div className={WRAP}>
            <p className="reveal font-title text-[19vw] leading-none lg:text-[12rem]" aria-hidden="true">
              <span className="text-muted/35">secre</span>
              <span className="text-primary">tary</span>
            </p>
            <h2 className={`${H2} reveal mt-8 max-w-3xl`}>{copy.name.title}</h2>
            <p className="reveal mt-5 max-w-2xl text-lg leading-relaxed whitespace-pre-line">{copy.name.body}</p>
            <p className="reveal mt-3 max-w-2xl leading-relaxed text-muted">{copy.name.aside}</p>
          </div>
        </section>

        <section id="dogs" className="py-20 lg:py-28">
          <div className={WRAP}>
            <h2 className={`${H2} reveal`}>{copy.dogs.title}</h2>
            <p className="reveal mt-5 max-w-2xl text-lg leading-relaxed text-muted">{copy.dogs.body}</p>
          </div>
          {/* two rows passing each other, one to the left and one to the right; every dog is busy with something */}
          <div className="reveal marquee-fade mt-12 flex flex-col gap-8">
            {DOG_ROWS.map((ids, row) => (
              <Marquee key={row} reverse={row === 1} pauseOnHover duration={row === 0 ? 34 : 40}>
                {(clone) =>
                  ids.map((id) => {
                    const i = DOG_IDS.indexOf(id);
                    return (
                      <figure key={id} className="w-32 shrink-0 sm:w-40 lg:w-44">
                        <WorkingDog id={id} kind={WORK[i % WORK.length]!} alt={clone ? '' : (copy.dogs.breeds[i] ?? '')} order={i} className="w-full" />
                        <figcaption className="mt-3 text-center text-sm text-muted" aria-hidden="true">
                          {copy.dogs.breeds[i]}
                        </figcaption>
                      </figure>
                    );
                  })
                }
              </Marquee>
            ))}
          </div>
        </section>

        <section id="faq" className={`${WRAP} grid gap-10 py-20 lg:grid-cols-[1fr_2fr] lg:gap-16 lg:py-28`}>
          <h2 className={`${H2} reveal`}>{copy.faq.title}</h2>
          <div className="border-t border-line">
            {copy.faq.items.map((item) => (
              <details key={item.q} className="group border-b border-line">
                <summary className="flex min-h-16 cursor-pointer items-center justify-between gap-6 py-4">
                  {/* a real heading, so the question and its answer read as a pair to search and answer engines */}
                  <h3 className="text-lg font-semibold">{item.q}</h3>
                  <span className="faq-mark text-2xl leading-none font-normal text-muted transition-transform duration-200" aria-hidden="true">
                    +
                  </span>
                </summary>
                <p className="max-w-2xl pb-6 leading-relaxed text-muted">{item.a}</p>
              </details>
            ))}
          </div>
        </section>

        <section id="start" className={`${WRAP} pb-20 lg:pb-28`}>
          <div className="reveal grid items-center gap-10 rounded-[2rem] bg-primary-soft p-8 sm:p-12 lg:grid-cols-2 lg:p-16">
            <div>
              <Dog id="dog-01" className="size-20 rounded-3xl" />
              <h2 className={`${H2} mt-6`}>{copy.start.title}</h2>
              <p className="mt-4 max-w-md text-lg leading-relaxed text-muted">{copy.start.body}</p>
            </div>
            <div>
              <ul className="grid grid-cols-2 gap-3">
                {PLATFORMS.map((platform) => {
                  const href = site.downloads[platform];
                  return (
                    <li key={platform}>
                      {href ? (
                        <a
                          href={href}
                          className="flex min-h-20 flex-col justify-center rounded-3xl bg-primary px-5 text-on-primary transition hover:bg-primary-hover active:scale-[0.97]"
                        >
                          <span className="text-sm">{copy.start.get}</span>
                          <span className="text-lg font-semibold">{copy.start.platforms[platform]}</span>
                        </a>
                      ) : (
                        <div className="flex min-h-20 flex-col justify-center rounded-3xl border border-line bg-bg px-5">
                          <span className="text-sm text-muted">{copy.start.soon}</span>
                          <span className="text-lg font-semibold">{copy.start.platforms[platform]}</span>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              {site.macIntel && (
                <p className="mt-4 text-sm text-muted">
                  {copy.start.intel}{' '}
                  <a href={site.macIntel} className="font-semibold text-ink underline underline-offset-4 hover:text-primary">
                    {copy.start.intelGet}
                  </a>
                </p>
              )}
              {site.productHunt && (
                <a href={site.productHunt.href} target="_blank" rel="noopener noreferrer" className="mt-6 inline-block transition hover:opacity-85">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={site.productHunt.badge} alt={site.productHunt.alt} width={250} height={54} loading="lazy" />
                </a>
              )}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line py-12 text-sm text-muted">
        <div className={`${WRAP} flex flex-col gap-6 md:flex-row md:items-start md:justify-between`}>
          <div className="flex flex-col gap-1.5">
            <p className="font-title text-xl text-ink">{site.wordmark}</p>
            <p>{operator.name}</p>
            {operator.representative ? (
              <p>
                {copy.footer.representative} {operator.representative}
              </p>
            ) : null}
            {operator.businessNumber ? (
              <p>
                {copy.footer.businessNumber} {operator.businessNumber}
              </p>
            ) : null}
            {operator.mailOrderNumber ? (
              <p>
                {copy.footer.mailOrderNumber} {operator.mailOrderNumber}
              </p>
            ) : null}
            {operator.address ? <p>{operator.address}</p> : null}
            <p>
              {copy.footer.contact}{' '}
              <a href={`mailto:${operator.email}`} className="underline underline-offset-4 hover:text-ink">
                {operator.email}
              </a>
            </p>
          </div>
          <div className="flex flex-col gap-1.5 md:items-end">
            {site.legal.privacy ? (
              <a href={copy.locale === 'en' ? '/en/privacy' : '/privacy'} className="hover:text-ink">
                {copy.footer.privacy}
              </a>
            ) : null}
            {site.legal.terms ? (
              <a href="/terms" className="hover:text-ink">
                {copy.footer.terms}
              </a>
            ) : null}
            <a href={copy.nav.other.href} lang={copy.nav.other.lang} hrefLang={copy.nav.other.lang} className="hover:text-ink">
              {copy.nav.other.label}
            </a>
            <a href="/fonts/TarryTitle-LICENSE.txt" className="hover:text-ink">
              {copy.footer.font}
            </a>
            <p>© 2026 {operator.name}</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
