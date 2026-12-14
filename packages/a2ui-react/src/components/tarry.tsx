/** Tarry-specific components. Agents send ids; live data comes from the injected TarryDataProvider. */
import { useId, useRef, useState, type ReactNode } from 'react';
import { GOV_CARRIERS, type Action, type ComponentOf } from '@tarry/a2ui';
import { offsetFromInput, canAddReminder, MAX_REMINDERS_PER_ITEM, DEFAULT_REMINDER_OFFSETS_MIN } from '@tarry/shared';
import type { Bookmark, CalendarEvent, Todo } from '@tarry/shared';
import { useBinding, useEnv, useFireAction } from '../env.js';
import { addDays, formatBytes, formatDateTime, formatShortDate, formatTime, startOfDay, toDateKey, useNow } from '../format.js';
import { dictionaries, durationLabel, offsetLabel, remainingLabel, useI18n, type Language } from '../i18n.js';
import { Icon } from '../icons.js';
import { ExternalLink } from '../external.js';
import { useProviderValue, type TarryDataProvider } from '../provider.js';
import { UiBadge, UiBanner, UiButton, UiCollapsible, UiEmptyState, UiStatusDot } from '../ui.js';
import { isoToLocalInput, localInputToIso } from './inputs.js';

// ---------------------------------------------------------------- helpers

function Unavailable({ what }: { what: string }) {
  const { tx } = useI18n();
  return (
    <span className="a2-fallback" role="note">
      {tx.unavailable(what)}
    </span>
  );
}

/** Gate for components that need live data. */
function useProvider(): TarryDataProvider | undefined {
  return useEnv().provider;
}

const ENGINE_NAMES = { 'claude-code': 'Claude Code', codex: 'Codex', ollama: 'Ollama' } as const;

function host(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

function act(name: Action['event']['name'], context: Record<string, string | number | boolean | null>): Action {
  return { event: { name, context } };
}

// ---------------------------------------------------------------- todo

/** Todo list filters. `today` and `week` use the viewer's local calendar days. */
export function filterTodos(todos: readonly Todo[], filter: 'today' | 'overdue' | 'week' | 'all', nowMs: number): Todo[] {
  const today = startOfDay(new Date(nowMs));
  const tomorrow = addDays(today, 1).getTime();
  const weekEnd = addDays(today, 7).getTime();
  const due = (t: Todo) => (t.due_at ? Date.parse(t.due_at) : NaN);
  const kept = todos.filter((t) => {
    const d = due(t);
    switch (filter) {
      case 'today':
        return d >= today.getTime() && d < tomorrow;
      case 'overdue':
        return !t.done && d < nowMs;
      case 'week':
        return d >= today.getTime() && d < weekEnd;
      default:
        return true;
    }
  });
  // Open items first, then by due date (no due date last).
  return kept.sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    const da = due(a);
    const db = due(b);
    if (Number.isNaN(da) && Number.isNaN(db)) return 0;
    if (Number.isNaN(da)) return 1;
    if (Number.isNaN(db)) return -1;
    return da - db;
  });
}

function TodoRow({ todo, provider, nowMs }: { todo: Todo; provider: TarryDataProvider; nowMs: number }) {
  const { tx, lang } = useI18n();
  const fire = useFireAction();
  const id = useId();
  const category = todo.category_id ? provider.getTodoCategory?.(todo.category_id) : undefined;
  const dueMs = todo.due_at ? Date.parse(todo.due_at) : NaN;
  const overdue = !todo.done && !Number.isNaN(dueMs) && dueMs < nowMs;
  return (
    <div className={`a2-todo${todo.done ? ' a2-todo-done' : ''}`}>
      <input
        id={id}
        type="checkbox"
        className="a2-todo-check"
        checked={todo.done}
        aria-label={`${todo.title} ${todo.done ? tx.todoUndo : tx.todoDone}`}
        onChange={() => fire(act('todo.toggle', { todoId: todo.id }))}
      />
      <div className="a2-todo-body">
        <label htmlFor={id} className="a2-todo-title">
          {todo.title}
        </label>
        <div className="a2-row a2-gap-sm a2-align-center a2-wrap">
          {category && <UiBadge text={category.name} />}
          {todo.due_at && !Number.isNaN(dueMs) && (
            <span className={`a2-caption ${overdue ? 'a2-tone-danger' : 'a2-muted'}`}>
              {todo.done ? formatDateTime(new Date(dueMs), lang) : remainingLabel(dueMs - nowMs, 'due', lang)}
            </span>
          )}
          {provider.setTodoDueAt && <DueEditor todo={todo} provider={provider} />}
        </div>
      </div>
    </div>
  );
}

function DueEditor({ todo, provider }: { todo: Todo; provider: TarryDataProvider }) {
  const { tx } = useI18n();
  const id = useId();
  return (
    <span className="a2-due-edit">
      <label htmlFor={id} className="a2-sr-only">
        {tx.editDue(todo.title)}
      </label>
      <input
        id={id}
        type="datetime-local"
        className="a2-input a2-input-sm"
        value={isoToLocalInput(todo.due_at ?? undefined)}
        onChange={(e) => void provider.setTodoDueAt?.(todo.id, localInputToIso(e.target.value) ?? null)}
      />
    </span>
  );
}

export function TodoCard({ c }: { c: ComponentOf<'TodoCard'> }) {
  const { tx } = useI18n();
  const provider = useProvider();
  const todo = useProviderValue(provider, (p) => p.getTodo(c.todoId), [c.todoId]);
  const now = useNow(60_000);
  if (!provider) return <Unavailable what={tx.whatTodo} />;
  if (!todo) return <span className="a2-fallback" role="note">{tx.todoNotFound}</span>;
  return (
    <div className="a2-tarry-card">
      <TodoRow todo={todo} provider={provider} nowMs={now} />
    </div>
  );
}

export function TodoList({ c }: { c: ComponentOf<'TodoList'> }) {
  const { tx } = useI18n();
  const provider = useProvider();
  const now = useNow(60_000);
  const filter = c.filter ?? 'all';
  const todos = useProviderValue(
    provider,
    (p) => (p.listTodos ? filterTodos(p.listTodos(c.categoryId ? { categoryId: c.categoryId } : {}), filter, Date.now()) : undefined),
    [c.categoryId, filter],
  );
  if (!provider?.listTodos || !todos) return <Unavailable what={tx.whatTodoList} />;
  const shown = todos.slice(0, c.limit ?? 20);
  if (shown.length === 0) return <UiEmptyState title={tx.todoNone} />;
  return (
    <ul className="a2-list a2-tarry-list" role="list" aria-label={tx.whatTodoList}>
      {shown.map((t) => (
        <li key={t.id}>
          <TodoRow todo={t} provider={provider} nowMs={now} />
        </li>
      ))}
      {todos.length > shown.length && <li className="a2-caption a2-muted">{tx.moreItems(todos.length - shown.length)}</li>}
    </ul>
  );
}

export function TodoQuickAdd({ c }: { c: ComponentOf<'TodoQuickAdd'> }) {
  const { tx } = useI18n();
  const provider = useProvider();
  const fire = useFireAction();
  const titleId = useId();
  const catId = useId();
  const dueId = useId();
  const categories = useProviderValue(provider, (p) => p.listTodoCategories?.() ?? [], []);
  const [title, setTitle] = useState(c.title ?? '');
  const [categoryId, setCategoryId] = useState(c.categoryId ?? '');
  const [dueAt, setDueAt] = useState(c.dueAt ?? '');
  const [sent, setSent] = useState(false);
  const submit = () => {
    const t = title.trim();
    if (!t || sent) return;
    const ctx: Record<string, string> = { title: t };
    if (categoryId) ctx.categoryId = categoryId;
    if (dueAt) ctx.dueAt = dueAt;
    fire(act('todo.create', ctx));
    setSent(true);
  };
  return (
    <form
      className="a2-tarry-card a2-col a2-gap-sm"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="a2-field">
        <label htmlFor={titleId} className="a2-label">
          {tx.quickTodo}
        </label>
        <input id={titleId} className="a2-input" required value={title} disabled={sent} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div className="a2-row a2-gap-md a2-wrap">
        {categories && categories.length > 0 && (
          <div className="a2-field">
            <label htmlFor={catId} className="a2-label">
              {tx.category}
            </label>
            <select id={catId} className="a2-input" value={categoryId} disabled={sent} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">{tx.none}</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="a2-field">
          <label htmlFor={dueId} className="a2-label">
            {tx.due}
          </label>
          <input
            id={dueId}
            type="datetime-local"
            className="a2-input"
            value={isoToLocalInput(dueAt || undefined)}
            disabled={sent}
            onChange={(e) => setDueAt(localInputToIso(e.target.value) ?? '')}
          />
        </div>
      </div>
      <div className="a2-row a2-gap-sm a2-align-center">
        <UiButton label={sent ? tx.addRequested : tx.add} variant="primary" type="submit" isDisabled={sent || title.trim() === ''} />
        {sent && (
          <span role="status" className="a2-caption a2-muted">
            {tx.addTodoRequested}
          </span>
        )}
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- bookmark

function BookmarkRow({ bookmark, provider }: { bookmark: Bookmark; provider: TarryDataProvider }) {
  const { tx } = useI18n();
  const fire = useFireAction();
  const category = bookmark.category_id ? provider.getBookmarkCategory?.(bookmark.category_id) : undefined;
  const thumb = bookmark.thumbnail && /^https:\/\//i.test(bookmark.thumbnail) ? bookmark.thumbnail : undefined;
  return (
    <div className={`a2-bookmark${bookmark.is_read ? ' a2-bookmark-read' : ''}`}>
      {thumb && <img className="a2-bookmark-thumb" src={thumb} alt="" loading="lazy" referrerPolicy="no-referrer" />}
      <div className="a2-bookmark-body">
        <ExternalLink url={bookmark.url} className="a2-bookmark-title">
          {bookmark.title || host(bookmark.url)}
        </ExternalLink>
        <span className="a2-caption a2-muted">{host(bookmark.url)}</span>
        <div className="a2-row a2-gap-sm a2-align-center a2-wrap">
          {category && <UiBadge text={category.name} />}
          {!bookmark.is_read && <UiBadge text={tx.unread} tone="info" />}
          {!bookmark.is_read && (
            <button type="button" className="a2-link-btn" onClick={() => fire(act('bookmark.markRead', { bookmarkId: bookmark.id }))}>
              {tx.markRead}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function BookmarkCard({ c }: { c: ComponentOf<'BookmarkCard'> }) {
  const { tx } = useI18n();
  const provider = useProvider();
  const bookmark = useProviderValue(provider, (p) => p.getBookmark(c.bookmarkId), [c.bookmarkId]);
  if (!provider) return <Unavailable what={tx.whatBookmark} />;
  if (!bookmark) return <span className="a2-fallback" role="note">{tx.bookmarkNotFound}</span>;
  return (
    <div className="a2-tarry-card">
      <BookmarkRow bookmark={bookmark} provider={provider} />
    </div>
  );
}

export function BookmarkList({ c }: { c: ComponentOf<'BookmarkList'> }) {
  const { tx } = useI18n();
  const provider = useProvider();
  const list = useProviderValue(
    provider,
    (p) => p.listBookmarks?.({ ...(c.categoryId ? { categoryId: c.categoryId } : {}), ...(c.unreadOnly ? { unreadOnly: true } : {}) }),
    [c.categoryId, c.unreadOnly],
  );
  if (!provider?.listBookmarks || !list) return <Unavailable what={tx.whatBookmarkList} />;
  const shown = list.slice(0, c.limit ?? 10);
  if (shown.length === 0) return <UiEmptyState title={tx.bookmarkNone} />;
  return (
    <ul className="a2-list a2-tarry-list" role="list" aria-label={tx.whatBookmarkList}>
      {shown.map((b) => (
        <li key={b.id}>
          <BookmarkRow bookmark={b} provider={provider} />
        </li>
      ))}
    </ul>
  );
}

export function LinkPreview({ c }: { c: ComponentOf<'LinkPreview'> }) {
  return (
    <div className="a2-tarry-card a2-link-preview">
      <Icon name="link" size={20} />
      <div className="a2-col">
        <ExternalLink url={c.url} className="a2-bookmark-title">
          {host(c.url)}
        </ExternalLink>
        <span className="a2-caption a2-muted a2-ellipsis">{c.url}</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- events & calendar

function eventTimeLabel(e: CalendarEvent, lang: Language): string {
  const s = new Date(e.start_at);
  const en = new Date(e.end_at);
  if (e.all_day) return dictionaries[lang].allDay;
  const sameDay = toDateKey(s) === toDateKey(en);
  return sameDay ? `${formatTime(s, lang)} – ${formatTime(en, lang)}` : `${formatDateTime(s, lang)} – ${formatDateTime(en, lang)}`;
}

function EventBody({ event, provider, withEdit }: { event: CalendarEvent; provider: TarryDataProvider; withEdit?: boolean }) {
  const { tx, lang } = useI18n();
  const fire = useFireAction();
  const reminders = provider.listReminders?.('event', event.id) ?? [];
  return (
    <div className="a2-event">
      <Icon name="calendar" size={18} />
      <div className="a2-col a2-event-body">
        <span className="a2-event-title">{event.title}</span>
        <span className="a2-caption a2-muted">
          <time dateTime={event.start_at}>{formatShortDate(new Date(event.start_at), lang)}</time> · {eventTimeLabel(event, lang)}
        </span>
        {event.location && (
          <span className="a2-caption a2-muted">
            <Icon name="map-pin" size={12} /> {event.location}
          </span>
        )}
        {reminders.length > 0 && (
          <span className="a2-row a2-gap-sm a2-wrap">
            {reminders.map((r) => (
              <span key={r.id} className="a2-caption a2-muted">
                <Icon name="bell" size={12} /> {offsetLabel(r.offset_min, lang)}
              </span>
            ))}
          </span>
        )}
      </div>
      {withEdit && (
        <button type="button" className="a2-link-btn" onClick={() => fire(act('event.update', { eventId: event.id }))}>
          {tx.edit}
        </button>
      )}
    </div>
  );
}

export function EventCard({ c }: { c: ComponentOf<'EventCard'> }) {
  const { tx } = useI18n();
  const provider = useProvider();
  const event = useProviderValue(provider, (p) => p.getEvent(c.eventId), [c.eventId]);
  if (!provider) return <Unavailable what={tx.whatEvent} />;
  if (!event) return <span className="a2-fallback" role="note">{tx.eventNotFound}</span>;
  return (
    <div className="a2-tarry-card">
      <EventBody event={event} provider={provider} withEdit />
    </div>
  );
}

export function AgendaView({ c }: { c: ComponentOf<'AgendaView'> }) {
  const { tx, lang } = useI18n();
  const provider = useProvider();
  const days = c.days ?? 1;
  const start = new Date(`${c.date}T00:00:00`);
  const events = useProviderValue(
    provider,
    (p) => p.listEvents?.({ from: start.toISOString(), to: addDays(start, days).toISOString() }),
    [c.date, days],
  );
  if (!provider?.listEvents || !events) return <Unavailable what={tx.whatEvent} />;
  return (
    <div className="a2-col a2-gap-md" role="list" aria-label={tx.eventsView}>
      {Array.from({ length: days }, (_, i) => {
        const day = addDays(start, i);
        const key = toDateKey(day);
        const todays = events
          .filter((e) => (e.all_day ? toDateKey(new Date(e.start_at)) === key : e.start_at < addDays(day, 1).toISOString() && e.end_at > day.toISOString()))
          .sort((a, b) => a.start_at.localeCompare(b.start_at));
        return (
          <section key={key} role="listitem" className="a2-col a2-gap-sm">
            <h4 className="a2-agenda-day">{formatShortDate(day, lang)}</h4>
            {todays.length === 0 ? (
              <p className="a2-caption a2-muted">{tx.noEvents}</p>
            ) : (
              todays.map((e) => <EventBody key={e.id} event={e} provider={provider} />)
            )}
          </section>
        );
      })}
    </div>
  );
}

export function MiniCalendar({ c }: { c: ComponentOf<'MiniCalendar'> }) {
  const { tx } = useI18n();
  const [yearStr, monthStr] = c.month.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr) - 1;
  const first = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const highlights = new Set(c.highlights ?? []);
  const cells: Array<number | null> = [...Array.from({ length: first.getDay() }, () => null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks = Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
  return (
    <table className="a2-minical">
      <caption className="a2-minical-title">
        {tx.monthTitle(year, month + 1)}
      </caption>
      <thead>
        <tr>
          {tx.weekdaysShort.map((d) => (
            <th key={d} scope="col" className="a2-caption a2-muted">
              {d}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {weeks.map((w, i) => (
          <tr key={i}>
            {w.map((d, j) => {
              if (d === null) return <td key={j} />;
              const key = `${c.month}-${String(d).padStart(2, '0')}`;
              const has = highlights.has(key);
              return (
                <td key={j} className={has ? 'a2-minical-has' : undefined}>
                  <span>{d}</span>
                  {has && <span className="a2-sr-only">{tx.hasEvent}</span>}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function FreeSlotPicker({ c }: { c: ComponentOf<'FreeSlotPicker'> }) {
  const { tx, lang } = useI18n();
  const name = useId();
  const fire = useFireAction();
  const [value, set] = useBinding<{ start: string; end: string }>(c.bind);
  return (
    <fieldset className="a2-fieldset">
      <legend className="a2-label">{tx.pickFreeSlot}</legend>
      <div className="a2-col a2-gap-sm" role="radiogroup">
        {c.slots.map((s) => {
          const on = value?.start === s.start && value?.end === s.end;
          const label = `${formatShortDate(new Date(s.start), lang)} ${formatTime(new Date(s.start), lang)} – ${formatTime(new Date(s.end), lang)}`;
          return (
            <label key={`${s.start}|${s.end}`} className={`a2-pill a2-pill-block${on ? ' a2-pill-on' : ''}`}>
              <input type="radio" className="a2-sr-only" name={name} checked={on} onChange={() => set({ start: s.start, end: s.end })} />
              {label}
            </label>
          );
        })}
      </div>
      <div className="a2-row a2-gap-sm">
        <UiButton
          label={tx.createEventAtSlot}
          variant="primary"
          isDisabled={!value}
          onClick={() => value && fire(act('event.create', { start: value.start, end: value.end }))}
        />
      </div>
    </fieldset>
  );
}

export function ConflictNotice({ c }: { c: ComponentOf<'ConflictNotice'> }) {
  const { tx, lang } = useI18n();
  const provider = useProvider();
  const events = useProviderValue(provider, (p) => c.eventIds.map((id) => p.getEvent(id)), [c.eventIds]);
  const found = (events ?? []).filter((e): e is CalendarEvent => e !== undefined);
  const body = found.length
    ? found.map((e) => `${e.title} (${formatShortDate(new Date(e.start_at), lang)} ${eventTimeLabel(e, lang)})`).join(' · ')
    : tx.conflictBody(c.eventIds.length);
  return <UiBanner tone="warning" title={tx.conflictTitle} body={body} />;
}

export function ReminderEditor({ c }: { c: ComponentOf<'ReminderEditor'> }) {
  const { tx, lang } = useI18n();
  const provider = useProvider();
  const valueId = useId();
  const unitId = useId();
  const reminders = useProviderValue(provider, (p) => p.listReminders?.(c.targetType, c.targetId), [c.targetType, c.targetId]);
  const [amount, setAmount] = useState(String(DEFAULT_REMINDER_OFFSETS_MIN[0] ? DEFAULT_REMINDER_OFFSETS_MIN[0] / 60 : 2));
  const [unit, setUnit] = useState<'minute' | 'hour' | 'day'>('hour');
  const [error, setError] = useState<string | null>(null);
  if (!provider?.listReminders || !reminders) return <Unavailable what={tx.whatReminder} />;
  const editable = Boolean(provider.addReminder && provider.removeReminder);
  const sorted = [...reminders].sort((a, b) => b.offset_min - a.offset_min);
  const add = () => {
    const offset = offsetFromInput(Number(amount), unit);
    if (offset === null) return setError(tx.errInvalidTime);
    if (reminders.some((r) => r.offset_min === offset)) return setError(tx.errDuplicateReminder);
    if (!canAddReminder(reminders.length)) return setError(tx.errMaxReminders(MAX_REMINDERS_PER_ITEM));
    setError(null);
    void provider.addReminder?.(c.targetType, c.targetId, offset);
  };
  return (
    <div className="a2-tarry-card a2-col a2-gap-sm">
      <span className="a2-label">{tx.remindersTitle(reminders.length, MAX_REMINDERS_PER_ITEM)}</span>
      {sorted.length === 0 ? (
        <p className="a2-caption a2-muted">{tx.remindersNone}</p>
      ) : (
        <ul className="a2-row a2-gap-sm a2-wrap" role="list">
          {sorted.map((r) => (
            <li key={r.id} className="a2-chip">
              <Icon name="bell" size={14} />
              <span>{offsetLabel(r.offset_min, lang)}</span>
              {editable && (
                <button
                  type="button"
                  className="a2-chip-x"
                  aria-label={tx.removeReminder(offsetLabel(r.offset_min, lang))}
                  onClick={() => void provider.removeReminder?.(r.id)}
                >
                  <Icon name="close" size={12} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {editable && (
        <div className="a2-row a2-gap-sm a2-align-end a2-wrap">
          <div className="a2-field">
            <label htmlFor={valueId} className="a2-caption a2-muted">
              {tx.interval}
            </label>
            <input id={valueId} className="a2-input a2-input-sm" type="number" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          <div className="a2-field">
            <label htmlFor={unitId} className="a2-caption a2-muted">
              {tx.unit}
            </label>
            <select id={unitId} className="a2-input a2-input-sm" value={unit} onChange={(e) => setUnit(e.target.value as typeof unit)}>
              <option value="minute">{tx.unitMinute}</option>
              <option value="hour">{tx.unitHour}</option>
              <option value="day">{tx.unitDay}</option>
            </select>
          </div>
          <UiButton label={tx.addReminder} size="sm" onClick={add} isDisabled={!canAddReminder(reminders.length)} />
        </div>
      )}
      {error && (
        <p role="alert" className="a2-caption a2-tone-danger">
          {error}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- files, memory, engines

export function FileCard({ c }: { c: ComponentOf<'FileCard'> }) {
  const { tx, lang } = useI18n();
  const provider = useProvider();
  const transfer = useProviderValue(provider, (p) => p.getFileTransfer?.(c.transferId), [c.transferId]);
  const devices = useProviderValue(provider, (p) => p.listDevices?.() ?? [], []);
  const now = useNow(60_000);
  if (!provider?.getFileTransfer) return <Unavailable what={tx.whatFile} />;
  if (!transfer) return <span className="a2-fallback" role="note">{tx.fileNotFound}</span>;
  const expiresMs = Date.parse(transfer.expires_at);
  const remainingMin = Math.floor((expiresMs - now) / 60_000);
  const nameOf = (id: string) => devices?.find((d) => d.id === id)?.name ?? tx.device;
  return (
    <div className="a2-tarry-card a2-col a2-gap-sm">
      <div className="a2-row a2-gap-sm a2-align-center">
        <Icon name="file" size={20} />
        <div className="a2-col">
          <span className="a2-event-title">{transfer.file_name ?? tx.unnamedFile}</span>
          <span className="a2-caption a2-muted">{formatBytes(transfer.size)}</span>
        </div>
      </div>
      {transfer.target_device_ids.length > 0 && (
        <ul className="a2-col a2-gap-xs" role="list" aria-label={tx.deviceReceiveStatus}>
          {transfer.target_device_ids.map((id) => {
            const got = transfer.acked_device_ids.includes(id);
            return (
              <li key={id} className="a2-row a2-gap-sm a2-align-center">
                <UiBadge text={got ? tx.received : tx.waiting} tone={got ? 'success' : 'neutral'} />
                <span className="a2-caption">{nameOf(id)}</span>
              </li>
            );
          })}
        </ul>
      )}
      <span className="a2-caption a2-muted">{remainingMin > 0 ? tx.expiresIn(durationLabel(remainingMin, lang)) : tx.expired}</span>
    </div>
  );
}

export function EngineStatus(_: { c: ComponentOf<'EngineStatus'> }) {
  const { tx } = useI18n();
  const provider = useProvider();
  const status = useProviderValue(provider, (p) => p.getEngineStatus?.(), []);
  if (!provider?.getEngineStatus || !status) return <Unavailable what={tx.whatEngine} />;
  return (
    <div className="a2-tarry-card a2-col a2-gap-sm">
      <span className="a2-row a2-gap-sm a2-align-center">
        <UiStatusDot status={status.coreOnline ? 'online' : 'offline'} label={status.coreOnline ? tx.corePcOnline : tx.corePcOffline} />
        <span className="a2-text a2-text-label">{status.coreOnline ? tx.corePcOnline : tx.corePcOffline}</span>
      </span>
      <ul className="a2-row a2-gap-sm a2-wrap" role="list" aria-label={tx.enginesAvailable}>
        {status.engines.map((e) => (
          <li key={e.id}>
            <UiBadge text={`${ENGINE_NAMES[e.id]}${e.available ? '' : tx.unavailableSuffix}`} tone={e.available ? 'success' : 'neutral'} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function MemoryCard({ c }: { c: ComponentOf<'MemoryCard'> }) {
  const { tx } = useI18n();
  const fire = useFireAction();
  const [forgotten, setForgotten] = useState(false);
  return (
    <div className="a2-tarry-card a2-col a2-gap-sm">
      <div className="a2-row a2-gap-sm a2-align-center">
        <Icon name="sparkles" size={18} />
        <span className="a2-label">{tx.memoryRemembered}</span>
      </div>
      <blockquote className="a2-memory-excerpt">{c.excerpt}</blockquote>
      <span className="a2-caption a2-muted a2-mono">{c.pagePath}</span>
      {forgotten ? (
        <p role="status" className="a2-caption a2-muted">
          {tx.forgetRequested}
        </p>
      ) : (
        <div className="a2-row a2-gap-sm">
          <UiButton label={tx.edit} size="sm" onClick={() => fire(act('agent.send', { request: 'memory.edit', pagePath: c.pagePath }))} />
          <UiButton
            label={tx.forget}
            size="sm"
            variant="danger"
            onClick={() => {
              fire(act('memory.forget', { pagePath: c.pagePath }));
              setForgotten(true);
            }}
          />
        </div>
      )}
    </div>
  );
}

export function HandoffCard({ c }: { c: ComponentOf<'HandoffCard'> }) {
  const { tx } = useI18n();
  return (
    <div className="a2-tarry-card a2-col a2-gap-sm">
      <div className="a2-row a2-gap-sm a2-align-center">
        <UiBadge text={ENGINE_NAMES[c.fromEngine]} />
        <Icon name="arrow-right" size={16} label={tx.handoffFrom} />
        <UiBadge text={ENGINE_NAMES[c.toEngine]} tone="info" />
        <span className="a2-label">{tx.handoff}</span>
      </div>
      <p className="a2-text a2-text-body">{c.summary}</p>
      {c.nextSteps.length > 0 && (
        <ol className="a2-steps-list">
          {c.nextSteps.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ol>
      )}
    </div>
  );
}

const CALL_STATUS = {
  pending: { text: 'callPending', tone: 'neutral' },
  running: { text: 'callRunning', tone: 'info' },
  done: { text: 'callDone', tone: 'success' },
  error: { text: 'callError', tone: 'danger' },
} as const;

export function ToolCallSummary({ c }: { c: ComponentOf<'ToolCallSummary'> }) {
  const { tx } = useI18n();
  const failed = c.calls.filter((x) => x.status === 'error').length;
  return (
    <div className="a2-tarry-card">
      <UiCollapsible
        defaultOpen={c.calls.length <= 3 || failed > 0}
        trigger={
          <span className="a2-label">
            {tx.toolCallsRan(c.calls.length, failed)}
          </span>
        }
      >
        <ul className="a2-col a2-gap-sm" role="list">
          {c.calls.map((call, i) => (
            <li key={i} className="a2-col">
              <span className="a2-row a2-gap-sm a2-align-center">
                <span className="a2-mono">{call.name}</span>
                <UiBadge text={tx[CALL_STATUS[call.status].text]} tone={CALL_STATUS[call.status].tone} />
              </span>
              {call.detail && <span className="a2-caption a2-muted">{call.detail}</span>}
            </li>
          ))}
        </ul>
      </UiCollapsible>
    </div>
  );
}

/** Classifies unified-diff lines. */
export function diffLines(diff: string): Array<{ kind: 'add' | 'del' | 'hunk' | 'meta' | 'ctx'; text: string }> {
  return diff.split('\n').map((text) => {
    if (text.startsWith('@@')) return { kind: 'hunk', text };
    if (text.startsWith('+++') || text.startsWith('---') || text.startsWith('diff ') || text.startsWith('index ')) return { kind: 'meta', text };
    if (text.startsWith('+')) return { kind: 'add', text };
    if (text.startsWith('-')) return { kind: 'del', text };
    return { kind: 'ctx', text };
  });
}

export function DiffView({ c }: { c: ComponentOf<'DiffView'> }) {
  const { tx } = useI18n();
  const lines = diffLines(c.diff);
  return (
    <figure className="a2-codeblock a2-diff">
      <figcaption className="a2-codeblock-head">
        <span className="a2-mono a2-caption">{c.filename}</span>
      </figcaption>
      <pre tabIndex={0}>
        <code>
          {lines.map((l, i) => (
            <span key={i} className={`a2-diff-line a2-diff-${l.kind}`}>
              {l.kind === 'add' && <span className="a2-sr-only">{tx.diffAdded}</span>}
              {l.kind === 'del' && <span className="a2-sr-only">{tx.diffRemoved}</span>}
              {l.text}
              {'\n'}
            </span>
          ))}
        </code>
      </pre>
    </figure>
  );
}

// ---------------------------------------------------------------- confirm

const RISK = {
  low: { tone: 'info', label: 'riskLow' },
  medium: { tone: 'warning', label: 'riskMedium' },
  high: { tone: 'danger', label: 'riskHigh' },
} as const;

/**
 * Approval card for risky actions. Nothing is raised until the user clicks one of the two buttons:
 * no auto-focus, no timer, no keyboard shortcut. `high` risk shows the danger tone.
 */
export function ConfirmAction({ c }: { c: ComponentOf<'ConfirmAction'> }) {
  const { tx } = useI18n();
  const fire = useFireAction();
  const titleId = useId();
  const descId = useId();
  const [decision, setDecision] = useState<'approved' | 'rejected' | null>(null);
  const risk = RISK[c.risk];
  const decide = (d: 'approved' | 'rejected') => {
    if (decision) return;
    setDecision(d);
    fire(act(d === 'approved' ? 'confirm.approve' : 'confirm.reject', { componentId: c.id, risk: c.risk }));
  };
  return (
    <section
      className={`a2-confirm a2-confirm-${c.risk}`}
      role="group"
      aria-labelledby={titleId}
      aria-describedby={descId}
      data-risk={c.risk}
      data-tone={risk.tone}
      style={{ borderColor: `var(--a2-tone-${risk.tone}-solid)`, background: `var(--a2-tone-${risk.tone}-bg)` }}
    >
      <header className="a2-row a2-gap-sm a2-align-center">
        <Icon name={c.risk === 'low' ? 'info' : 'warning'} size={20} style={{ color: `var(--a2-tone-${risk.tone}-solid)` }} />
        <h3 id={titleId} className="a2-card-title">
          {c.title}
        </h3>
        <UiBadge text={tx.riskLabel(tx[risk.label])} tone={risk.tone} />
      </header>
      <p id={descId} className="a2-text a2-text-body">
        {c.description}
      </p>
      {decision ? (
        <p role="status" className="a2-label">
          {decision === 'approved' ? tx.approved : tx.rejected}
        </p>
      ) : (
        <div className="a2-row a2-gap-sm">
          <UiButton label={c.confirm} variant={c.risk === 'high' ? 'danger' : 'primary'} onClick={() => decide('approved')} />
          <UiButton label={c.cancel} variant="secondary" onClick={() => decide('rejected')} />
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- secure cards (identity, captcha)

type SecureField = ComponentOf<'IdentityRequest'>['fields'][number];

function isRealDate(yyyymmdd: string): boolean {
  const y = Number(yyyymmdd.slice(0, 4));
  const m = Number(yyyymmdd.slice(4, 6));
  const d = Number(yyyymmdd.slice(6, 8));
  const dt = new Date(Date.UTC(y, m - 1, d));
  return y >= 1900 && dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** The value a field would be sealed with, or null while it is not valid yet. */
function cleanField(field: SecureField, raw: string): string | null {
  const v = raw.trim();
  switch (field) {
    case 'name':
      return v ? v : null;
    case 'birthdate':
      return /^\d{8}$/.test(v) && isRealDate(v) ? v : null;
    case 'phone': {
      const digits = v.replace(/\D/g, '');
      return /^01\d{9}$/.test(digits) ? digits : null;
    }
    case 'carrier':
      return (GOV_CARRIERS as readonly string[]).includes(v) ? v : null;
  }
}

/**
 * Seals the typed values with the host's `sealSecret` and raises `secure.submit` with the sealed string only.
 * Typed values live in the callers' component state: never in the data model, never in an action context.
 */
function useSecureSend(componentId: string) {
  const { tx } = useI18n();
  const { sealSecret } = useEnv();
  const fire = useFireAction(componentId);
  const busy = useRef(false);
  const [state, setState] = useState<SecureState>('idle');
  const send = async (payload: unknown): Promise<boolean> => {
    if (busy.current || !sealSecret) return false;
    busy.current = true; // set before awaiting so a double click seals once
    setState('sending');
    try {
      const sealed = await sealSecret(payload);
      fire(act('secure.submit', { sealed }));
      setState('sent');
      return true;
    } catch {
      busy.current = false;
      setState('failed');
      return false;
    }
  };
  const cancel = () => {
    if (busy.current) return;
    busy.current = true;
    setState('cancelled');
    fire({ event: { name: 'secure.cancel' } });
  };
  return { tx, canSend: Boolean(sealSecret), state, send, cancel };
}

type SecureState = 'idle' | 'sending' | 'sent' | 'cancelled' | 'failed';

function SecureFooter({ send, canSend, state, cancel, ready }: { send: () => void; canSend: boolean; state: SecureState; cancel: () => void; ready: boolean }) {
  const { tx } = useI18n();
  return (
    <>
      {!canSend && (
        <p role="note" className="a2-caption a2-muted">
          {tx.secureNoSeal}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="a2-caption">
          {tx.secureFailed}
        </p>
      )}
      <div className="a2-row a2-gap-sm">
        <UiButton label={tx.secureSend} variant="primary" isDisabled={!canSend || !ready || state === 'sending'} onClick={send} />
        <UiButton label={tx.secureCancel} variant="secondary" isDisabled={state === 'sending'} onClick={cancel} />
      </div>
    </>
  );
}

export function IdentityRequest({ c }: { c: ComponentOf<'IdentityRequest'> }) {
  const titleId = useId();
  const baseId = useId();
  const { tx, canSend, state, send, cancel } = useSecureSend(c.id);
  const known = c.recommended !== undefined && c.methods.some((m) => m.id === c.recommended);
  const methods = known ? [...c.methods.filter((m) => m.id === c.recommended), ...c.methods.filter((m) => m.id !== c.recommended)] : c.methods;
  const [method, setMethod] = useState(methods[0]?.id ?? '');
  const [values, setValues] = useState<Partial<Record<SecureField, string>>>({});
  const labels: Record<SecureField, string> = { name: tx.fieldName, birthdate: tx.fieldBirthdate, phone: tx.fieldPhone, carrier: tx.fieldCarrier };
  const cleaned = c.fields.map((f) => [f, cleanField(f, values[f] ?? '')] as const);
  const ready = method !== '' && cleaned.every(([, v]) => v !== null);
  const set = (f: SecureField, v: string) => setValues((cur) => ({ ...cur, [f]: v }));
  const submit = async () => {
    if (!ready) return;
    const out: Record<string, string> = {};
    for (const [f, v] of cleaned) out[f] = v as string;
    if (await send({ method, values: out })) setValues({});
  };
  const done = state === 'sent' || state === 'cancelled';
  return (
    <section className="a2-card a2-secure" role="group" aria-labelledby={titleId} data-site={c.site}>
      <h3 id={titleId} className="a2-card-title">
        {c.title}
      </h3>
      <p className="a2-caption a2-muted">{c.document}</p>
      {done ? (
        <p role="status" className="a2-label">
          {state === 'sent' ? tx.secureSent : tx.rejected}
        </p>
      ) : (
        <form
          className="a2-col a2-gap-sm"
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <p className="a2-caption a2-muted">{tx.secureNote}</p>
          <div className="a2-col a2-gap-xs" role="radiogroup" aria-label={tx.secureMethod}>
            {methods.map((m) => (
              <label key={m.id} className="a2-row a2-gap-xs a2-align-center">
                <input type="radio" name={`${baseId}-method`} value={m.id} checked={method === m.id} onChange={() => setMethod(m.id)} />
                <span>{m.label}</span>
                {known && m.id === c.recommended && <UiBadge text={tx.secureRecent} tone="info" />}
              </label>
            ))}
          </div>
          {c.fields.map((f) => {
            const id = `${baseId}-${f}`;
            return (
              <div key={f} className="a2-field">
                <label htmlFor={id} className="a2-label">
                  {labels[f]}
                </label>
                {f === 'carrier' ? (
                  <select id={id} className="a2-input" value={values.carrier ?? ''} onChange={(e) => set('carrier', e.target.value)}>
                    <option value="">{tx.selectPlaceholder}</option>
                    {GOV_CARRIERS.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id={id}
                    className="a2-input"
                    type="text"
                    autoComplete="off"
                    value={values[f] ?? ''}
                    inputMode={f === 'phone' ? 'tel' : f === 'birthdate' ? 'numeric' : 'text'}
                    {...(f === 'birthdate' ? { maxLength: 8 } : {})}
                    onChange={(e) => set(f, e.target.value)}
                  />
                )}
              </div>
            );
          })}
          <SecureFooter send={() => void submit()} canSend={canSend} state={state} cancel={cancel} ready={ready} />
        </form>
      )}
    </section>
  );
}

export function CaptchaRequest({ c }: { c: ComponentOf<'CaptchaRequest'> }) {
  const titleId = useId();
  const inputId = useId();
  const { tx, canSend, state, send, cancel } = useSecureSend(c.id);
  const [code, setCode] = useState('');
  const pngOk = c.image.startsWith('data:image/png;base64,');
  const ready = pngOk && code.trim() !== '';
  const submit = async () => {
    if (!ready) return;
    if (await send({ values: { captcha: code.trim() } })) setCode('');
  };
  const done = state === 'sent' || state === 'cancelled';
  return (
    <section className="a2-card a2-secure" role="group" aria-labelledby={titleId}>
      <h3 id={titleId} className="a2-card-title">
        {c.title}
      </h3>
      {done ? (
        <p role="status" className="a2-label">
          {state === 'sent' ? tx.secureSent : tx.rejected}
        </p>
      ) : (
        <form
          className="a2-col a2-gap-sm"
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {pngOk && <img src={c.image} alt={tx.captchaAlt} style={{ maxWidth: '100%', height: 'auto' }} />}
          <div className="a2-field">
            <label htmlFor={inputId} className="a2-label">
              {tx.captchaInput}
            </label>
            <input id={inputId} className="a2-input" type="text" autoComplete="off" value={code} disabled={!pngOk} onChange={(e) => setCode(e.target.value)} />
          </div>
          <SecureFooter send={() => void submit()} canSend={canSend} state={state} cancel={cancel} ready={ready} />
        </form>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- briefing

function Count({ n }: { n: number }) {
  return <span className="a2-caption a2-muted">{n}</span>;
}

function BriefSection({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <section className="a2-col a2-gap-sm">
      <h4 className="a2-agenda-day">
        {title} <Count n={count} />
      </h4>
      {children}
    </section>
  );
}

export function DailyBriefing({ c }: { c: ComponentOf<'DailyBriefing'> }) {
  const { tx, lang } = useI18n();
  const provider = useProvider();
  const now = useNow(60_000);
  const day = new Date(`${c.date}T00:00:00`);
  const data = useProviderValue(
    provider,
    (p) => {
      const events = p.listEvents?.({ from: day.toISOString(), to: addDays(day, 1).toISOString() });
      const todos = p.listTodos?.({});
      const bookmarks = p.listBookmarks?.({ unreadOnly: true });
      if (!events && !todos && !bookmarks) return undefined;
      const dayStart = day.getTime();
      const dayEnd = addDays(day, 1).getTime();
      const due = (todos ?? []).filter((t) => {
        if (t.done || !t.due_at) return false;
        const d = Date.parse(t.due_at);
        return d < dayEnd; // due that day or overdue
      });
      return {
        events: [...(events ?? [])].sort((a, b) => a.start_at.localeCompare(b.start_at)),
        todos: filterTodos(due, 'all', dayStart),
        bookmarks: (bookmarks ?? []).slice(0, 5),
      };
    },
    [c.date],
  );
  if (!provider || !data) return <Unavailable what={tx.whatBriefing} />;
  return (
    <div className="a2-tarry-card a2-col a2-gap-md">
      <h3 className="a2-card-title">{tx.briefingTitle(formatShortDate(day, lang))}</h3>
      <BriefSection title={tx.briefEvents} count={data.events.length}>
        {data.events.length === 0 ? <p className="a2-caption a2-muted">{tx.noEvents}</p> : data.events.map((e) => <EventBody key={e.id} event={e} provider={provider} />)}
      </BriefSection>
      <BriefSection title={tx.briefTodos} count={data.todos.length}>
        {data.todos.length === 0 ? (
          <p className="a2-caption a2-muted">{tx.briefNoTodos}</p>
        ) : (
          data.todos.map((t) => <TodoRow key={t.id} todo={t} provider={provider} nowMs={now} />)
        )}
      </BriefSection>
      <BriefSection title={tx.briefBookmarks} count={data.bookmarks.length}>
        {data.bookmarks.length === 0 ? (
          <p className="a2-caption a2-muted">{tx.briefNoBookmarks}</p>
        ) : (
          data.bookmarks.map((b) => <BookmarkRow key={b.id} bookmark={b} provider={provider} />)
        )}
      </BriefSection>
    </div>
  );
}
