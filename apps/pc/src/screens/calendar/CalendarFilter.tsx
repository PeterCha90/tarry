import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import type { GoogleCalendar } from '@tarry/shared';
import { Button, errMessage, useToast } from '../../components/ui';
import { isCalendarShown } from './calendarLogic';

type Setter = (calendarId: string, value: boolean) => Promise<void>;

/**
 * Toolbar dropdown that shows or hides whole calendars. Hiding is view-only (`hidden`): the calendar keeps
 * syncing, so both directions are instant. Checking a calendar that is not synced at all (`selected` off, e.g.
 * Google had it unchecked) also turns its sync on; its events then arrive from Google a moment later.
 * The primary calendar always stays visible.
 */
export function CalendarFilter({ calendars, setHidden, setSelected }: { calendars: GoogleCalendar[]; setHidden: Setter; setSelected: Setter }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const hiddenCount = calendars.filter((c) => !isCalendarShown(c)).length;

  function toggle(c: GoogleCalendar, show: boolean) {
    // both setters update the cached list first, so the checkbox and the views change right away
    const jobs: Promise<void>[] = [];
    if (show) {
      if (c.hidden) jobs.push(setHidden(c.calendar_id, false));
      if (!c.selected) jobs.push(setSelected(c.calendar_id, true));
    } else {
      jobs.push(setHidden(c.calendar_id, true));
    }
    Promise.all(jobs).catch((e) => toast.show(errMessage(e)));
  }

  return (
    <div className="cal-filter" ref={boxRef}>
      <Button ref={buttonRef} size="sm" icon="filter" aria-expanded={open} aria-controls="cal-filter-panel" onClick={() => setOpen((v) => !v)}>
        {t('calendar.calendar')}{hiddenCount > 0 ? ` · ${t('calendar.hiddenCount', { count: hiddenCount })}` : ''}
      </Button>
      {open && (
        <div className="cal-filter-panel" id="cal-filter-panel" role="group" aria-label={t('calendar.visible')}>
          <ul>
            {calendars.map((c) => (
              <li key={c.calendar_id}>
                <label className="cal-filter-row" title={c.is_primary ? t('calendar.primaryAlways') : undefined}>
                  <input
                    type="checkbox"
                    checked={isCalendarShown(c)}
                    disabled={c.is_primary}
                    onChange={(e) => toggle(c, e.target.checked)}
                    style={{ '--cal-color': c.color ?? 'var(--c-primary)' } as CSSProperties}
                  />
                  <span className="truncate">{c.is_primary ? t('calendar.myCalendar') : c.summary}</span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
