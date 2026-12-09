import { useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { ComponentOf } from '@tarry/a2ui';
import { useDyn } from '../env.js';
import { formatDate, formatDateTime, formatRelative, parseDate, useNow } from '../format.js';
import { Icon as SvgIcon } from '../icons.js';
import { ExternalLink } from '../external.js';
import { remarkLooseStrong } from '../markdownStrong.js';
import { Node } from '../node.js';
import { themeVars, useResolvedTheme, type ThemeSetting } from '../theme.js';
import {
  UiAvatar,
  UiAvatarGroup,
  UiBadge,
  UiEmptyState,
  UiHeading,
  UiQuote,
} from '../ui.js';
import { dictionaries, useI18n, useLanguage, type Language } from '../i18n.js';

const str = (v: unknown): string => (v === undefined || v === null ? '' : String(v));

export function Text({ c }: { c: ComponentOf<'Text'> }) {
  const text = str(useDyn(c.text));
  return <span className={`a2-text a2-text-${c.variant ?? 'body'} a2-tone-${c.tone ?? 'default'}`}>{text}</span>;
}

export function Heading({ c }: { c: ComponentOf<'Heading'> }) {
  const text = str(useDyn(c.text));
  return <UiHeading level={(c.level ?? 2) as 1 | 2 | 3 | 4}>{text}</UiHeading>;
}

/** Elements Markdown may render. Raw HTML is never parsed, and images are not allowed (no free external loads). */
const MD_DISALLOWED = ['img', 'iframe', 'script', 'style', 'object', 'embed'];

/**
 * Safe Markdown for any text (A2UI surfaces and chat bubbles): GFM, no raw HTML, no images,
 * http(s) links only. Bold directly followed by a Korean particle ("**80%**로") is bold too (remarkLooseStrong). `onOpenUrl` opens links outside a surface (e.g. the desktop shell's browser);
 * inside a surface links go through the surface's `open.url` action instead.
 */
const MD_INLINE = ['strong', 'em', 'del', 'code'];

/**
 * A Markdown text as running text for a one- or two-line preview (the quote of a bubble): emphasis and code are
 * drawn, every block is unwrapped into the line, links are only their text. It renders no element of its own.
 */
export function MarkdownInline({ content }: { content: string }) {
  return (
    <Markdown remarkPlugins={[remarkGfm, remarkLooseStrong]} allowedElements={MD_INLINE} unwrapDisallowed>
      {content}
    </Markdown>
  );
}

export function MarkdownText({ content, onOpenUrl, theme, language }: { content: string; onOpenUrl?: (url: string) => void; theme?: ThemeSetting; language?: Language }) {
  const ctxLang = useLanguage();
  const tx = dictionaries[language ?? ctxLang];
  // outside a surface nothing sets the --a2-* variables: pass `theme` to bring them along
  const resolved = useResolvedTheme(theme ?? 'system');
  return (
    <div className="a2-markdown" style={theme ? themeVars(resolved) : undefined}>
      <Markdown
        remarkPlugins={[remarkGfm, remarkLooseStrong]}
        disallowedElements={MD_DISALLOWED}
        unwrapDisallowed
        components={{
          a: ({ href, children }) => {
            if (!href || !/^https?:\/\//i.test(href)) return <span>{children}</span>;
            if (!onOpenUrl) return <ExternalLink url={href}>{children}</ExternalLink>;
            return (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer nofollow"
                onClick={(e) => {
                  e.preventDefault();
                  onOpenUrl(href);
                }}
              >
                {children}
              </a>
            );
          },
          table: ({ children }) => (
            <div className="a2-table-wrap" tabIndex={0} role="region" aria-label={tx.table}>
              <table className="a2-table">{children}</table>
            </div>
          ),
        }}
      >
        {content}
      </Markdown>
    </div>
  );
}

export function Markdown_({ c }: { c: ComponentOf<'Markdown'> }) {
  return <MarkdownText content={str(useDyn(c.content))} />;
}

export function Code({ c }: { c: ComponentOf<'Code'> }) {
  return <code className="a2-code">{str(useDyn(c.code))}</code>;
}

export function CodeBlock({ c }: { c: ComponentOf<'CodeBlock'> }) {
  const { tx } = useI18n();
  const code = str(useDyn(c.code));
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable: nothing to do */
    }
  };
  return (
    <figure className="a2-codeblock">
      <figcaption className="a2-codeblock-head">
        <span className="a2-mono a2-caption">{c.filename ?? c.language ?? tx.code}</span>
        <button type="button" className="a2-link-btn" onClick={copy} aria-label={tx.copyCode}>
          {copied ? tx.copied : tx.copy}
        </button>
      </figcaption>
      <pre tabIndex={0}>
        <code {...(c.language ? { 'data-language': c.language } : {})}>{code}</code>
      </pre>
    </figure>
  );
}

export function Image({ c }: { c: ComponentOf<'Image'> }) {
  const { tx } = useI18n();
  const [failed, setFailed] = useState(false);
  const aspect = (c.aspect ?? '16:9').replace(':', ' / ');
  if (failed) {
    return (
      <span className="a2-fallback" role="img" aria-label={c.alt}>
        {tx.imageFailed}: {c.alt}
      </span>
    );
  }
  return (
    <div className="a2-image" style={{ aspectRatio: aspect }}>
      <img src={c.src} alt={c.alt} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
    </div>
  );
}

export function Avatar({ c }: { c: ComponentOf<'Avatar'> }) {
  return <UiAvatar name={c.name} src={c.src} />;
}

export function AvatarGroup({ c }: { c: ComponentOf<'AvatarGroup'> }) {
  const { tx } = useI18n();
  const max = c.max ?? 4;
  const extra = c.people.length - max;
  return (
    <div className="a2-row a2-gap-sm a2-align-center" role="group" aria-label={tx.peopleCount(c.people.length)}>
      <UiAvatarGroup people={c.people} max={max} />
      {extra > 0 && <span className="a2-caption a2-muted">+{extra}</span>}
    </div>
  );
}

export function Badge({ c }: { c: ComponentOf<'Badge'> }) {
  return <UiBadge text={c.text} tone={c.tone ?? 'neutral'} />;
}

export function Chip({ c }: { c: ComponentOf<'Chip'> }) {
  const { tx } = useI18n();
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;
  return (
    <span className="a2-chip">
      {c.icon && <SvgIcon name={c.icon} size={14} />}
      <span>{c.text}</span>
      {c.removable && (
        <button type="button" className="a2-chip-x" aria-label={tx.removeItem(c.text)} onClick={() => setHidden(true)}>
          <SvgIcon name="close" size={12} />
        </button>
      )}
    </span>
  );
}

export function Icon({ c }: { c: ComponentOf<'Icon'> }) {
  return <SvgIcon name={c.name} size={20} />;
}

export function Link({ c }: { c: ComponentOf<'Link'> }) {
  return (
    <ExternalLink url={c.url} className="a2-link">
      {c.text}
    </ExternalLink>
  );
}

export function Timestamp({ c }: { c: ComponentOf<'Timestamp'> }) {
  const { lang } = useI18n();
  const now = useNow(30_000);
  const d = parseDate(c.value);
  if (!d) return <span className="a2-muted">{c.value}</span>;
  const format = c.format ?? 'relative';
  const text = format === 'relative' ? formatRelative(d, now, lang) : format === 'date' ? formatDate(d, lang) : formatDateTime(d, lang);
  return (
    <time className="a2-text a2-text-caption a2-muted" dateTime={d.toISOString()} title={formatDateTime(d, lang)}>
      {text}
    </time>
  );
}

export function Quote({ c }: { c: ComponentOf<'Quote'> }) {
  return <UiQuote text={c.text} source={c.source} />;
}

export function Citation({ c }: { c: ComponentOf<'Citation'> }) {
  let host = '';
  try {
    host = new URL(c.url).hostname;
  } catch {
    /* validated https url; keep host empty */
  }
  return (
    <ExternalLink url={c.url} className="a2-citation">
      <span className="a2-citation-title">{c.title}</span>
      {host && <span className="a2-caption a2-muted">{host}</span>}
      {c.snippet && <span className="a2-caption a2-citation-snippet">{c.snippet}</span>}
    </ExternalLink>
  );
}

function KvValue({ value }: { value: unknown }) {
  const v = useDyn(value);
  return <>{str(v)}</>;
}

export function KeyValue({ c }: { c: ComponentOf<'KeyValue'> }) {
  return (
    <dl className="a2-kv">
      {c.items.map((it, i) => (
        <div key={i} className="a2-kv-row">
          <dt className="a2-muted">{it.label}</dt>
          <dd>
            <KvValue value={it.value} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function EmptyState({ c }: { c: ComponentOf<'EmptyState'> }) {
  return <UiEmptyState title={c.title} description={c.description} action={c.action ? <Node id={c.action} /> : undefined} />;
}

export function Kbd({ c }: { c: ComponentOf<'Kbd'> }) {
  return (
    <span className="a2-kbd-group">
      {c.keys.map((k, i) => (
        <span key={i}>
          <kbd className="a2-kbd">{k}</kbd>
          {i < c.keys.length - 1 && <span aria-hidden="true"> + </span>}
        </span>
      ))}
    </span>
  );
}
