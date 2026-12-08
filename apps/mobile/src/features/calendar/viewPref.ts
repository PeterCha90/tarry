import { useSyncExternalStore } from 'react';
import * as SecureStore from 'expo-secure-store';
import { createStore } from '@/data/store';
import type { CalendarView } from './calendarLogic';

export const CALENDAR_VIEW_KEY = 'tarry.calendar.view';

const viewStore = createStore<CalendarView>('month');

function parseView(raw: unknown): CalendarView {
  return raw === 'month' || raw === 'week' || raw === 'day' ? raw : 'month';
}

/** Load at startup (before the first screen) so the calendar never flashes month -> saved view. */
export async function bootstrapCalendarView(): Promise<CalendarView> {
  let v: CalendarView = 'month';
  try {
    v = parseView(await SecureStore.getItemAsync(CALENDAR_VIEW_KEY));
  } catch {
    // unreadable storage: fall back to month
  }
  viewStore.set(v);
  return v;
}

/** The user picked a view: apply it and remember it on this device. */
export async function setCalendarView(v: CalendarView): Promise<void> {
  viewStore.set(v);
  try {
    await SecureStore.setItemAsync(CALENDAR_VIEW_KEY, v);
  } catch {
    // not persisted; still applied for this session
  }
}

/** Test helper. */
export function resetCalendarView(v: CalendarView = 'month'): void {
  viewStore.set(v);
}

export function useCalendarView(): [CalendarView, (v: CalendarView) => Promise<void>] {
  const v = useSyncExternalStore(viewStore.subscribe, viewStore.getSnapshot, viewStore.getSnapshot);
  return [v, setCalendarView];
}
