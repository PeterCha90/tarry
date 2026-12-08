import { memo, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Image as RNImage, Text, TextInput as RNTextInput, View } from 'react-native';
import {
  DEFAULT_REMINDER_OFFSETS_MIN,
  MAX_REMINDERS_PER_ITEM,
  canAddReminder,
  offsetFromInput,
  type OffsetUnit,
} from '@tarry/shared';
import type { Bookmark, CalendarEvent, Todo } from '@tarry/shared';
import { radius, spacing } from '@tarry/shared/tokens';
import { monthGrid, parseMonth } from '../calendar.js';
import { makeAction, useAction, useBind, useProviderRead, useRenderer, useUiState } from '../context.js';
import {
  weekdayLabels,
  addDays,
  formatBytes,
  formatDateKo,
  formatTimeKo,
  isSameDay,
  parseIsoDate,
  startOfDay,
  toIsoDate,
  toLocalIso,
} from '../format.js';
import { hostOf, isHttps, useNow } from '../hooks.js';
import { dueTone, eventTimeLabel, eventsOnDay, filterBookmarks, filterTodos, overlaps, type TodoFilter } from '../logic.js';
import { textStyle, themedStyles, toneColors, sans } from '../theme.js';
import type { NodeProps, TarryDataProvider } from '../types.js';
import { IconGlyph, Touch } from '../ui.js';
import { DatePickerSheet } from './DatePickerSheet.js';
import { dictionaries, durationLabel, offsetLabel, remainingLabel, useI18n, type Dict, type Language } from '../i18n.js';

const useStyles = themedStyles((t) => ({
  card: {
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: t.colors.border,
    backgroundColor: t.colors.surface,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  title: textStyle(t, 'body', { fontFamily: sans.semibold }),
  body: textStyle(t, 'body'),
  muted: textStyle(t, 'label', { color: t.colors.textMuted }),
  caption: textStyle(t, 'caption', { color: t.colors.textMuted }),
  input: {
    ...textStyle(t, 'body'),
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: t.colors.borderStrong,
    backgroundColor: t.colors.surface,
  },
  btn: { minHeight: 44, paddingHorizontal: spacing.lg, borderRadius: radius.md, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  btnText: textStyle(t, 'body', { fontFamily: sans.semibold }),
  chip: {
    minHeight: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: t.colors.border,
    backgroundColor: t.colors.surfaceSunken,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
  },
  chipText: textStyle(t, 'label'),
  dayHeader: textStyle(t, 'label', { fontFamily: sans.bold, color: t.colors.textMuted, paddingTop: spacing.xs }),
  eventRow: { flexDirection: 'row', gap: spacing.md, paddingVertical: spacing.xs },
  eventBar: { width: 3, borderRadius: 2, backgroundColor: t.colors.primary },
  thumb: { width: 64, height: 64, borderRadius: radius.sm, backgroundColor: t.colors.surfaceSunken },
  calCell: { flex: 1, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: radius.full },
}));

// ---------------------------------------------------------------------------
// Shared bits
// ---------------------------------------------------------------------------

function CardShell({ children, onPress, label }: { children: ReactNode; onPress?: () => void; label?: string }) {
  const { s } = useStyles();
  if (onPress) {
    return (
      <Touch onPress={onPress} label={label} style={s.card}>
        {children}
      </Touch>
    );
  }
  return <View style={s.card}>{children}</View>;
}

function Notice({ text }: { text: string }) {
  const { s } = useStyles();
  return (
    <View style={s.card}>
      <Text style={s.muted}>{text}</Text>
    </View>
  );
}

function LoadingBar() {
  const { tx } = useI18n();
  const { t, s } = useStyles();
  return (
    <View style={s.card} accessibilityLabel={tx.loading} accessibilityRole="progressbar">
      <View style={{ height: 14, borderRadius: 7, width: '70%', backgroundColor: t.colors.surfaceSunken }} />
      <View style={{ height: 14, borderRadius: 7, width: '45%', backgroundColor: t.colors.surfaceSunken }} />
    </View>
  );
}

type Entity<T> = { state: 'ready'; value: T } | { state: 'loading' } | { state: 'missing' } | { state: 'unavailable' };

/** Read one entity: `undefined` = still loading, `null` = does not exist. */
function useEntity<T>(read: (p: TarryDataProvider) => T | null | undefined, deps: readonly unknown[]): Entity<T> {
  const { provider } = useRenderer();
  const value = useProviderRead(read, deps);
  if (!provider) return { state: 'unavailable' };
  if (value === undefined) return { state: 'loading' };
  if (value === null) return { state: 'missing' };
  return { state: 'ready', value };
}

function EntityGate<T>({ entity, noun, children }: { entity: Entity<T>; noun: string; children: (v: T) => ReactNode }) {
  const { tx } = useI18n();
  if (entity.state === 'ready') return <>{children(entity.value)}</>;
  if (entity.state === 'loading') return <LoadingBar />;
  if (entity.state === 'unavailable') return <Notice text={tx.entityUnavailable(noun)} />;
  return <Notice text={tx.entityMissing(noun)} />;
}

function dueLabel(todo: Todo, now: Date, lang: Language): string {
  if (!todo.due_at) return dictionaries[lang].noDue;
  const d = new Date(todo.due_at);
  const abs = `${formatDateKo(d, now, lang)} ${formatTimeKo(d, lang)}`;
  return todo.done ? abs : `${abs} · ${remainingLabel(d.getTime() - now.getTime(), 'due', lang)}`;
}

/** Keeps the time of day of the old due date; new dates default to 18:00. */
export function withDate(isoDate: string, previousDue: string | null): string {
  const date = parseIsoDate(isoDate) as Date;
  const prev = previousDue ? new Date(previousDue) : null;
  date.setHours(prev ? prev.getHours() : 18, prev ? prev.getMinutes() : 0, 0, 0);
  return toLocalIso(date);
}

// ---------------------------------------------------------------------------
// Todo
// ---------------------------------------------------------------------------

function TodoItem({ todo, componentId, compact }: { todo: Todo; componentId: string; compact?: boolean }) {
  const { tx, lang } = useI18n();
  const { t, s } = useStyles();
  const run = useAction(componentId);
  const { provider } = useRenderer();
  const now = useNow(60_000);
  const [optimistic, setOptimistic] = useState<boolean | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  // the optimistic value is dropped as soon as real data arrives
  useEffect(() => setOptimistic(null), [todo.done]);
  const done = optimistic ?? todo.done;
  const tone = toneColors(t, dueTone({ ...todo, done }, now));
  const categoryName = todo.category_id ? provider?.getCategoryName?.('todo', todo.category_id) : undefined;
  const canEditDue = !!provider?.updateTodoDue;

  const toggle = async () => {
    setOptimistic(!done);
    try {
      await run(makeAction('todo.toggle', { todoId: todo.id }));
    } catch {
      setOptimistic(null);
    }
  };
  return (
    <View style={[compact ? { paddingVertical: spacing.xs } : s.card, s.row, { alignItems: 'flex-start' }]}>
      <Touch role="checkbox" checked={done} label={tx.todoDoneLabel(todo.title)} onPress={() => void toggle()} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginLeft: -8, marginTop: -8 }}>
        <View
          style={{
            width: 24,
            height: 24,
            borderRadius: 12,
            borderWidth: 2,
            borderColor: done ? t.colors.primary : t.colors.borderStrong,
            backgroundColor: done ? t.colors.primary : 'transparent',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {done ? <IconGlyph name="check" size={14} color={t.colors.primaryText} /> : null}
        </View>
      </Touch>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[s.body, done ? { textDecorationLine: 'line-through', color: t.colors.textMuted } : null]}>{todo.title}</Text>
        <View style={[s.row, { flexWrap: 'wrap' }]}>
          {categoryName ? <Text style={s.caption}>{categoryName}</Text> : null}
          {canEditDue ? (
            <Touch onPress={() => setPickerOpen(true)} label={tx.editDueLabel(dueLabel(todo, now, lang))} hitSlop={8}>
              <Text style={[s.caption, { color: tone.fg }]}>{dueLabel({ ...todo, done }, now, lang)}</Text>
            </Touch>
          ) : (
            <Text style={[s.caption, { color: tone.fg }]}>{dueLabel({ ...todo, done }, now, lang)}</Text>
          )}
        </View>
      </View>
      {canEditDue ? (
        <DatePickerSheet
          visible={pickerOpen}
          value={todo.due_at ? toIsoDate(new Date(todo.due_at)) : undefined}
          title={tx.editDue}
          onClose={() => setPickerOpen(false)}
          onPick={(d) => {
            setPickerOpen(false);
            void provider?.updateTodoDue?.(todo.id, withDate(d, todo.due_at));
          }}
          onClear={() => {
            setPickerOpen(false);
            void provider?.updateTodoDue?.(todo.id, null);
          }}
        />
      ) : null}
    </View>
  );
}

export const TodoCard = memo(function TodoCard({ c }: NodeProps<'TodoCard'>) {
  const { tx } = useI18n();
  const entity = useEntity((p) => p.getTodo(c.todoId), [c.todoId]);
  return (
    <EntityGate entity={entity} noun={tx.nounTodo}>
      {(todo) => <TodoItem todo={todo} componentId={c.id} />}
    </EntityGate>
  );
});

const FILTER_TITLE = { today: 'filterToday', overdue: 'filterOverdue', week: 'filterWeek', all: 'filterAll' } as const satisfies Record<TodoFilter, keyof Dict>;

export const TodoList = memo(function TodoList({ c }: NodeProps<'TodoList'>) {
  const { tx } = useI18n();
  const { s } = useStyles();
  const { provider } = useRenderer();
  const now = useNow(60_000);
  const todos = useProviderRead((p) => p.listTodos?.(c.categoryId ? { categoryId: c.categoryId } : {}), [c.categoryId]);
  const filter = c.filter ?? 'all';
  const shown = useMemo(() => (todos ? filterTodos(todos, filter, now, c.limit) : []), [todos, filter, now, c.limit]);
  if (!provider?.listTodos) return <Notice text={tx.todoListUnavailable} />;
  if (!todos) return <LoadingBar />;
  return (
    <View style={s.card}>
      <Text style={s.title} accessibilityRole="header">{tx.listTitleCount(tx[FILTER_TITLE[filter]], shown.length)}</Text>
      {shown.length === 0 ? <Text style={s.muted}>{tx.todoNone}</Text> : null}
      {shown.map((todo) => (
        <TodoItem key={todo.id} todo={todo} componentId={c.id} compact />
      ))}
    </View>
  );
});

export const TodoQuickAdd = memo(function TodoQuickAdd({ c }: NodeProps<'TodoQuickAdd'>) {
  const { tx, lang } = useI18n();
  const { t, s } = useStyles();
  const run = useAction(c.id);
  const { provider } = useRenderer();
  const [title, setTitle] = useState(c.title ?? '');
  const [dueAt, setDueAt] = useState<string | undefined>(c.dueAt);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [state, setState] = useUiState(c.id, 'added', 'idle' as 'idle' | 'sending' | 'added' | 'error');
  const categoryName = c.categoryId ? provider?.getCategoryName?.('todo', c.categoryId) : undefined;
  const due = dueAt ? new Date(dueAt) : null;
  const add = async () => {
    const trimmed = title.trim();
    if (!trimmed) return;
    setState('sending');
    const ctx: Record<string, string> = { title: trimmed };
    if (c.categoryId) ctx.categoryId = c.categoryId;
    if (dueAt) ctx.dueAt = dueAt;
    try {
      await run(makeAction('todo.create', ctx));
      setState('added');
    } catch {
      setState('error');
    }
  };
  if (state === 'added') {
    return (
      <View style={s.card} accessibilityLiveRegion="polite">
        <View style={s.row}>
          <IconGlyph name="success" size={16} color={t.tones.success.solid} />
          <Text style={s.body}>{tx.todoAdded(title.trim())}</Text>
        </View>
      </View>
    );
  }
  return (
    <View style={s.card}>
      <Text style={s.muted}>{tx.todoAskAdd}</Text>
      <RNTextInput style={s.input} value={title} onChangeText={setTitle} placeholder={tx.todoTitlePlaceholder} placeholderTextColor={t.colors.textMuted} accessibilityLabel={tx.todoTitlePlaceholder} />
      <View style={[s.row, { flexWrap: 'wrap' }]}>
        <Touch onPress={() => setPickerOpen(true)} label={due ? tx.dueWith(formatDateKo(due, undefined, lang)) : tx.pickDue} style={s.chip}>
          <IconGlyph name="calendar" size={13} color={t.colors.textMuted} />
          <Text style={s.chipText}>{due ? formatDateKo(due, undefined, lang) : tx.noDueChip}</Text>
        </Touch>
        {categoryName ? (
          <View style={s.chip}>
            <Text style={s.chipText}>{categoryName}</Text>
          </View>
        ) : null}
      </View>
      {state === 'error' ? <Text style={[s.caption, { color: t.tones.danger.fg }]}>{tx.addFailed}</Text> : null}
      <Touch
        onPress={() => void add()}
        disabled={title.trim() === '' || state === 'sending'}
        label={tx.addTodo}
        style={[s.btn, { backgroundColor: t.colors.primary, borderColor: t.colors.primary }]}
      >
        <Text style={[s.btnText, { color: t.colors.primaryText }]}>{tx.add}</Text>
      </Touch>
      <DatePickerSheet
        visible={pickerOpen}
        value={due ? toIsoDate(due) : undefined}
        title={tx.dueTitle}
        onClose={() => setPickerOpen(false)}
        onPick={(d) => {
          setDueAt(withDate(d, dueAt ?? null));
          setPickerOpen(false);
        }}
        onClear={() => {
          setDueAt(undefined);
          setPickerOpen(false);
        }}
      />
    </View>
  );
});

// ---------------------------------------------------------------------------
// Bookmarks
// ---------------------------------------------------------------------------

function BookmarkItem({ bookmark, componentId, compact }: { bookmark: Bookmark; componentId: string; compact?: boolean }) {
  const { tx } = useI18n();
  const { t, s } = useStyles();
  const run = useAction(componentId);
  const { provider } = useRenderer();
  const [optimisticRead, setOptimisticRead] = useState<boolean | null>(null);
  useEffect(() => setOptimisticRead(null), [bookmark.is_read]);
  const read = optimisticRead ?? bookmark.is_read;
  const categoryName = bookmark.category_id ? provider?.getCategoryName?.('bookmark', bookmark.category_id) : undefined;
  const title = bookmark.title?.trim() || hostOf(bookmark.url);
  const open = () => void run(makeAction('open.url', { url: bookmark.url }));
  const markRead = async () => {
    setOptimisticRead(true);
    try {
      await run(makeAction('bookmark.markRead', { bookmarkId: bookmark.id }));
    } catch {
      setOptimisticRead(null);
    }
  };
  return (
    <View style={[compact ? { paddingVertical: spacing.xs } : s.card, { gap: spacing.sm }]}>
      <Touch onPress={open} label={tx.bookmarkLabel(title, hostOf(bookmark.url), read)} role="link" style={[s.row, { alignItems: 'flex-start' }]}>
        {isHttps(bookmark.thumbnail) ? <RNImage source={{ uri: bookmark.thumbnail }} style={s.thumb} accessibilityIgnoresInvertColors /> : null}
        <View style={{ flex: 1, gap: 2 }}>
          <View style={s.row}>
            {!read ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: t.colors.primary }} /> : null}
            <Text style={[s.title, { flex: 1 }, read ? { color: t.colors.textMuted } : null]} numberOfLines={2}>
              {title}
            </Text>
          </View>
          <Text style={s.caption} numberOfLines={1}>
            {[hostOf(bookmark.url), categoryName].filter(Boolean).join(' · ')}
          </Text>
          {bookmark.description && !compact ? (
            <Text style={s.muted} numberOfLines={2}>
              {bookmark.description}
            </Text>
          ) : null}
        </View>
      </Touch>
      {!read ? (
        <Touch onPress={() => void markRead()} label={tx.markReadLabel(title)} style={[s.chip, { alignSelf: 'flex-start' }]}>
          <IconGlyph name="check" size={12} color={t.colors.textMuted} />
          <Text style={s.chipText}>{tx.markRead}</Text>
        </Touch>
      ) : null}
    </View>
  );
}

export const BookmarkCard = memo(function BookmarkCard({ c }: NodeProps<'BookmarkCard'>) {
  const { tx } = useI18n();
  const entity = useEntity((p) => p.getBookmark(c.bookmarkId), [c.bookmarkId]);
  return (
    <EntityGate entity={entity} noun={tx.nounBookmark}>
      {(b) => <BookmarkItem bookmark={b} componentId={c.id} />}
    </EntityGate>
  );
});

export const BookmarkList = memo(function BookmarkList({ c }: NodeProps<'BookmarkList'>) {
  const { tx } = useI18n();
  const { s } = useStyles();
  const { provider } = useRenderer();
  const list = useProviderRead((p) => p.listBookmarks?.(c.categoryId ? { categoryId: c.categoryId } : {}), [c.categoryId]);
  const shown = useMemo(() => (list ? filterBookmarks(list, c.unreadOnly, c.limit) : []), [list, c.unreadOnly, c.limit]);
  if (!provider?.listBookmarks) return <Notice text={tx.bookmarkListUnavailable} />;
  if (!list) return <LoadingBar />;
  return (
    <View style={s.card}>
      <Text style={s.title} accessibilityRole="header">{tx.listTitleCount(c.unreadOnly ? tx.unreadBookmarks : tx.bookmarks, shown.length)}</Text>
      {shown.length === 0 ? <Text style={s.muted}>{tx.bookmarkNone}</Text> : null}
      {shown.map((b) => (
        <BookmarkItem key={b.id} bookmark={b} componentId={c.id} compact />
      ))}
    </View>
  );
});

export const LinkPreview = memo(function LinkPreview({ c }: NodeProps<'LinkPreview'>) {
  const { s } = useStyles();
  const run = useAction(c.id);
  const info = useProviderRead((p) => p.getLinkPreview?.(c.url), [c.url]);
  const title = info?.title?.trim() || hostOf(c.url);
  return (
    <Touch onPress={() => void run(makeAction('open.url', { url: c.url }))} role="link" label={`${title}, ${hostOf(c.url)}`} style={s.card} disabled={!isHttps(c.url)}>
      <View style={[s.row, { alignItems: 'flex-start' }]}>
        {isHttps(info?.image) ? <RNImage source={{ uri: info?.image as string }} style={s.thumb} accessibilityIgnoresInvertColors /> : null}
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={s.title} numberOfLines={2}>
            {title}
          </Text>
          {info?.description ? (
            <Text style={s.muted} numberOfLines={2}>
              {info.description}
            </Text>
          ) : null}
          <Text style={s.caption} numberOfLines={1}>
            {hostOf(c.url)}
          </Text>
        </View>
      </View>
    </Touch>
  );
});

// ---------------------------------------------------------------------------
// Calendar
// ---------------------------------------------------------------------------

function ReminderSummary({ targetId }: { targetId: string }) {
  const { tx, lang } = useI18n();
  const { s } = useStyles();
  const reminders = useProviderRead((p) => p.getReminders?.('event', targetId), [targetId]);
  if (!reminders || reminders.length === 0) return null;
  const labels = [...reminders].sort((a, b) => b.offset_min - a.offset_min).map((r) => offsetLabel(r.offset_min, lang));
  return (
    <View style={s.row} accessible accessibilityLabel={`${tx.nounReminder} ${labels.join(', ')}`}>
      <IconGlyph name="bell" size={12} />
      <Text style={s.caption}>{labels.join(' · ')}</Text>
    </View>
  );
}

function EventItem({ event, componentId, compact, showDate }: { event: CalendarEvent; componentId: string; compact?: boolean; showDate?: boolean }) {
  const { lang } = useI18n();
  const { t, s } = useStyles();
  const run = useAction(componentId);
  const now = useNow(null);
  const start = new Date(event.start_at);
  const open = () => void run(makeAction('open.screen', { screen: 'calendar', eventId: event.id }));
  const when = `${showDate ? `${formatDateKo(start, now, lang)} ` : ''}${eventTimeLabel(event, lang)}`;
  return (
    <Touch
      onPress={open}
      label={`${event.title}, ${when}${event.location ? `, ${event.location}` : ''}`}
      style={compact ? s.eventRow : [s.card, s.eventRow]}
    >
      <View style={[s.eventBar, { backgroundColor: t.colors.primary }]} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={s.title}>{event.title}</Text>
        <Text style={s.muted}>{when}</Text>
        {event.location ? (
          <View style={s.row}>
            <IconGlyph name="map-pin" size={12} />
            <Text style={[s.caption, { flex: 1 }]} numberOfLines={1}>
              {event.location}
            </Text>
          </View>
        ) : null}
        <ReminderSummary targetId={event.id} />
      </View>
    </Touch>
  );
}

export const EventCard = memo(function EventCard({ c }: NodeProps<'EventCard'>) {
  const { tx } = useI18n();
  const entity = useEntity((p) => p.getEvent(c.eventId), [c.eventId]);
  return (
    <EntityGate entity={entity} noun={tx.nounEvent}>
      {(e) => <EventItem event={e} componentId={c.id} showDate />}
    </EntityGate>
  );
});

export const AgendaView = memo(function AgendaView({ c }: NodeProps<'AgendaView'>) {
  const { tx, lang } = useI18n();
  const { s } = useStyles();
  const { provider } = useRenderer();
  const days = c.days ?? 1;
  const first = parseIsoDate(c.date) ?? startOfDay(new Date());
  const range = useMemo(() => ({ from: first.toISOString(), to: addDays(first, days).toISOString() }), [first.getTime(), days]); // eslint-disable-line react-hooks/exhaustive-deps
  const events = useProviderRead((p) => p.listEvents?.(range), [range.from, range.to]);
  if (!provider?.listEvents) return <Notice text={tx.eventsUnavailable} />;
  if (!events) return <LoadingBar />;
  return (
    <View style={s.card} accessibilityRole="list">
      {Array.from({ length: days }, (_, i) => {
        const day = addDays(first, i);
        const list = eventsOnDay(events, day);
        return (
          <View key={i}>
            <Text style={s.dayHeader} accessibilityRole="header">
              {formatDateKo(day, undefined, lang)}
            </Text>
            {list.length === 0 ? <Text style={s.caption}>{tx.noEvents}</Text> : null}
            {list.map((e) => (
              <EventItem key={e.id} event={e} componentId={c.id} compact />
            ))}
          </View>
        );
      })}
    </View>
  );
});

export const MiniCalendar = memo(function MiniCalendar({ c }: NodeProps<'MiniCalendar'>) {
  const { tx, lang } = useI18n();
  const { t, s } = useStyles();
  const run = useAction(c.id);
  const parsed = parseMonth(c.month);
  const highlights = useMemo(() => new Set(c.highlights ?? []), [c.highlights]);
  const today = new Date();
  if (!parsed) return <Notice text={tx.monthUnreadable(c.month)} />;
  const weeks = monthGrid(parsed.year, parsed.month);
  return (
    <View style={s.card}>
      <Text style={s.title} accessibilityRole="header">{tx.monthTitle(parsed.year, parsed.month)}</Text>
      <View style={s.row}>
        {weekdayLabels(lang).map((w) => (
          <Text key={w} style={[s.caption, { flex: 1, textAlign: 'center' }]}>
            {w}
          </Text>
        ))}
      </View>
      {weeks.map((week, wi) => (
        <View key={wi} style={{ flexDirection: 'row' }}>
          {week.map((cell) => {
            const key = toIsoDate(cell.date);
            const marked = highlights.has(key);
            const isToday = isSameDay(cell.date, today);
            return (
              <Touch
                key={key}
                onPress={() => void run(makeAction('open.screen', { screen: 'calendar', date: key }))}
                label={tx.dayWithEvent(cell.date.getMonth(), cell.date.getDate(), marked)}
                style={[s.calCell, isToday ? { backgroundColor: t.colors.primarySubtle } : null]}
              >
                <Text style={[s.body, !cell.inMonth ? { color: t.colors.borderStrong } : null, isToday ? { color: t.colors.primary, fontFamily: sans.bold } : null]}>
                  {cell.date.getDate()}
                </Text>
                <View style={{ width: 5, height: 5, borderRadius: 3, marginTop: 1, backgroundColor: marked ? t.colors.primary : 'transparent' }} />
              </Touch>
            );
          })}
        </View>
      ))}
    </View>
  );
});

export interface SlotValue {
  start: string;
  end: string;
}

export const FreeSlotPicker = memo(function FreeSlotPicker({ c }: NodeProps<'FreeSlotPicker'>) {
  const { tx, lang } = useI18n();
  const { t, s } = useStyles();
  const run = useAction(c.id);
  const [value, setValue] = useBind<SlotValue>(c.bind);
  const [state, setState] = useUiState(c.id, 'created', 'idle' as 'idle' | 'sending' | 'created' | 'error');
  const now = useNow(null);
  const selected = c.slots.find((sl) => value && sl.start === value.start && sl.end === value.end);
  const create = async () => {
    if (!selected) return;
    setState('sending');
    try {
      await run(makeAction('event.create', { start: selected.start, end: selected.end }));
      setState('created');
    } catch {
      setState('error');
    }
  };
  if (state === 'created') {
    return (
      <View style={s.card} accessibilityLiveRegion="polite">
        <View style={s.row}>
          <IconGlyph name="success" size={16} color={t.tones.success.solid} />
          <Text style={s.body}>{tx.eventCreated}</Text>
        </View>
      </View>
    );
  }
  return (
    <View style={s.card}>
      <Text style={s.muted}>{tx.pickFreeSlot}</Text>
      <View accessibilityRole="radiogroup">
        {c.slots.map((sl) => {
          const a = new Date(sl.start);
          const b = new Date(sl.end);
          const checked = selected === sl;
          const text = `${formatDateKo(a, now, lang)} ${formatTimeKo(a, lang)} – ${formatTimeKo(b, lang)}`;
          return (
            <Touch key={`${sl.start}-${sl.end}`} role="radio" checked={checked} selected={checked} label={text} onPress={() => setValue({ start: sl.start, end: sl.end })} style={[s.row, { minHeight: 44 }]}>
              <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: checked ? t.colors.primary : t.colors.borderStrong, alignItems: 'center', justifyContent: 'center' }}>
                {checked ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: t.colors.primary }} /> : null}
              </View>
              <Text style={[s.body, { flex: 1 }]}>{text}</Text>
            </Touch>
          );
        })}
      </View>
      {state === 'error' ? <Text style={[s.caption, { color: t.tones.danger.fg }]}>{tx.eventCreateFailed}</Text> : null}
      <Touch
        onPress={() => void create()}
        disabled={!selected || state === 'sending'}
        label={tx.createEventAtSlot}
        style={[s.btn, { backgroundColor: t.colors.primary, borderColor: t.colors.primary }]}
      >
        <Text style={[s.btnText, { color: t.colors.primaryText }]}>{tx.createEventAtSlot}</Text>
      </Touch>
    </View>
  );
});

export const ConflictNotice = memo(function ConflictNotice({ c }: NodeProps<'ConflictNotice'>) {
  const { tx, lang } = useI18n();
  const { t, s } = useStyles();
  const { provider } = useRenderer();
  const key = c.eventIds.join('|');
  const events = useProviderRead((p) => c.eventIds.map((id) => p.getEvent(id)), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!provider) return <Notice text={tx.eventInfoUnavailable} />;
  if (!events || events.some((e) => e === undefined)) return <LoadingBar />;
  const found = events.filter((e): e is CalendarEvent => !!e);
  const tone = toneColors(t, 'warning');
  const clashing = found.filter((e, i) => found.some((o, j) => i !== j && overlaps(e, o)));
  const list = clashing.length >= 2 ? clashing : found;
  return (
    <View style={[s.card, { backgroundColor: tone.bg, borderColor: tone.border }]} accessibilityRole="alert">
      <View style={s.row}>
        <IconGlyph name="warning" size={18} color={tone.solid} />
        <Text style={[s.title, { color: tone.fg }]}>{tx.conflictCount(list.length)}</Text>
      </View>
      {list.map((e) => (
        <Text key={e.id} style={[s.body, { color: tone.fg }]}>
          {`• ${e.title} (${formatDateKo(new Date(e.start_at), undefined, lang)} ${eventTimeLabel(e, lang)})`}
        </Text>
      ))}
    </View>
  );
});

// ---------------------------------------------------------------------------
// Reminders
// ---------------------------------------------------------------------------

const PRESETS = [10, 30, 60, 120, 1440] as const;
const UNITS: { unit: OffsetUnit; label: 'unitMinute' | 'unitHour' | 'unitDay' }[] = [
  { unit: 'minute', label: 'unitMinute' },
  { unit: 'hour', label: 'unitHour' },
  { unit: 'day', label: 'unitDay' },
];

export const ReminderEditor = memo(function ReminderEditor({ c }: NodeProps<'ReminderEditor'>) {
  const { tx, lang } = useI18n();
  const { t, s } = useStyles();
  const { provider } = useRenderer();
  const reminders = useProviderRead((p) => p.getReminders?.(c.targetType, c.targetId), [c.targetType, c.targetId]);
  const [amount, setAmount] = useState('');
  const [unit, setUnit] = useState<OffsetUnit>('hour');
  const [error, setError] = useState<string | undefined>();
  const list = useMemo(() => [...(reminders ?? [])].sort((a, b) => b.offset_min - a.offset_min), [reminders]);
  const editable = !!provider?.addReminder;
  const full = !canAddReminder(list.length);
  const word = c.targetType === 'todo' ? tx.wordDue : tx.wordStart;

  const add = async (offset: number) => {
    if (list.some((r) => r.offset_min === offset)) return setError(tx.reminderExists);
    if (full) return setError(tx.reminderMax(MAX_REMINDERS_PER_ITEM));
    setError(undefined);
    try {
      await provider?.addReminder?.(c.targetType, c.targetId, offset);
      setAmount('');
    } catch {
      setError(tx.reminderSaveFailed);
    }
  };
  const addCustom = () => {
    const n = Number(amount);
    const offset = offsetFromInput(n, unit);
    if (offset === null) return setError(tx.reminderInvalid);
    void add(offset);
  };
  const remove = async (id: string) => {
    try {
      await provider?.removeReminder?.(id);
    } catch {
      setError(tx.reminderRemoveFailed);
    }
  };
  if (!provider?.getReminders) return <Notice text={tx.reminderUnavailable} />;
  return (
    <View style={s.card}>
      <Text style={s.title} accessibilityRole="header">{tx.remindersTitle(list.length, MAX_REMINDERS_PER_ITEM)}</Text>
      {list.length === 0 ? <Text style={s.muted}>{tx.remindersNone(word, DEFAULT_REMINDER_OFFSETS_MIN.map((m) => offsetLabel(m, lang)).join(', '))}</Text> : null}
      {list.map((r) => (
        <View key={r.id} style={[s.row, { minHeight: 40 }]}>
          <IconGlyph name="bell" size={14} color={t.colors.textMuted} />
          <Text style={[s.body, { flex: 1 }]}>{tx.reminderRow(word, offsetLabel(r.offset_min, lang))}</Text>
          {provider.removeReminder ? (
            <Touch onPress={() => void remove(r.id)} label={tx.reminderRemoveLabel(offsetLabel(r.offset_min, lang))} hitSlop={10} style={{ padding: spacing.sm }}>
              <IconGlyph name="close" size={16} color={t.colors.textMuted} />
            </Touch>
          ) : null}
        </View>
      ))}
      {editable ? (
        <>
          <View style={[s.row, { flexWrap: 'wrap' }]}>
            {PRESETS.filter((p) => !list.some((r) => r.offset_min === p)).map((p) => (
              <Touch key={p} onPress={() => void add(p)} disabled={full} label={tx.reminderAddLabel(offsetLabel(p, lang))} style={s.chip}>
                <IconGlyph name="plus" size={11} color={t.colors.textMuted} />
                <Text style={s.chipText}>{offsetLabel(p, lang)}</Text>
              </Touch>
            ))}
          </View>
          <View style={s.row}>
            <RNTextInput
              style={[s.input, { width: 80, textAlign: 'center' }]}
              value={amount}
              onChangeText={(v) => setAmount(v.replace(/\D/g, ''))}
              keyboardType="number-pad"
              placeholder={tx.customPlaceholder}
              placeholderTextColor={t.colors.textMuted}
              accessibilityLabel={tx.customIntervalLabel}
            />
            {UNITS.map((u) => (
              <Touch key={u.unit} role="radio" selected={unit === u.unit} checked={unit === u.unit} label={tx[u.label]} onPress={() => setUnit(u.unit)} style={[s.chip, unit === u.unit ? { backgroundColor: t.colors.primarySubtle, borderColor: t.colors.primary } : null]}>
                <Text style={s.chipText}>{tx[u.label]}</Text>
              </Touch>
            ))}
            <Touch onPress={addCustom} disabled={amount === '' || full} label={tx.addCustomReminder} style={[s.chip, { backgroundColor: t.colors.primary, borderColor: t.colors.primary }]}>
              <Text style={[s.chipText, { color: t.colors.primaryText, fontFamily: sans.semibold }]}>{tx.add}</Text>
            </Touch>
          </View>
          <Text style={s.caption}>{tx.customHint(word)}</Text>
        </>
      ) : null}
      {error ? (
        <Text style={[s.caption, { color: t.tones.danger.fg }]} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
    </View>
  );
});

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

export const FileCard = memo(function FileCard({ c }: NodeProps<'FileCard'>) {
  const { tx, lang } = useI18n();
  const { t, s } = useStyles();
  const { provider } = useRenderer();
  const now = useNow(60_000);
  const entity = useEntity((p) => p.getFileTransfer?.(c.transferId), [c.transferId]);
  return (
    <EntityGate entity={entity} noun={tx.nounFile}>
      {(f) => {
        const remainingMin = Math.floor((Date.parse(f.expires_at) - now.getTime()) / 60_000);
        const expired = remainingMin <= 0;
        return (
          <View style={s.card}>
            <View style={s.row}>
              <IconGlyph name="file" size={20} color={t.colors.textMuted} />
              <View style={{ flex: 1 }}>
                <Text style={s.title} numberOfLines={1}>
                  {f.file_name ?? tx.unnamedFile}
                </Text>
                <Text style={s.caption}>{formatBytes(f.size)}</Text>
              </View>
            </View>
            {f.target_device_ids.map((id, i) => {
              const got = f.acked_device_ids.includes(id);
              const name = provider?.getDeviceName?.(id) ?? tx.deviceN(i + 1);
              return (
                <View key={id} style={s.row} accessible accessibilityLabel={tx.deviceStatus(name, got)}>
                  <IconGlyph name={got ? 'success' : 'clock'} size={13} color={got ? t.tones.success.solid : t.colors.textMuted} />
                  <Text style={[s.body, { flex: 1 }]}>{name}</Text>
                  <Text style={[s.caption, got ? { color: t.tones.success.fg } : null]}>{got ? tx.received : tx.waiting}</Text>
                </View>
              );
            })}
            <Text style={[s.caption, expired ? { color: t.tones.danger.fg } : null]}>
              {expired ? tx.retention : tx.expiresIn(durationLabel(remainingMin, lang))}
            </Text>
          </View>
        );
      }}
    </EntityGate>
  );
});

// ---------------------------------------------------------------------------
// Daily briefing
// ---------------------------------------------------------------------------

function BriefingSection({ title, children }: { title: string; children: ReactNode }) {
  const { s } = useStyles();
  return (
    <View style={{ gap: spacing.xs }}>
      <Text style={s.dayHeader} accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

export const DailyBriefing = memo(function DailyBriefing({ c }: NodeProps<'DailyBriefing'>) {
  const { tx, lang } = useI18n();
  const { s } = useStyles();
  const { provider } = useRenderer();
  const now = useNow(60_000);
  const day = parseIsoDate(c.date) ?? startOfDay(new Date());
  const range = useMemo(() => ({ from: day.toISOString(), to: addDays(day, 1).toISOString() }), [day.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps
  const events = useProviderRead((p) => p.listEvents?.(range), [range.from]);
  const todos = useProviderRead((p) => p.listTodos?.({}), []);
  const bookmarks = useProviderRead((p) => p.listBookmarks?.({}), []);

  const dayEvents = useMemo(() => (events ? eventsOnDay(events, day) : []), [events, day.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps
  const dueTodos = useMemo(() => {
    if (!todos) return [];
    const open = filterTodos(todos, 'all', now).filter((x) => !x.done && x.due_at);
    return open.filter((x) => isSameDay(new Date(x.due_at as string), day) || new Date(x.due_at as string).getTime() < startOfDay(day).getTime());
  }, [todos, now, day.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps
  const unread = useMemo(() => (bookmarks ? filterBookmarks(bookmarks, true, 5) : []), [bookmarks]);

  if (!provider) return <Notice text={tx.briefingUnavailable} />;
  const summary = tx.briefingSummary(dayEvents.length, dueTodos.length, unread.length);
  return (
    <View style={s.card}>
      <Text style={s.title} accessibilityRole="header">{tx.briefingTitle(formatDateKo(day, undefined, lang))}</Text>
      <Text style={s.muted}>{summary}</Text>
      {provider.listEvents ? (
        <BriefingSection title={tx.briefEvents}>
          {dayEvents.length === 0 ? <Text style={s.caption}>{tx.briefNoEvents}</Text> : null}
          {dayEvents.map((e) => (
            <EventItem key={e.id} event={e} componentId={c.id} compact />
          ))}
        </BriefingSection>
      ) : null}
      {provider.listTodos ? (
        <BriefingSection title={tx.briefDue}>
          {dueTodos.length === 0 ? <Text style={s.caption}>{tx.briefNoDue}</Text> : null}
          {dueTodos.map((todo) => (
            <TodoItem key={todo.id} todo={todo} componentId={c.id} compact />
          ))}
        </BriefingSection>
      ) : null}
      {provider.listBookmarks ? (
        <BriefingSection title={tx.briefUnread}>
          {unread.length === 0 ? <Text style={s.caption}>{tx.briefNoUnread}</Text> : null}
          {unread.map((b) => (
            <BookmarkItem key={b.id} bookmark={b} componentId={c.id} compact />
          ))}
        </BriefingSection>
      ) : null}
    </View>
  );
});
