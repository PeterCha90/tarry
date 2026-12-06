/** Tarry-specific components. Agents send ids; live data comes from the injected TarryDataProvider. */
import { useId, useState, type ReactNode } from 'react';
import type { Action, ComponentOf } from '@tarry/a2ui';
import { formatDurationKo, formatRemaining, reminderOffsetLabel, offsetFromInput, canAddReminder, MAX_REMINDERS_PER_ITEM, DEFAULT_REMINDER_OFFSETS_MIN } from '@tarry/shared';
import type { Bookmark, CalendarEvent, Todo } from '@tarry/shared';
import { useBinding, useEnv, useFireAction } from '../env.js';
import { addDays, formatBytes, formatDateTime, formatShortDate, formatTime, startOfDay, toDateKey, useNow } from '../format.js';
import { Icon } from '../icons.js';
import { ExternalLink } from '../external.js';
import { useProviderValue, type TarryDataProvider } from '../provider.js';
import { UiBadge, UiBanner, UiButton, UiCollapsible, UiEmptyState, UiStatusDot } from '../ui.js';
import { isoToLocalInput, localInputToIso } from './inputs.js';

// ---------------------------------------------------------------- helpers

function Unavailable({ what }: { what: string }) {
  return (
    <span className="a2-fallback" role="note">
      {what} 데이터를 불러올 수 없어요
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
        aria-label={`${todo.title} ${todo.done ? '완료 취소' : '완료'}`}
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
              {todo.done ? formatDateTime(new Date(dueMs)) : formatRemaining(dueMs - nowMs, 'due')}
            </span>
          )}
          {provider.setTodoDueAt && <DueEditor todo={todo} provider={provider} />}
        </div>
      </div>
    </div>
  );
}

function DueEditor({ todo, provider }: { todo: Todo; provider: TarryDataProvider }) {
  const id = useId();
  return (
    <span className="a2-due-edit">
      <label htmlFor={id} className="a2-sr-only">
        {todo.title} 마감일 수정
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
  const provider = useProvider();
  const todo = useProviderValue(provider, (p) => p.getTodo(c.todoId), [c.todoId]);
  const now = useNow(60_000);
  if (!provider) return <Unavailable what="할 일" />;
  if (!todo) return <span className="a2-fallback" role="note">할 일을 찾을 수 없어요 (삭제되었을 수 있어요)</span>;
  return (
    <div className="a2-tarry-card">
      <TodoRow todo={todo} provider={provider} nowMs={now} />
    </div>
  );
}

export function TodoList({ c }: { c: ComponentOf<'TodoList'> }) {
  const provider = useProvider();
  const now = useNow(60_000);
  const filter = c.filter ?? 'all';
  const todos = useProviderValue(
    provider,
    (p) => (p.listTodos ? filterTodos(p.listTodos(c.categoryId ? { categoryId: c.categoryId } : {}), filter, Date.now()) : undefined),
    [c.categoryId, filter],
  );
  if (!provider?.listTodos || !todos) return <Unavailable what="할 일 목록" />;
  const shown = todos.slice(0, c.limit ?? 20);
  if (shown.length === 0) return <UiEmptyState title="해당하는 할 일이 없어요" />;
  return (
    <ul className="a2-list a2-tarry-list" role="list" aria-label="할 일 목록">
      {shown.map((t) => (
        <li key={t.id}>
          <TodoRow todo={t} provider={provider} nowMs={now} />
        </li>
      ))}
      {todos.length > shown.length && <li className="a2-caption a2-muted">외 {todos.length - shown.length}개</li>}
    </ul>
  );
}

export function TodoQuickAdd({ c }: { c: ComponentOf<'TodoQuickAdd'> }) {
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
          할 일
        </label>
        <input id={titleId} className="a2-input" required value={title} disabled={sent} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div className="a2-row a2-gap-md a2-wrap">
        {categories && categories.length > 0 && (
          <div className="a2-field">
            <label htmlFor={catId} className="a2-label">
              카테고리
            </label>
            <select id={catId} className="a2-input" value={categoryId} disabled={sent} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">없음</option>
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
            마감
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
        <UiButton label={sent ? '추가 요청함' : '추가'} variant="primary" type="submit" isDisabled={sent || title.trim() === ''} />
        {sent && (
          <span role="status" className="a2-caption a2-muted">
            할 일 추가를 요청했어요
          </span>
        )}
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- bookmark

function BookmarkRow({ bookmark, provider }: { bookmark: Bookmark; provider: TarryDataProvider }) {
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
          {!bookmark.is_read && <UiBadge text="안 읽음" tone="info" />}
          {!bookmark.is_read && (
            <button type="button" className="a2-link-btn" onClick={() => fire(act('bookmark.markRead', { bookmarkId: bookmark.id }))}>
              읽음으로 표시
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function BookmarkCard({ c }: { c: ComponentOf<'BookmarkCard'> }) {
  const provider = useProvider();
  const bookmark = useProviderValue(provider, (p) => p.getBookmark(c.bookmarkId), [c.bookmarkId]);
  if (!provider) return <Unavailable what="북마크" />;
  if (!bookmark) return <span className="a2-fallback" role="note">북마크를 찾을 수 없어요</span>;
  return (
    <div className="a2-tarry-card">
      <BookmarkRow bookmark={bookmark} provider={provider} />
    </div>
  );
}

export function BookmarkList({ c }: { c: ComponentOf<'BookmarkList'> }) {
  const provider = useProvider();
  const list = useProviderValue(
    provider,
    (p) => p.listBookmarks?.({ ...(c.categoryId ? { categoryId: c.categoryId } : {}), ...(c.unreadOnly ? { unreadOnly: true } : {}) }),
    [c.categoryId, c.unreadOnly],
  );
  if (!provider?.listBookmarks || !list) return <Unavailable what="북마크 목록" />;
  const shown = list.slice(0, c.limit ?? 10);
  if (shown.length === 0) return <UiEmptyState title="북마크가 없어요" />;
  return (
    <ul className="a2-list a2-tarry-list" role="list" aria-label="북마크 목록">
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

function eventTimeLabel(e: CalendarEvent): string {
  const s = new Date(e.start_at);
  const en = new Date(e.end_at);
  if (e.all_day) return '종일';
  const sameDay = toDateKey(s) === toDateKey(en);
  return sameDay ? `${formatTime(s)} – ${formatTime(en)}` : `${formatDateTime(s)} – ${formatDateTime(en)}`;
}

function EventBody({ event, provider, withEdit }: { event: CalendarEvent; provider: TarryDataProvider; withEdit?: boolean }) {
  const fire = useFireAction();
  const reminders = provider.listReminders?.('event', event.id) ?? [];
  return (
    <div className="a2-event">
      <Icon name="calendar" size={18} />
      <div className="a2-col a2-event-body">
        <span className="a2-event-title">{event.title}</span>
        <span className="a2-caption a2-muted">
          <time dateTime={event.start_at}>{formatShortDate(new Date(event.start_at))}</time> · {eventTimeLabel(event)}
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
                <Icon name="bell" size={12} /> {reminderOffsetLabel(r.offset_min)}
              </span>
            ))}
          </span>
        )}
      </div>
      {withEdit && (
        <button type="button" className="a2-link-btn" onClick={() => fire(act('event.update', { eventId: event.id }))}>
          수정
        </button>
      )}
    </div>
  );
}

export function EventCard({ c }: { c: ComponentOf<'EventCard'> }) {
  const provider = useProvider();
  const event = useProviderValue(provider, (p) => p.getEvent(c.eventId), [c.eventId]);
  if (!provider) return <Unavailable what="일정" />;
  if (!event) return <span className="a2-fallback" role="note">일정을 찾을 수 없어요</span>;
  return (
    <div className="a2-tarry-card">
      <EventBody event={event} provider={provider} withEdit />
    </div>
  );
}

export function AgendaView({ c }: { c: ComponentOf<'AgendaView'> }) {
  const provider = useProvider();
  const days = c.days ?? 1;
  const start = new Date(`${c.date}T00:00:00`);
  const events = useProviderValue(
    provider,
    (p) => p.listEvents?.({ from: start.toISOString(), to: addDays(start, days).toISOString() }),
    [c.date, days],
  );
  if (!provider?.listEvents || !events) return <Unavailable what="일정" />;
  return (
    <div className="a2-col a2-gap-md" role="list" aria-label="일정 보기">
      {Array.from({ length: days }, (_, i) => {
        const day = addDays(start, i);
        const key = toDateKey(day);
        const todays = events
          .filter((e) => (e.all_day ? toDateKey(new Date(e.start_at)) === key : e.start_at < addDays(day, 1).toISOString() && e.end_at > day.toISOString()))
          .sort((a, b) => a.start_at.localeCompare(b.start_at));
        return (
          <section key={key} role="listitem" className="a2-col a2-gap-sm">
            <h4 className="a2-agenda-day">{formatShortDate(day)}</h4>
            {todays.length === 0 ? (
              <p className="a2-caption a2-muted">일정이 없어요</p>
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
        {year}년 {month + 1}월
      </caption>
      <thead>
        <tr>
          {['일', '월', '화', '수', '목', '금', '토'].map((d) => (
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
                  {has && <span className="a2-sr-only"> (일정 있음)</span>}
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
  const name = useId();
  const fire = useFireAction();
  const [value, set] = useBinding<{ start: string; end: string }>(c.bind);
  return (
    <fieldset className="a2-fieldset">
      <legend className="a2-label">빈 시간 선택</legend>
      <div className="a2-col a2-gap-sm" role="radiogroup">
        {c.slots.map((s) => {
          const on = value?.start === s.start && value?.end === s.end;
          const label = `${formatShortDate(new Date(s.start))} ${formatTime(new Date(s.start))} – ${formatTime(new Date(s.end))}`;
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
          label="이 시간으로 일정 만들기"
          variant="primary"
          isDisabled={!value}
          onClick={() => value && fire(act('event.create', { start: value.start, end: value.end }))}
        />
      </div>
    </fieldset>
  );
}

export function ConflictNotice({ c }: { c: ComponentOf<'ConflictNotice'> }) {
  const provider = useProvider();
  const events = useProviderValue(provider, (p) => c.eventIds.map((id) => p.getEvent(id)), [c.eventIds]);
  const found = (events ?? []).filter((e): e is CalendarEvent => e !== undefined);
  const body = found.length
    ? found.map((e) => `${e.title} (${formatShortDate(new Date(e.start_at))} ${eventTimeLabel(e)})`).join(' · ')
    : `일정 ${c.eventIds.length}개가 서로 겹쳐요`;
  return <UiBanner tone="warning" title="일정이 겹쳐요" body={body} />;
}

export function ReminderEditor({ c }: { c: ComponentOf<'ReminderEditor'> }) {
  const provider = useProvider();
  const valueId = useId();
  const unitId = useId();
  const reminders = useProviderValue(provider, (p) => p.listReminders?.(c.targetType, c.targetId), [c.targetType, c.targetId]);
  const [amount, setAmount] = useState(String(DEFAULT_REMINDER_OFFSETS_MIN[0] ? DEFAULT_REMINDER_OFFSETS_MIN[0] / 60 : 2));
  const [unit, setUnit] = useState<'minute' | 'hour' | 'day'>('hour');
  const [error, setError] = useState<string | null>(null);
  if (!provider?.listReminders || !reminders) return <Unavailable what="알림" />;
  const editable = Boolean(provider.addReminder && provider.removeReminder);
  const sorted = [...reminders].sort((a, b) => b.offset_min - a.offset_min);
  const add = () => {
    const offset = offsetFromInput(Number(amount), unit);
    if (offset === null) return setError('올바른 시간을 입력해 주세요');
    if (reminders.some((r) => r.offset_min === offset)) return setError('이미 있는 알림이에요');
    if (!canAddReminder(reminders.length)) return setError(`알림은 최대 ${MAX_REMINDERS_PER_ITEM}개까지 둘 수 있어요`);
    setError(null);
    void provider.addReminder?.(c.targetType, c.targetId, offset);
  };
  return (
    <div className="a2-tarry-card a2-col a2-gap-sm">
      <span className="a2-label">알림 ({reminders.length}/{MAX_REMINDERS_PER_ITEM})</span>
      {sorted.length === 0 ? (
        <p className="a2-caption a2-muted">설정된 알림이 없어요</p>
      ) : (
        <ul className="a2-row a2-gap-sm a2-wrap" role="list">
          {sorted.map((r) => (
            <li key={r.id} className="a2-chip">
              <Icon name="bell" size={14} />
              <span>{reminderOffsetLabel(r.offset_min)}</span>
              {editable && (
                <button
                  type="button"
                  className="a2-chip-x"
                  aria-label={`${reminderOffsetLabel(r.offset_min)} 알림 삭제`}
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
              간격
            </label>
            <input id={valueId} className="a2-input a2-input-sm" type="number" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          <div className="a2-field">
            <label htmlFor={unitId} className="a2-caption a2-muted">
              단위
            </label>
            <select id={unitId} className="a2-input a2-input-sm" value={unit} onChange={(e) => setUnit(e.target.value as typeof unit)}>
              <option value="minute">분 전</option>
              <option value="hour">시간 전</option>
              <option value="day">일 전</option>
            </select>
          </div>
          <UiButton label="알림 추가" size="sm" onClick={add} isDisabled={!canAddReminder(reminders.length)} />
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
  const provider = useProvider();
  const transfer = useProviderValue(provider, (p) => p.getFileTransfer?.(c.transferId), [c.transferId]);
  const devices = useProviderValue(provider, (p) => p.listDevices?.() ?? [], []);
  const now = useNow(60_000);
  if (!provider?.getFileTransfer) return <Unavailable what="파일" />;
  if (!transfer) return <span className="a2-fallback" role="note">파일을 찾을 수 없어요 (만료되었을 수 있어요)</span>;
  const expiresMs = Date.parse(transfer.expires_at);
  const remainingMin = Math.floor((expiresMs - now) / 60_000);
  const nameOf = (id: string) => devices?.find((d) => d.id === id)?.name ?? '기기';
  return (
    <div className="a2-tarry-card a2-col a2-gap-sm">
      <div className="a2-row a2-gap-sm a2-align-center">
        <Icon name="file" size={20} />
        <div className="a2-col">
          <span className="a2-event-title">{transfer.file_name ?? '이름 없는 파일'}</span>
          <span className="a2-caption a2-muted">{formatBytes(transfer.size)}</span>
        </div>
      </div>
      {transfer.target_device_ids.length > 0 && (
        <ul className="a2-col a2-gap-xs" role="list" aria-label="기기별 수신 상태">
          {transfer.target_device_ids.map((id) => {
            const got = transfer.acked_device_ids.includes(id);
            return (
              <li key={id} className="a2-row a2-gap-sm a2-align-center">
                <UiBadge text={got ? '받음' : '대기 중'} tone={got ? 'success' : 'neutral'} />
                <span className="a2-caption">{nameOf(id)}</span>
              </li>
            );
          })}
        </ul>
      )}
      <span className="a2-caption a2-muted">{remainingMin > 0 ? `${formatDurationKo(remainingMin)} 뒤 만료돼요` : '만료되었어요'}</span>
    </div>
  );
}

export function EngineStatus(_: { c: ComponentOf<'EngineStatus'> }) {
  const provider = useProvider();
  const status = useProviderValue(provider, (p) => p.getEngineStatus?.(), []);
  if (!provider?.getEngineStatus || !status) return <Unavailable what="엔진 상태" />;
  return (
    <div className="a2-tarry-card a2-col a2-gap-sm">
      <span className="a2-row a2-gap-sm a2-align-center">
        <UiStatusDot status={status.coreOnline ? 'online' : 'offline'} label={status.coreOnline ? 'Core PC 온라인' : 'Core PC 오프라인'} />
        <span className="a2-text a2-text-label">{status.coreOnline ? 'Core PC 온라인' : 'Core PC 오프라인'}</span>
      </span>
      <ul className="a2-row a2-gap-sm a2-wrap" role="list" aria-label="사용 가능한 엔진">
        {status.engines.map((e) => (
          <li key={e.id}>
            <UiBadge text={`${ENGINE_NAMES[e.id]}${e.available ? '' : ' (사용 불가)'}`} tone={e.available ? 'success' : 'neutral'} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function MemoryCard({ c }: { c: ComponentOf<'MemoryCard'> }) {
  const fire = useFireAction();
  const [forgotten, setForgotten] = useState(false);
  return (
    <div className="a2-tarry-card a2-col a2-gap-sm">
      <div className="a2-row a2-gap-sm a2-align-center">
        <Icon name="sparkles" size={18} />
        <span className="a2-label">이걸 기억했어요</span>
      </div>
      <blockquote className="a2-memory-excerpt">{c.excerpt}</blockquote>
      <span className="a2-caption a2-muted a2-mono">{c.pagePath}</span>
      {forgotten ? (
        <p role="status" className="a2-caption a2-muted">
          잊도록 요청했어요
        </p>
      ) : (
        <div className="a2-row a2-gap-sm">
          <UiButton label="수정" size="sm" onClick={() => fire(act('agent.send', { request: 'memory.edit', pagePath: c.pagePath }))} />
          <UiButton
            label="잊기"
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
  return (
    <div className="a2-tarry-card a2-col a2-gap-sm">
      <div className="a2-row a2-gap-sm a2-align-center">
        <UiBadge text={ENGINE_NAMES[c.fromEngine]} />
        <Icon name="arrow-right" size={16} label="에서" />
        <UiBadge text={ENGINE_NAMES[c.toEngine]} tone="info" />
        <span className="a2-label">인수인계</span>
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
  pending: { text: '대기', tone: 'neutral' },
  running: { text: '실행 중', tone: 'info' },
  done: { text: '완료', tone: 'success' },
  error: { text: '실패', tone: 'danger' },
} as const;

export function ToolCallSummary({ c }: { c: ComponentOf<'ToolCallSummary'> }) {
  const failed = c.calls.filter((x) => x.status === 'error').length;
  return (
    <div className="a2-tarry-card">
      <UiCollapsible
        defaultOpen={c.calls.length <= 3 || failed > 0}
        trigger={
          <span className="a2-label">
            PC에서 {c.calls.length}개 작업을 실행했어요{failed > 0 ? ` (실패 ${failed})` : ''}
          </span>
        }
      >
        <ul className="a2-col a2-gap-sm" role="list">
          {c.calls.map((call, i) => (
            <li key={i} className="a2-col">
              <span className="a2-row a2-gap-sm a2-align-center">
                <span className="a2-mono">{call.name}</span>
                <UiBadge text={CALL_STATUS[call.status].text} tone={CALL_STATUS[call.status].tone} />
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
              {l.kind === 'add' && <span className="a2-sr-only">추가: </span>}
              {l.kind === 'del' && <span className="a2-sr-only">삭제: </span>}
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
  low: { tone: 'info', label: '낮음' },
  medium: { tone: 'warning', label: '보통' },
  high: { tone: 'danger', label: '높음' },
} as const;

/**
 * Approval card for risky actions. Nothing is raised until the user clicks one of the two buttons:
 * no auto-focus, no timer, no keyboard shortcut. `high` risk shows the danger tone.
 */
export function ConfirmAction({ c }: { c: ComponentOf<'ConfirmAction'> }) {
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
        <UiBadge text={`위험도 ${risk.label}`} tone={risk.tone} />
      </header>
      <p id={descId} className="a2-text a2-text-body">
        {c.description}
      </p>
      {decision ? (
        <p role="status" className="a2-label">
          {decision === 'approved' ? '승인했어요' : '취소했어요'}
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
  if (!provider || !data) return <Unavailable what="오늘 브리핑" />;
  return (
    <div className="a2-tarry-card a2-col a2-gap-md">
      <h3 className="a2-card-title">{formatShortDate(day)} 브리핑</h3>
      <BriefSection title="일정" count={data.events.length}>
        {data.events.length === 0 ? <p className="a2-caption a2-muted">일정이 없어요</p> : data.events.map((e) => <EventBody key={e.id} event={e} provider={provider} />)}
      </BriefSection>
      <BriefSection title="마감 할 일" count={data.todos.length}>
        {data.todos.length === 0 ? (
          <p className="a2-caption a2-muted">마감이 임박한 할 일이 없어요</p>
        ) : (
          data.todos.map((t) => <TodoRow key={t.id} todo={t} provider={provider} nowMs={now} />)
        )}
      </BriefSection>
      <BriefSection title="안 읽은 북마크" count={data.bookmarks.length}>
        {data.bookmarks.length === 0 ? (
          <p className="a2-caption a2-muted">안 읽은 북마크가 없어요</p>
        ) : (
          data.bookmarks.map((b) => <BookmarkRow key={b.id} bookmark={b} provider={provider} />)
        )}
      </BriefSection>
    </div>
  );
}
