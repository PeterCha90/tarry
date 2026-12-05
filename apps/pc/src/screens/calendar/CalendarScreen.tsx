import { useEffect, useRef, useState } from 'react';
import type { CalendarEvent } from '@tarry/shared';
import { Icon } from '../../components/Icon';
import { RemindersEditor } from '../../components/RemindersEditor';
import { Banner, Button, Card, ConfirmDialog, Field, IconButton, Input, Modal, PageHeader, Segmented, Switch, Textarea, errMessage, useToast } from '../../components/ui';
import { useCalendar, useReminders } from '../../data/hooks';
import { addDays, addMonths, formatTime, formatTime24, fromLocalInput, isSameDay, startOfDay, toLocalInput, weekdayKo } from '../../lib/format';
import { eventsOnDay, isToday, layoutDay, monthMatrix, rangeLabel, weekDays, type CalendarView } from './calendarLogic';

const HOUR_PX = 52;

export function CalendarScreen() {
  const cal = useCalendar();
  const toast = useToast();
  const [view, setView] = useState<CalendarView>('month');
  const [anchor, setAnchor] = useState(() => new Date());
  const [editing, setEditing] = useState<{ event: CalendarEvent | null; start: Date } | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);

  // CAL-1: Google must be connected the first time the calendar is used.
  if (!cal.googleConnected) {
    return (
      <div className="page">
        <PageHeader title="Calendar" subtitle="Google Calendar와 양방향으로 동기화돼요" />
        <div className="gate">
          <Card className="gate-card">
            <div className="gate-icon"><Icon name="calendar" size={30} /></div>
            <h2>Google 계정을 연결해 주세요</h2>
            <p className="muted">일정을 만들고 바꾸면 Google Calendar에도 바로 반영돼요. Google에서 바꾼 내용도 태리에 가져와요. 연결은 처음 한 번만 하면 돼요.</p>
            <ul className="gate-points small muted">
              <li><Icon name="check" size={14} /> 로그인은 이메일 그대로, Google은 캘린더에만 써요</li>
              <li><Icon name="check" size={14} /> 토큰은 서버에 암호화해서 저장돼요</li>
            </ul>
            {connectError && <Banner tone="danger" icon="alert">{connectError}</Banner>}
            <Button
              variant="primary"
              size="lg"
              loading={connecting}
              onClick={async () => {
                setConnecting(true);
                setConnectError(null);
                try { await cal.connectGoogle(); toast.show('Google 캘린더를 연결했어요'); }
                catch (e) { setConnectError(errMessage(e)); }
                finally { setConnecting(false); }
              }}
            >
              Google로 연결하기
            </Button>
          </Card>
        </div>
      </div>
    );
  }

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
        title="Calendar"
        subtitle={cal.googleEmail ? `${cal.googleEmail}와 동기화 중` : undefined}
        actions={<Button variant="primary" icon="plus" onClick={() => openNew(anchor)}>새 일정</Button>}
      />
      <div className="toolbar">
        <div className="row">
          <IconButton icon="chevron-left" label="이전" onClick={() => step(-1)} />
          <IconButton icon="chevron-right" label="다음" onClick={() => step(1)} />
          <Button size="sm" onClick={() => setAnchor(new Date())}>오늘</Button>
        </div>
        <h2 className="cal-range" aria-live="polite">{rangeLabel(view, anchor)}</h2>
        <div className="grow" />
        <Segmented label="보기" value={view} onChange={setView} items={[{ id: 'month', label: '월' }, { id: 'week', label: '주' }, { id: 'day', label: '일' }]} />
      </div>

      <div className="cal-body">
        {view === 'month' ? (
          <MonthView anchor={anchor} events={cal.events} onDay={(d) => openNew(d)} onEvent={(e) => setEditing({ event: e, start: new Date(e.start_at) })} onMore={(d) => { setAnchor(d); setView('day'); }} />
        ) : (
          <TimeGrid days={view === 'week' ? weekDays(anchor) : [startOfDay(anchor)]} events={cal.events} onSlot={(d, h) => openNew(d, h)} onEvent={(e) => setEditing({ event: e, start: new Date(e.start_at) })} />
        )}
      </div>

      {editing && <EventEditor key={editing.event?.id ?? 'new'} event={editing.event} start={editing.start} onClose={() => setEditing(null)} />}
    </div>
  );
}

function MonthView({ anchor, events, onDay, onEvent, onMore }: { anchor: Date; events: CalendarEvent[]; onDay: (d: Date) => void; onEvent: (e: CalendarEvent) => void; onMore: (d: Date) => void }) {
  const rows = monthMatrix(anchor);
  return (
    <div className="month" role="grid" aria-label="월간 일정">
      <div className="month-head" role="row">
        {[0, 1, 2, 3, 4, 5, 6].map((i) => <div key={i} role="columnheader" className={i === 0 ? 'sun' : i === 6 ? 'sat' : ''}>{weekdayKo(i)}</div>)}
      </div>
      <div className="month-grid">
        {rows.flat().map((d) => {
          const list = eventsOnDay(events, d);
          const out = d.getMonth() !== anchor.getMonth();
          return (
            <div key={d.toISOString()} role="gridcell" className={`mcell${out ? ' mcell-out' : ''}${isToday(d) ? ' mcell-today' : ''}`} onDoubleClick={() => onDay(d)}>
              <button type="button" className="mcell-num" aria-label={`${d.getMonth() + 1}월 ${d.getDate()}일 일정 추가`} onClick={() => onDay(d)}>{d.getDate()}</button>
              <ul className="mcell-events">
                {list.slice(0, 3).map((e) => (
                  <li key={e.id}>
                    <button type="button" className={`ev${e.all_day ? ' ev-allday' : ''}`} onClick={() => onEvent(e)} title={e.title}>
                      {!e.all_day && <span className="ev-time">{formatTime24(new Date(e.start_at))}</span>}
                      <span className="truncate">{e.title}</span>
                    </button>
                  </li>
                ))}
                {list.length > 3 && <li><button type="button" className="ev-more" onClick={() => onMore(d)}>+{list.length - 3}개 더</button></li>}
              </ul>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function TimeGrid({ days, events, onSlot, onEvent }: { days: Date[]; events: CalendarEvent[]; onSlot: (d: Date, hour: number) => void; onEvent: (e: CalendarEvent) => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scroller.current?.scrollTo({ top: 7.5 * HOUR_PX });
  }, [days.length]);
  const allDay = days.map((d) => eventsOnDay(events, d).filter((e) => e.all_day));
  const hasAllDay = allDay.some((l) => l.length > 0);
  const cols = `56px repeat(${days.length}, minmax(0, 1fr))`;
  return (
    <div className="tgrid" role="grid" aria-label={days.length === 1 ? '일간 일정' : '주간 일정'}>
      <div className="tgrid-head" style={{ gridTemplateColumns: cols }}>
        <div />
        {days.map((d) => (
          <div key={d.toISOString()} className={`tgrid-day${isToday(d) ? ' tgrid-today' : ''}`} role="columnheader">
            <span className="muted small">{weekdayKo(d.getDay())}</span>
            <strong>{d.getDate()}</strong>
          </div>
        ))}
      </div>
      {hasAllDay && (
        <div className="tgrid-allday" style={{ gridTemplateColumns: cols }}>
          <div className="muted small tgrid-label">종일</div>
          {allDay.map((list, i) => (
            <div key={i} className="tgrid-allday-cell">
              {list.map((e) => <button key={e.id} type="button" className="ev ev-allday" onClick={() => onEvent(e)}><span className="truncate">{e.title}</span></button>)}
            </div>
          ))}
        </div>
      )}
      <div className="tgrid-scroll" ref={scroller}>
        <div className="tgrid-inner" style={{ gridTemplateColumns: cols, height: 24 * HOUR_PX }}>
          <div className="tgrid-hours">
            {Array.from({ length: 24 }, (_, h) => <div key={h} className="tgrid-hour muted small" style={{ height: HOUR_PX }}>{h === 0 ? '' : h < 12 ? `오전 ${h}시` : h === 12 ? '오후 12시' : `오후 ${h - 12}시`}</div>)}
          </div>
          {days.map((d) => (
            <div key={d.toISOString()} className="tgrid-col">
              {Array.from({ length: 24 }, (_, h) => (
                <button key={h} type="button" className="tgrid-slot" style={{ height: HOUR_PX }} aria-label={`${d.getMonth() + 1}월 ${d.getDate()}일 ${h}시 일정 추가`} onClick={() => onSlot(d, h)} />
              ))}
              {layoutDay(events, d).map((p) => (
                <button
                  key={p.event.id}
                  type="button"
                  className={`tevent${p.height < 44 ? ' tevent-short' : ''}`}
                  style={{ top: (p.top / 60) * HOUR_PX, height: (p.height / 60) * HOUR_PX - 2, left: `${(p.col / p.cols) * 100}%`, width: `calc(${100 / p.cols}% - 3px)` }}
                  onClick={() => onEvent(p.event)}
                >
                  <strong className="truncate">{p.event.title}</strong>
                  <span className="small">{formatTime(new Date(p.event.start_at))}</span>
                </button>
              ))}
              {isSameDay(d, new Date()) && <div className="now-line" style={{ top: ((new Date().getHours() * 60 + new Date().getMinutes()) / 60) * HOUR_PX }} />}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function EventEditor({ event, start, onClose }: { event: CalendarEvent | null; start: Date; onClose: () => void }) {
  const cal = useCalendar();
  const rem = useReminders('event', event?.id);
  const toast = useToast();
  const [title, setTitle] = useState(event?.title ?? '');
  const [allDay, setAllDay] = useState(event?.all_day ?? false);
  const [startAt, setStartAt] = useState(toLocalInput(event?.start_at ?? start.toISOString()));
  const [endAt, setEndAt] = useState(toLocalInput(event?.end_at ?? new Date(start.getTime() + 3_600_000).toISOString()));
  const [location, setLocation] = useState(event?.location ?? '');
  const [description, setDescription] = useState(event?.description ?? '');
  const [offsets, setOffsets] = useState<number[]>(() => (event ? rem.reminders.map((r) => r.offset_min) : [...rem.defaults.offsets_min]));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const s = fromLocalInput(startAt);
  const e = fromLocalInput(endAt);

  async function save() {
    if (!title.trim()) return setError('제목을 입력해 주세요');
    if (!s || !e) return setError('시작과 끝 시간을 입력해 주세요');
    if (Date.parse(e) < Date.parse(s)) return setError('끝나는 시간이 시작보다 빨라요');
    setBusy(true);
    setError(null);
    try {
      const draft = { title: title.trim(), allDay, startAt: s, endAt: e, location: location.trim() || null, description: description.trim() || null };
      if (event) {
        await cal.update(event.id, draft);
        await rem.setForTarget('event', event.id, offsets);
      } else {
        const created = await cal.create(draft);
        await rem.setForTarget('event', created.id, offsets);
      }
      toast.show(event ? '일정을 저장했어요' : '일정을 만들었어요');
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
        title={event ? '일정 수정' : '새 일정'}
        onClose={onClose}
        width={540}
        footer={
          <>
            {event && <Button variant="ghost" className="foot-left" onClick={() => setConfirmDelete(true)}>삭제</Button>}
            <Button variant="ghost" onClick={onClose}>취소</Button>
            <Button variant="primary" loading={busy} onClick={() => void save()}>저장</Button>
          </>
        }
      >
        <Field label="제목" htmlFor="ev-title" error={error}>
          <Input id="ev-title" autoFocus value={title} maxLength={200} onChange={(ev) => setTitle(ev.target.value)} placeholder="일정 제목" />
        </Field>
        <label className="row small"><Switch checked={allDay} onChange={setAllDay} label="종일" /> 종일</label>
        <div className="grid-2">
          <Field label="시작" htmlFor="ev-start"><Input id="ev-start" type="datetime-local" value={startAt} onChange={(ev) => setStartAt(ev.target.value)} /></Field>
          <Field label="끝" htmlFor="ev-end"><Input id="ev-end" type="datetime-local" value={endAt} onChange={(ev) => setEndAt(ev.target.value)} /></Field>
        </div>
        <Field label="장소" htmlFor="ev-loc"><Input id="ev-loc" value={location} onChange={(ev) => setLocation(ev.target.value)} placeholder="선택" /></Field>
        <Field label="메모" htmlFor="ev-desc"><Textarea id="ev-desc" value={description} onChange={(ev) => setDescription(ev.target.value)} placeholder="선택" /></Field>
        <RemindersEditor offsets={offsets} onChange={setOffsets} targetAt={s} />
      </Modal>
      <ConfirmDialog
        open={confirmDelete}
        title="일정을 삭제할까요?"
        message="Google Calendar에서도 함께 지워져요."
        confirmLabel="삭제"
        onClose={() => setConfirmDelete(false)}
        onConfirm={async () => { if (event) { await cal.remove(event.id); onClose(); } }}
      />
    </>
  );
}
