import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CSSProperties } from 'react';
import { allDayDates, allDayRange, ymdLocal, type CalendarEvent, type GoogleCalendar } from '@tarry/shared';
import { Icon } from '../../components/Icon';
import { MemoField } from '../../components/MemoField';
import { RemindersEditor } from '../../components/RemindersEditor';
import { Banner, Button, Card, ConfirmDialog, Field, IconButton, Input, Modal, PageHeader, Segmented, Select, Switch, errMessage, useToast } from '../../components/ui';
import { connectGoogleWithMail, useCalendar, useCoreStatus, useGmail, useReminders } from '../../data/hooks';
import { useNative } from '../../data/provider';
import { addDays, addMonths, formatDate, formatHour, formatTime, formatTime24, fromLocalInput, isSameDay, startOfDay, toLocalInput, weekdayName } from '../../lib/format';
import { eventColor, eventsOnDay, isEventWritable, isToday, layoutDay, monthMatrix, rangeLabel, visibleEvents, weekDays, writableCalendars, type CalendarView } from './calendarLogic';
import { useTheme } from '../../theme/ThemeProvider';
import { CalendarFilter } from './CalendarFilter';

const HOUR_PX = 52;

/** Gives an event chip its calendar color (primary / unknown calendars keep the default look). */
function colorProps(color: string | null): { className: string; style?: CSSProperties } {
  return color ? { className: ' ev-cal', style: { '--ev-color': color } as CSSProperties } : { className: '' };
}

/** Banner + button shown while the Google connection cannot list calendars. */
export function ReconnectBanner() {
  const { t } = useTranslation();
  const cal = useCalendar();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!cal.googleConnected || cal.canListCalendars) return null;
  return (
    <div className="cal-banner">
    <Banner
      tone="warning"
      icon="alert"
      action={
        <Button
          size="sm"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try { await cal.connectGoogle(); toast.show(t('calendar.reconnected')); }
            catch (e) { setError(errMessage(e)); }
            finally { setBusy(false); }
          }}
        >
          {t('calendar.reconnect')}
        </Button>
      }
    >
      {t('calendar.reconnectBanner')}{error ? ` (${error})` : ''}
    </Banner>
    </div>
  );
}

const VIEW_KEY = 'tarry.pc.calendarView';

function loadView(): CalendarView {
  try {
    const v = localStorage.getItem(VIEW_KEY);
    return v === 'month' || v === 'week' || v === 'day' ? v : 'month';
  } catch {
    return 'month';
  }
}

function saveView(v: CalendarView): void {
  try {
    localStorage.setItem(VIEW_KEY, v);
  } catch {
    // not persisted; still applied for this session
  }
}

export function CalendarScreen() {
  const { t } = useTranslation();
  const cal = useCalendar();
  const gmail = useGmail();
  // Gmail is an AI feature of the PC that runs it: anywhere else the calendar is all that is asked of Google
  const core = useCoreStatus();
  const aiHere = core.aiEnabled === true && core.isThisDeviceCore;
  const toast = useToast();
  const [view, setView] = useState<CalendarView>(loadView);
  const [anchor, setAnchor] = useState(() => new Date());
  const [editing, setEditing] = useState<{ event: CalendarEvent | null; start: Date } | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);

  // CAL-1: Google must be connected the first time the calendar is used.
  if (!cal.googleConnected) {
    return (
      <div className="page">
        <PageHeader title={t('nav.calendar')} />
        <div className="gate">
          <Card className="gate-card">
            <div className="gate-icon"><Icon name="calendar" size={30} /></div>
            <h2>{t('calendar.connectTitle')}</h2>
            <p className="muted">{t('calendar.connectBody')}</p>
            <ul className="gate-points small muted">
              <li><Icon name="check" size={14} /> {t(aiHere ? 'calendar.connectPoint1' : 'calendar.connectPoint1NoAi')}</li>
              <li><Icon name="check" size={14} /> {t('calendar.connectPoint2')}</li>
            </ul>
            {connectError && <Banner tone="danger" icon="alert">{connectError}</Banner>}
            <Button
              variant="primary"
              size="lg"
              loading={connecting}
              onClick={async () => {
                setConnecting(true);
                setConnectError(null);
                try {
                  const mail = aiHere ? await connectGoogleWithMail(cal, gmail) : (await cal.connectGoogle(), 'skipped');
                  toast.show(t(mail === 'started' ? 'calendar.connectedMailNext' : mail === 'failed' ? 'calendar.connectedMailFailed' : 'calendar.connected'));
                }
                catch (e) { setConnectError(errMessage(e)); }
                finally { setConnecting(false); }
              }}
            >
              {t('calendar.connect')}
            </Button>
          </Card>
        </div>
      </div>
    );
  }

  const events = visibleEvents(cal.events, cal.calendars);
  const step = (dir: -1 | 1) =>
    setAnchor((a) => (view === 'month' ? addMonths(a, dir) : addDays(a, dir * (view === 'week' ? 7 : 1))));

  const openNew = (day: Date, hour = 9) => {
    const s = startOfDay(day);
    s.setHours(hour, 0, 0, 0);
    setEditing({ event: null, start: s });
  };

  return (
    <div className="page">
      <PageHeader
        title={t('nav.calendar')}
        actions={<Button variant="primary" icon="plus" onClick={() => openNew(anchor)}>{t('calendar.new')}</Button>}
      />
      <ReconnectBanner />
      <div className="toolbar">
        <div className="row">
          <IconButton icon="chevron-left" label={t('common.previous')} onClick={() => step(-1)} />
          <IconButton icon="chevron-right" label={t('common.next')} onClick={() => step(1)} />
          <Button size="sm" onClick={() => setAnchor(new Date())}>{t('format.today')}</Button>
        </div>
        <h2 className="cal-range" aria-live="polite">{rangeLabel(view, anchor)}</h2>
        <div className="grow" />
        {cal.calendars.length > 1 && <CalendarFilter calendars={cal.calendars} setHidden={cal.setCalendarHidden} setSelected={cal.setCalendarSelected} />}
        <Segmented label={t('calendar.view')} value={view} onChange={(v) => { setView(v); saveView(v); }} items={[{ id: 'month', label: t('calendar.month') }, { id: 'week', label: t('calendar.week') }, { id: 'day', label: t('calendar.day') }]} />
      </div>

      <div className="cal-body">
        {view === 'month' ? (
          <MonthView anchor={anchor} events={events} calendars={cal.calendars} onDay={(d) => openNew(d)} onEvent={(e) => setEditing({ event: e, start: new Date(e.start_at) })} onMore={(d) => { setAnchor(d); setView('day'); /* a jump, not a preference: not saved */ }} />
        ) : (
          <TimeGrid days={view === 'week' ? weekDays(anchor) : [startOfDay(anchor)]} events={events} calendars={cal.calendars} onSlot={(d, h) => openNew(d, h)} onEvent={(e) => setEditing({ event: e, start: new Date(e.start_at) })} />
        )}
      </div>

      {editing && <EventEditor key={editing.event?.id ?? 'new'} event={editing.event} start={editing.start} onClose={() => setEditing(null)} />}
    </div>
  );
}

function MonthView({ anchor, events, calendars, onDay, onEvent, onMore }: { anchor: Date; events: CalendarEvent[]; calendars: GoogleCalendar[]; onDay: (d: Date) => void; onEvent: (e: CalendarEvent) => void; onMore: (d: Date) => void }) {
  const { t } = useTranslation();
  const rows = monthMatrix(anchor);
  return (
    <div className="month" role="grid" aria-label={t('calendar.monthly')}>
      <div className="month-head" role="row">
        {[0, 1, 2, 3, 4, 5, 6].map((i) => <div key={i} role="columnheader" className={i === 0 ? 'sun' : i === 6 ? 'sat' : ''}>{weekdayName(i)}</div>)}
      </div>
      <div className="month-grid">
        {rows.flat().map((d) => {
          const list = eventsOnDay(events, d);
          const out = d.getMonth() !== anchor.getMonth();
          return (
            <div key={d.toISOString()} role="gridcell" className={`mcell${out ? ' mcell-out' : ''}${isToday(d) ? ' mcell-today' : ''}`} onDoubleClick={() => onDay(d)}>
              <button type="button" className="mcell-num" aria-label={t('calendar.addOn', { date: formatDate(d, false) })} onClick={() => onDay(d)}>{d.getDate()}</button>
              <ul className="mcell-events">
                {list.slice(0, 3).map((e) => {
                  const col = colorProps(eventColor(e, calendars));
                  return (
                  <li key={e.id}>
                    <button type="button" className={`ev${e.all_day ? ' ev-allday' : ''}${col.className}`} style={col.style} onClick={() => onEvent(e)} title={e.title}>
                      {!e.all_day && <span className="ev-time">{formatTime24(new Date(e.start_at))}</span>}
                      <span className="truncate">{e.title}</span>
                    </button>
                  </li>
                  );
                })}
                {list.length > 3 && <li><button type="button" className="ev-more" onClick={() => onMore(d)}>{t('calendar.more', { count: list.length - 3 })}</button></li>}
              </ul>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function TimeGrid({ days, events, calendars, onSlot, onEvent }: { days: Date[]; events: CalendarEvent[]; calendars: GoogleCalendar[]; onSlot: (d: Date, hour: number) => void; onEvent: (e: CalendarEvent) => void }) {
  const { t } = useTranslation();
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scroller.current?.scrollTo({ top: 7.5 * HOUR_PX });
  }, [days.length]);
  const allDay = days.map((d) => eventsOnDay(events, d).filter((e) => e.all_day));
  const hasAllDay = allDay.some((l) => l.length > 0);
  const cols = `56px repeat(${days.length}, minmax(0, 1fr))`;
  return (
    <div className="tgrid" role="grid" aria-label={days.length === 1 ? t('calendar.daily') : t('calendar.weekly')}>
      <div className="tgrid-head" style={{ gridTemplateColumns: cols }}>
        <div />
        {days.map((d) => (
          <div key={d.toISOString()} className={`tgrid-day${isToday(d) ? ' tgrid-today' : ''}`} role="columnheader">
            <span className="muted small">{weekdayName(d.getDay())}</span>
            <strong>{d.getDate()}</strong>
          </div>
        ))}
      </div>
      {hasAllDay && (
        <div className="tgrid-allday" style={{ gridTemplateColumns: cols }}>
          <div className="muted small tgrid-label">{t('calendar.allDay')}</div>
          {allDay.map((list, i) => (
            <div key={i} className="tgrid-allday-cell">
              {list.map((e) => { const col = colorProps(eventColor(e, calendars)); return <button key={e.id} type="button" className={`ev ev-allday${col.className}`} style={col.style} onClick={() => onEvent(e)}><span className="truncate">{e.title}</span></button>; })}
            </div>
          ))}
        </div>
      )}
      <div className="tgrid-scroll" ref={scroller}>
        <div className="tgrid-inner" style={{ gridTemplateColumns: cols, height: 24 * HOUR_PX }}>
          <div className="tgrid-hours">
            {Array.from({ length: 24 }, (_, h) => <div key={h} className="tgrid-hour muted small" style={{ height: HOUR_PX }}>{h === 0 ? '' : formatHour(h)}</div>)}
          </div>
          {days.map((d) => (
            <div key={d.toISOString()} className="tgrid-col">
              {Array.from({ length: 24 }, (_, h) => (
                <button key={h} type="button" className="tgrid-slot" style={{ height: HOUR_PX }} aria-label={t('calendar.addAt', { date: formatDate(d, false), time: formatHour(h) })} onClick={() => onSlot(d, h)} />
              ))}
              {layoutDay(events, d).map((p) => {
                const col = colorProps(eventColor(p.event, calendars));
                return (
                <button
                  key={p.event.id}
                  type="button"
                  className={`tevent${p.height < 44 ? ' tevent-short' : ''}${col.className}`}
                  style={{ ...col.style, top: (p.top / 60) * HOUR_PX, height: (p.height / 60) * HOUR_PX - 2, left: `${(p.col / p.cols) * 100}%`, width: `calc(${100 / p.cols}% - 3px)` }}
                  onClick={() => onEvent(p.event)}
                >
                  <strong className="truncate">{p.event.title}</strong>
                  <span className="small">{formatTime(new Date(p.event.start_at))}</span>
                </button>
                );
              })}
              {isSameDay(d, new Date()) && <div className="now-line" style={{ top: ((new Date().getHours() * 60 + new Date().getMinutes()) / 60) * HOUR_PX }} />}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function EventEditor({ event, start, onClose }: { event: CalendarEvent | null; start: Date; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { theme } = useTheme();
  const native = useNative();
  const cal = useCalendar();
  const rem = useReminders('event', event?.id);
  const toast = useToast();
  const [title, setTitle] = useState(event?.title ?? '');
  const [allDay, setAllDay] = useState(event?.all_day ?? false);
  const [startAt, setStartAt] = useState(toLocalInput(event?.start_at ?? start.toISOString()));
  const [endAt, setEndAt] = useState(toLocalInput(event?.end_at ?? new Date(start.getTime() + 3_600_000).toISOString()));
  // all-day events are edited as dates (last date inclusive), never as local times: see @tarry/shared calendar
  const initialDates = event?.all_day ? allDayDates(event) : { first: ymdLocal(start), last: ymdLocal(start) };
  const [startDate, setStartDate] = useState(initialDates.first);
  const [endDate, setEndDate] = useState(initialDates.last);
  const [location, setLocation] = useState(event?.location ?? '');
  const [description, setDescription] = useState(event?.description ?? '');
  const [offsets, setOffsets] = useState<number[]>(() => (event ? rem.reminders.map((r) => r.offset_min) : [...rem.defaults.offsets_min]));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const writableCals = writableCalendars(cal.calendars);
  const [calendarId, setCalendarId] = useState(() => (writableCals.some((c) => c.calendar_id === 'primary') ? 'primary' : writableCals[0]?.calendar_id ?? 'primary'));
  // events of read-only calendars are never pushed to Google, so Tarry cannot change them
  const readOnly = event ? !isEventWritable(event, cal.calendars) : false;
  const dis = readOnly;

  const days = allDay && startDate && endDate && endDate >= startDate ? allDayRange(startDate, endDate) : null;
  const s = allDay ? days?.start_at ?? null : fromLocalInput(startAt);
  const e = allDay ? days?.end_at ?? null : fromLocalInput(endAt);

  const toggleAllDay = (on: boolean) => {
    if (on) {
      // carry the dates over from the time fields
      const first = startAt.slice(0, 10) || startDate;
      setStartDate(first);
      setEndDate(endAt.slice(0, 10) >= first ? endAt.slice(0, 10) : first);
    }
    setAllDay(on);
  };

  async function save() {
    if (!title.trim()) return setError(t('todo.titleRequired'));
    if (allDay && startDate && endDate && endDate < startDate) return setError(t('calendar.endBeforeStartDate'));
    if (!s || !e) return setError(allDay ? t('calendar.needDates') : t('calendar.needTimes'));
    if (Date.parse(e) < Date.parse(s)) return setError(t('calendar.endBeforeStart'));
    setBusy(true);
    setError(null);
    try {
      const draft = { title: title.trim(), allDay, startAt: s, endAt: e, location: location.trim() || null, description: description.trim() || null };
      if (event) {
        await cal.update(event.id, draft);
        await rem.setForTarget('event', event.id, offsets);
      } else {
        const created = await cal.create({ ...draft, calendarId });
        await rem.setForTarget('event', created.id, offsets);
      }
      toast.show(event ? t('calendar.saved') : t('calendar.created'));
      onClose();
    } catch (err) {
      setError(errMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Modal
        open
        title={readOnly ? t('calendar.event') : event ? t('calendar.edit') : t('calendar.new')}
        onClose={onClose}
        width={540}
        footer={
          readOnly ? (
            <Button variant="ghost" onClick={onClose}>{t('common.close')}</Button>
          ) : (
            <>
              {event && <Button variant="ghost" className="foot-left" onClick={() => setConfirmDelete(true)}>{t('common.delete')}</Button>}
              <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
              <Button variant="primary" loading={busy} onClick={() => void save()}>{t('common.save')}</Button>
            </>
          )
        }
      >
        {readOnly && <p className="muted small">{t('calendar.readOnly')}</p>}
        <Field label={t('todo.title')} htmlFor="ev-title" error={error}>
          <Input id="ev-title" autoFocus disabled={dis} value={title} maxLength={200} onChange={(ev) => setTitle(ev.target.value)} placeholder={t('calendar.titlePlaceholder')} />
        </Field>
        <label className="row small"><Switch checked={allDay} onChange={toggleAllDay} label={t('calendar.allDay')} disabled={dis} /> {t('calendar.allDay')}</label>
        {allDay ? (
          <div className="grid-2">
            <Field label={t('calendar.start')} htmlFor="ev-start"><Input disabled={dis} id="ev-start" type="date" value={startDate} onChange={(ev) => setStartDate(ev.target.value)} /></Field>
            <Field label={t('calendar.end')} htmlFor="ev-end"><Input disabled={dis} id="ev-end" type="date" value={endDate} min={startDate} onChange={(ev) => setEndDate(ev.target.value)} /></Field>
          </div>
        ) : (
          <div className="grid-2">
            <Field label={t('calendar.start')} htmlFor="ev-start"><Input disabled={dis} id="ev-start" type="datetime-local" value={startAt} onChange={(ev) => setStartAt(ev.target.value)} /></Field>
            <Field label={t('calendar.end')} htmlFor="ev-end"><Input disabled={dis} id="ev-end" type="datetime-local" value={endAt} onChange={(ev) => setEndAt(ev.target.value)} /></Field>
          </div>
        )}
        <Field label={t('calendar.location')} htmlFor="ev-loc"><Input disabled={dis} id="ev-loc" value={location} onChange={(ev) => setLocation(ev.target.value)} placeholder={t('common.optional')} /></Field>
        <Field label={t('calendar.notes')} htmlFor="ev-desc"><MemoField disabled={dis} id="ev-desc" label={t('calendar.notes')} value={description} onChange={setDescription} placeholder={t('common.optional')} theme={theme} language={i18n.language === 'en' ? 'en' : 'ko'} onOpenUrl={(url) => void native.openExternal(url)} /></Field>
        {!event && writableCals.length > 1 && (
          <Field label={t('calendar.calendar')} htmlFor="ev-cal">
            <Select id="ev-cal" value={calendarId} onChange={(ev) => setCalendarId(ev.target.value)}>
              {writableCals.map((c) => <option key={c.calendar_id} value={c.calendar_id}>{c.is_primary ? t(c.selected ? 'calendar.myCalendar' : 'calendar.tarryOnly') : c.summary}</option>)}
            </Select>
          </Field>
        )}
        {!readOnly && <RemindersEditor offsets={offsets} onChange={setOffsets} targetAt={s} />}
      </Modal>
      <ConfirmDialog
        open={confirmDelete}
        title={t('calendar.deleteTitle')}
        message={t('calendar.deleteBody')}
        confirmLabel={t('common.delete')}
        onClose={() => setConfirmDelete(false)}
        onConfirm={async () => { if (event) { await cal.remove(event.id); onClose(); } }}
      />
    </>
  );
}
