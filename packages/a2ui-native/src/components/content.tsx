import { memo, useMemo, useState, type ReactNode } from 'react';
import { Image as RNImage, Linking, Text, useWindowDimensions, View, type TextStyle } from 'react-native';
import { radius, spacing } from '@tarry/shared/tokens';
import { useDyn, useOpenUrl, useUiState } from '../context.js';
import { hostOf, isHttps, useNow, useResolver } from '../hooks.js';
import { formatDateKo, formatDateTimeKo, formatRelativeKo, displayValue, parseDateLike } from '../format.js';
import { inlinePlainText, parseMarkdown, type Block, type Inline } from '../markdown.js';
import { RenderChild } from '../node.js';
import { monoFont, textStyle, themedStyles, toneColors, sans } from '../theme.js';
import type { NodeProps } from '../types.js';
import { IconGlyph, Touch } from '../ui.js';
import { ICON_LABELS_BY_LANG, useI18n } from '../i18n.js';

const useStyles = themedStyles((t) => ({
  body: textStyle(t, 'body'),
  caption: textStyle(t, 'caption', { color: t.colors.textMuted }),
  label: textStyle(t, 'label', { color: t.colors.textMuted, fontFamily: sans.medium }),
  h1: textStyle(t, 'h1', { fontFamily: sans.bold }),
  h2: textStyle(t, 'h2', { fontFamily: sans.bold }),
  h3: textStyle(t, 'h3', { fontFamily: sans.semibold }),
  h4: textStyle(t, 'h4', { fontFamily: sans.semibold }),
  inlineCode: {
    fontFamily: monoFont,
    fontSize: 13,
    backgroundColor: t.colors.surfaceSunken,
    color: t.colors.text,
  },
  codeBlock: {
    backgroundColor: t.colors.surfaceSunken,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: t.colors.border,
    overflow: 'hidden',
  },
  codeHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    backgroundColor: t.colors.surfaceRaised,
    borderBottomWidth: 1,
    borderBottomColor: t.colors.border,
  },
  // Code wraps inside its box: a long line breaks instead of scrolling sideways.
  codeText: { fontFamily: monoFont, fontSize: 13, lineHeight: 20, color: t.colors.text, padding: spacing.md },
  link: { color: t.colors.primary, textDecorationLine: 'underline' },
  quote: { borderLeftWidth: 3, borderLeftColor: t.colors.borderStrong, paddingLeft: spacing.md, gap: spacing.xs },
  quoteText: textStyle(t, 'body', { fontStyle: 'italic', color: t.colors.textMuted }),
  table: { borderWidth: 1, borderColor: t.colors.border, borderRadius: radius.sm, overflow: 'hidden', maxWidth: '100%' },
  tableHead: { flexDirection: 'row', backgroundColor: t.colors.surfaceSunken },
  tableRow: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: t.colors.border },
  // the same for every row (no content in the basis), so the columns line up
  tableCell: { flexBasis: 0, minWidth: 0, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm },
  tableHeadText: textStyle(t, 'label', { fontFamily: sans.semibold, color: t.colors.textMuted }),
  tableText: textStyle(t, 'label', { color: t.colors.text }),
  tableCard: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, gap: spacing.xs },
  badge: { alignSelf: 'flex-start', paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.full, borderWidth: 1 },
  badgeText: { fontSize: 12, lineHeight: 16, fontFamily: sans.semibold },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    minHeight: 28,
    borderRadius: radius.full,
    backgroundColor: t.colors.surfaceSunken,
    borderWidth: 1,
    borderColor: t.colors.border,
  },
  citation: {
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: t.colors.border,
    backgroundColor: t.colors.surface,
    padding: spacing.md,
    gap: 2,
  },
  kvRow: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md, paddingVertical: spacing.xs },
  kvLabel: textStyle(t, 'label', { color: t.colors.textMuted, flexShrink: 0, maxWidth: '45%' }),
  kvValue: textStyle(t, 'body', { flex: 1, textAlign: 'right' }),
  kvWrap: { borderTopWidth: 1, borderTopColor: t.colors.border },
  empty: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xl, paddingHorizontal: spacing.lg },
  emptyTitle: textStyle(t, 'h4', { fontFamily: sans.semibold, textAlign: 'center' }),
  emptyDesc: textStyle(t, 'body', { color: t.colors.textMuted, textAlign: 'center' }),
  avatar: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  imageBox: { width: '100%', borderRadius: radius.md, overflow: 'hidden', backgroundColor: t.colors.surfaceSunken },
  imageFallback: { alignItems: 'center', justifyContent: 'center', padding: spacing.md },
  kbd: {
    alignSelf: 'flex-start',
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: t.colors.borderStrong,
    backgroundColor: t.colors.surfaceSunken,
  },
}));

// ---- text -----------------------------------------------------------------

export const TextNode = memo(function TextNode({ c }: NodeProps<'Text'>) {
  const { lang } = useI18n();
  const { t, s } = useStyles();
  const text = useDyn<unknown>(c.text);
  const variant = c.variant ?? 'body';
  const style: TextStyle[] = [variant === 'body' ? s.body : variant === 'caption' ? s.caption : s.label];
  if (c.tone && c.tone !== 'neutral') style.push({ color: toneColors(t, c.tone).fg });
  return <Text style={style}>{text == null ? '' : displayValue(text, lang)}</Text>;
});

export const Heading = memo(function Heading({ c }: NodeProps<'Heading'>) {
  const { lang } = useI18n();
  const { s } = useStyles();
  const text = useDyn<unknown>(c.text);
  const style = [s.h1, s.h2, s.h3, s.h4][(c.level ?? 2) - 1];
  return (
    <Text style={style} accessibilityRole="header">
      {text == null ? '' : displayValue(text, lang)}
    </Text>
  );
});

function InlineText({ nodes, onLink }: { nodes: Inline[]; onLink: (url: string) => void }): ReactNode {
  const { s } = useStyles();
  return nodes.map((n, i) => {
    switch (n.t) {
      case 'text':
        return n.text;
      case 'code':
        return (
          <Text key={i} style={s.inlineCode}>
            {` ${n.text} `}
          </Text>
        );
      case 'bold':
        return (
          <Text key={i} style={{ fontFamily: sans.bold }}>
            <InlineText nodes={n.children} onLink={onLink} />
          </Text>
        );
      case 'italic':
        return (
          <Text key={i} style={{ fontStyle: 'italic' }}>
            <InlineText nodes={n.children} onLink={onLink} />
          </Text>
        );
      case 'strike':
        return (
          <Text key={i} style={{ textDecorationLine: 'line-through' }}>
            <InlineText nodes={n.children} onLink={onLink} />
          </Text>
        );
      case 'link':
        return (
          <Text key={i} style={s.link} accessibilityRole="link" onPress={() => onLink(n.url)}>
            <InlineText nodes={n.children} onLink={onLink} />
          </Text>
        );
    }
  });
}

/** iOS otherwise wraps Korean in the middle of a word. */
const HANGUL = { lineBreakStrategyIOS: 'hangul-word' } as const;

/** Rough width of a text in em: Korean and other wide letters count as one, the rest as a bit over half. */
const emWidth = (text: string): number => Math.max(0, ...text.split('\n').map((line) => [...line].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2e7f ? 1 : 0.58), 0)));

/**
 * A Markdown table that never scrolls sideways (a sideways swipe belongs to the screen): the columns share the width
 * by how much is in them and their text wraps. With more columns than fit, each row is a card of "name: value".
 */
function MarkdownTable({ block, onLink }: { block: Extract<Block, { t: 'table' }>; onLink: (url: string) => void }) {
  const { s } = useStyles();
  const { width } = useWindowDimensions();
  const em = s.tableText.fontSize ?? 13;
  // a little under the inside of a chat bubble on the narrowest phone; the box then stretches to the bubble
  const room = width * 0.62;
  const padding = spacing.sm * 2;
  const names = block.head.map(inlinePlainText);
  const natural = block.head.map((_, i) => Math.max(...[block.head, ...block.rows].map((row) => emWidth(inlinePlainText(row[i]!)))) * em + padding);
  const total = natural.reduce((a, b) => a + b, 0);
  if (block.head.length > 3 && total > room && block.rows.length > 0) {
    return (
      <View style={[s.table, { minWidth: room }]}>
        {block.rows.map((row, r) => (
          <View key={r} style={[s.tableCard, r > 0 ? { borderTopWidth: 1, borderTopColor: s.table.borderColor } : null]}>
            {row.map((cell, i) =>
              cell.length === 0 ? null : (
                <Text key={i} {...HANGUL} style={s.tableText}>
                  {names[i] ? <Text style={s.tableHeadText}>{`${names[i]}: `}</Text> : null}
                  <InlineText nodes={cell} onLink={onLink} />
                </Text>
              ),
            )}
          </View>
        ))}
      </View>
    );
  }
  // a long column must not squeeze a short one to a letter per line
  const share = natural.map((n) => Math.max(em * 3 + padding, Math.min(n, room * 0.65)));
  const line = (cells: Inline[][], head: boolean, key?: number) => (
    <View key={key} style={head ? s.tableHead : s.tableRow}>
      {cells.map((cell, i) => (
        <View key={i} style={[s.tableCell, { flexGrow: share[i]! }]}>
          <Text {...HANGUL} style={[head ? s.tableHeadText : s.tableText, { textAlign: block.align[i] ?? 'left' }]} {...(head ? { accessibilityRole: 'header' as const } : {})}>
            <InlineText nodes={cell} onLink={onLink} />
          </Text>
        </View>
      ))}
    </View>
  );
  return (
    // a bubble is as wide as what is in it, and the cells ask for no width of their own
    <View style={[s.table, { minWidth: Math.min(room, total + 2 * em) }]}>
      {line(block.head, true)}
      {block.rows.map((row, r) => line(row, false, r))}
    </View>
  );
}

function MarkdownBlock({ block, onLink }: { block: Block; onLink: (url: string) => void }) {
  const { t, s } = useStyles();
  switch (block.t) {
    case 'heading':
      return (
        <Text {...HANGUL} style={[s.h1, s.h2, s.h3, s.h4][block.level - 1]} accessibilityRole="header">
          <InlineText nodes={block.inlines} onLink={onLink} />
        </Text>
      );
    case 'paragraph':
      return (
        <Text {...HANGUL} style={s.body}>
          <InlineText nodes={block.inlines} onLink={onLink} />
        </Text>
      );
    case 'quote':
      return (
        <View style={s.quote}>
          <Text {...HANGUL} style={s.quoteText}>
            <InlineText nodes={block.inlines} onLink={onLink} />
          </Text>
        </View>
      );
    case 'table':
      return <MarkdownTable block={block} onLink={onLink} />;
    case 'rule':
      return <View style={{ height: 1, backgroundColor: t.colors.border }} />;
    case 'code':
      return (
        <View style={s.codeBlock}>
          <Text style={s.codeText} selectable>
            {block.text}
          </Text>
        </View>
      );
    case 'list':
      return (
        <View style={{ gap: spacing.xs }}>
          {block.items.map((item, i) => (
            // numbers keep a column so 1. to 9. line up; a dot needs none, or it sits far from its text
            <View key={i} style={{ flexDirection: 'row', gap: item.ordered ? spacing.xs : spacing.sm, paddingLeft: item.indent * spacing.lg }}>
              <Text style={item.ordered ? [s.body, { minWidth: 18 }] : s.body}>{item.ordered ? `${item.index}.` : '•'}</Text>
              {/* flexShrink, not flex: 1 (zero basis): a bubble that hugs its content takes its width from this text */}
              <Text {...HANGUL} style={[s.body, { flexShrink: 1 }]}>
                <InlineText nodes={item.inlines} onLink={onLink} />
              </Text>
            </View>
          ))}
        </View>
      );
  }
}

export const Markdown = memo(function Markdown({ c }: NodeProps<'Markdown'>) {
  const raw = useDyn<unknown>(c.content);
  const source = typeof raw === 'string' ? raw : raw == null ? '' : displayValue(raw);
  const openUrl = useOpenUrl(c.id);
  const blocks = useMemo(() => parseMarkdown(source), [source]);
  return (
    <View style={{ gap: spacing.sm }}>
      {blocks.map((b, i) => (
        <MarkdownBlock key={i} block={b} onLink={openUrl} />
      ))}
    </View>
  );
});

/** Safe Markdown for any text, chat bubbles included (outside a surface): links open in the system browser, http(s) only (as on the desktop). */
export const MarkdownText = memo(function MarkdownText({ content, onLink }: { content: string; onLink?: (url: string) => void }) {
  const blocks = useMemo(() => parseMarkdown(content), [content]);
  const open = onLink ?? ((url: string) => void (/^https?:\/\/\S+$/i.test(url) && Linking.openURL(url)));
  return (
    <View style={{ gap: spacing.sm }}>
      {blocks.map((b, i) => (
        <MarkdownBlock key={i} block={b} onLink={open} />
      ))}
    </View>
  );
});

export const Code = memo(function Code({ c }: NodeProps<'Code'>) {
  const { lang } = useI18n();
  const { s } = useStyles();
  const code = useDyn<unknown>(c.code);
  return <Text style={s.inlineCode}>{` ${code == null ? '' : displayValue(code, lang)} `}</Text>;
});

export const CodeBlock = memo(function CodeBlock({ c }: NodeProps<'CodeBlock'>) {
  const { tx, lang } = useI18n();
  const { s } = useStyles();
  const code = useDyn<unknown>(c.code);
  const header = c.filename ?? c.language;
  return (
    <View style={s.codeBlock} accessibilityLabel={tx.codeLabel(header ?? '')}>
      {header ? (
        <View style={s.codeHeader}>
          <Text style={s.caption}>{c.filename ?? ''}</Text>
          {c.language ? <Text style={s.caption}>{c.language}</Text> : null}
        </View>
      ) : null}
      <Text style={s.codeText} selectable>
        {code == null ? '' : displayValue(code, lang)}
      </Text>
    </View>
  );
});

// ---- media ----------------------------------------------------------------

const ASPECT = { '1:1': 1, '4:3': 4 / 3, '16:9': 16 / 9 } as const;

export const Image = memo(function Image({ c }: NodeProps<'Image'>) {
  const { s } = useStyles();
  const [failed, setFailed] = useState(false);
  const ratio = ASPECT[c.aspect ?? '16:9'];
  // GUI-7 / catalog section 11: only https images are ever loaded.
  if (!isHttps(c.src) || failed) {
    return (
      <View style={[s.imageBox, s.imageFallback, { aspectRatio: ratio }]} accessibilityLabel={c.alt} accessible>
        <IconGlyph name="image" size={24} />
        <Text style={s.caption}>{c.alt}</Text>
      </View>
    );
  }
  return (
    <View style={[s.imageBox, { aspectRatio: ratio }]}>
      <RNImage
        source={{ uri: c.src }}
        accessibilityLabel={c.alt}
        accessible
        resizeMode="cover"
        style={{ width: '100%', height: '100%' }}
        onError={() => setFailed(true)}
      />
    </View>
  );
});

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return Array.from(parts[0] as string)[0]?.toUpperCase() ?? '?';
  return ((Array.from(parts[0] as string)[0] ?? '') + (Array.from(parts[1] as string)[0] ?? '')).toUpperCase();
}

function hashIndex(name: string, mod: number): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return h % mod;
}

function AvatarView({ name, src, size }: { name: string; src?: string | undefined; size: number }) {
  const { t, s } = useStyles();
  const [failed, setFailed] = useState(false);
  const bg = t.categorical[hashIndex(name, t.categorical.length)] as string;
  const base = { width: size, height: size, borderRadius: size / 2 };
  if (isHttps(src) && !failed) {
    return (
      <View style={[s.avatar, base]} accessible accessibilityLabel={name}>
        <RNImage source={{ uri: src }} style={base} onError={() => setFailed(true)} />
      </View>
    );
  }
  return (
    <View style={[s.avatar, base, { backgroundColor: bg }]} accessible accessibilityLabel={name}>
      <Text style={{ color: '#FFFFFF', fontFamily: sans.semibold, fontSize: size * 0.4 }}>{initialsOf(name)}</Text>
    </View>
  );
}

export const Avatar = memo(function Avatar({ c }: NodeProps<'Avatar'>) {
  return <AvatarView name={c.name} src={c.src} size={36} />;
});

export const AvatarGroup = memo(function AvatarGroup({ c }: NodeProps<'AvatarGroup'>) {
  const { tx } = useI18n();
  const { t, s } = useStyles();
  const max = c.max ?? 4;
  const shown = c.people.slice(0, max);
  const extra = c.people.length - shown.length;
  const size = 32;
  return (
    <View
      style={{ flexDirection: 'row', alignItems: 'center' }}
      accessible
      accessibilityLabel={tx.participants(c.people.length, c.people.map((p) => p.name).join(', '))}
    >
      {shown.map((p, i) => (
        <View
          key={`${p.name}-${i}`}
          style={{ marginLeft: i === 0 ? 0 : -8, borderRadius: size / 2 + 2, borderWidth: 2, borderColor: t.colors.surface }}
        >
          <AvatarView name={p.name} src={p.src} size={size} />
        </View>
      ))}
      {extra > 0 ? (
        <View
          style={[
            s.avatar,
            { width: size, height: size, borderRadius: size / 2, marginLeft: -8, backgroundColor: t.colors.surfaceSunken, borderWidth: 2, borderColor: t.colors.surface },
          ]}
        >
          <Text style={s.label}>{`+${extra}`}</Text>
        </View>
      ) : null}
    </View>
  );
});

// ---- small elements -----------------------------------------------------------

export const Badge = memo(function Badge({ c }: NodeProps<'Badge'>) {
  const { t, s } = useStyles();
  const tone = toneColors(t, c.tone);
  return (
    <View style={[s.badge, { backgroundColor: tone.bg, borderColor: tone.border }]}>
      <Text style={[s.badgeText, { color: tone.fg }]}>{c.text}</Text>
    </View>
  );
});

export const Chip = memo(function Chip({ c }: NodeProps<'Chip'>) {
  const { tx } = useI18n();
  const { t, s } = useStyles();
  const [removed, setRemoved] = useUiState(c.id, 'removed', false);
  if (removed) return null;
  return (
    <View style={s.chip}>
      {c.icon ? <IconGlyph name={c.icon} size={13} color={t.colors.textMuted} /> : null}
      <Text style={textStyle(t, 'label')}>{c.text}</Text>
      {c.removable ? (
        <Touch onPress={() => setRemoved(true)} label={tx.removeItem(c.text)} hitSlop={10}>
          <IconGlyph name="close" size={12} color={t.colors.textMuted} />
        </Touch>
      ) : null}
    </View>
  );
});

export const Icon = memo(function Icon({ c }: NodeProps<'Icon'>) {
  const { lang } = useI18n();
  const { t } = useStyles();
  return (
    <View accessible accessibilityLabel={ICON_LABELS_BY_LANG[lang][c.name] ?? c.name} accessibilityRole="image">
      <IconGlyph name={c.name} size={20} color={t.colors.text} />
    </View>
  );
});

export const Link = memo(function Link({ c }: NodeProps<'Link'>) {
  const { s } = useStyles();
  const openUrl = useOpenUrl(c.id);
  if (!isHttps(c.url)) return <Text style={s.body}>{c.text}</Text>;
  return (
    <Text style={[s.body, s.link]} accessibilityRole="link" accessibilityHint={hostOf(c.url)} onPress={() => openUrl(c.url)}>
      {c.text}
    </Text>
  );
});

export const Timestamp = memo(function Timestamp({ c }: NodeProps<'Timestamp'>) {
  const { lang } = useI18n();
  const { s } = useStyles();
  const format = c.format ?? 'relative';
  // relative timestamps refresh once a minute; absolute ones never change
  const now = useNow(format === 'relative' ? 60_000 : null);
  const d = parseDateLike(c.value);
  if (!d) return <Text style={s.caption}>{c.value}</Text>;
  const text =
    format === 'relative' ? formatRelativeKo(d, now, lang) : format === 'date' ? formatDateKo(d, now, lang) : formatDateTimeKo(d, now, lang);
  return (
    <Text style={s.caption} accessibilityLabel={formatDateTimeKo(d, now, lang)}>
      {text}
    </Text>
  );
});

export const Quote = memo(function Quote({ c }: NodeProps<'Quote'>) {
  const { s } = useStyles();
  return (
    <View style={s.quote} accessible>
      <Text style={s.quoteText}>{c.text}</Text>
      {c.source ? <Text style={s.caption}>{`— ${c.source}`}</Text> : null}
    </View>
  );
});

export const Citation = memo(function Citation({ c }: NodeProps<'Citation'>) {
  const { tx } = useI18n();
  const { s } = useStyles();
  const openUrl = useOpenUrl(c.id);
  return (
    <Touch
      onPress={() => openUrl(c.url)}
      style={s.citation}
      role="link"
      label={tx.sourceLabel(c.title, hostOf(c.url))}
      disabled={!isHttps(c.url)}
    >
      <Text style={[s.body, { fontFamily: sans.semibold }]} numberOfLines={2}>
        {c.title}
      </Text>
      <Text style={s.caption}>{hostOf(c.url)}</Text>
      {c.snippet ? (
        <Text style={s.caption} numberOfLines={3}>
          {c.snippet}
        </Text>
      ) : null}
    </Touch>
  );
});

export const KeyValue = memo(function KeyValue({ c }: NodeProps<'KeyValue'>) {
  const { lang } = useI18n();
  const { s } = useStyles();
  const resolve = useResolver();
  return (
    <View>
      {c.items.map((item, i) => (
        <View key={`${i}-${item.label}`} style={[s.kvRow, i > 0 ? s.kvWrap : null]} accessible>
          <Text style={s.kvLabel}>{item.label}</Text>
          <Text style={s.kvValue}>{displayValue(resolve(item.value), lang)}</Text>
        </View>
      ))}
    </View>
  );
});

export const EmptyState = memo(function EmptyState({ c, depth }: NodeProps<'EmptyState'>) {
  const { s } = useStyles();
  return (
    <View style={s.empty}>
      <Text style={s.emptyTitle} accessibilityRole="header">
        {c.title}
      </Text>
      {c.description ? <Text style={s.emptyDesc}>{c.description}</Text> : null}
      <RenderChild id={c.action} depth={depth} />
    </View>
  );
});

/** GUI-11: keyboard shortcuts make no sense on a phone; show them as plain text. */
export const Kbd = memo(function Kbd({ c }: NodeProps<'Kbd'>) {
  const { tx } = useI18n();
  const { s } = useStyles();
  const text = c.keys.join(' + ');
  return (
    <View style={s.kbd} accessible accessibilityLabel={tx.shortcutLabel(text)}>
      <Text style={s.label}>{text}</Text>
    </View>
  );
});
