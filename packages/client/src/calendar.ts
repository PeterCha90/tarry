import { GOOGLE_CALENDAR_COLUMNS, type CalendarEvent, type GoogleAccountPublic, type GoogleCalendar, type TablesUpdate } from '@tarry/shared';
import { TarryError, unwrap, unwrapMaybe, unwrapVoid } from './errors.js';
import { invokeFn } from './functions.js';
import type { ReminderOutcome, ReminderSpec, RemindersApi } from './reminders.js';
import type { ClientContext } from './types.js';
import type { Language } from '@tarry/shared';
import { tr } from './messages.js';

export interface EventInput {
  title: string;
  startAt: string;
  endAt: string;
  allDay?: boolean;
  description?: string | null;
  location?: string | null;
  /** Google calendar to create the event in (a writable one). Default `'primary'`. */
  calendarId?: string;
  /** Default `'default'` (the user's default offsets). */
  reminders?: ReminderSpec;
}

export interface CreateEventResult {
  event: CalendarEvent;
  reminders: ReminderOutcome;
}

export interface GoogleStatus {
  connected: boolean;
  account: GoogleAccountPublic | null;
  /** false when the connection predates the calendar-list permission: only the primary calendar syncs until reconnect. */
  canListCalendars: boolean;
}

export interface CalendarApi {
  /** Events overlapping `[from, to)` (CAL-5 month/week/day views), ordered by start. */
  list(range: { from: string | Date; to: string | Date }): Promise<CalendarEvent[]>;
  get(id: string): Promise<CalendarEvent | null>;
  create(input: EventInput): Promise<CreateEventResult>;
  update(id: string, patch: Partial<Omit<EventInput, 'reminders'>>): Promise<CalendarEvent>;
  delete(id: string): Promise<void>;
  /** CAL-1: has the user connected Google? (reads the token-free view `google_accounts_public`) */
  googleStatus(): Promise<GoogleStatus>;
  /**
   * CAL-1: asks the edge function `google-oauth/start` for the consent URL (body `{ redirect_uri }` -> `{ url }`).
   * `redirectTo` must be a `tarry://...` link (mobile) or a loopback `http://127.0.0.1:<port>/...` (PC app); the
   * server redirects the browser there with `?status=success|error` after consent. Open the url in the system browser.
   */
  startGoogleOAuth(redirectTo: string): Promise<string>;
  /** Removes the Google connection (edge function `google-oauth/disconnect`). */
  disconnectGoogle(): Promise<void>;
  /** The account's Google calendars (primary first). Empty until Google is connected and synced once. */
  calendars(): Promise<GoogleCalendar[]>;
  /** Show/sync a calendar or hide it (its events leave Tarry, Google is untouched), then sync. */
  setCalendarSelected(calendarId: string, selected: boolean): Promise<void>;
  /** View-only show / hide: the calendar keeps syncing, so showing it again is instant. */
  setCalendarHidden(calendarId: string, hidden: boolean): Promise<void>;
  /** Pull from Google now (edge function `calendar-sync/sync`): also refreshes the calendar list. */
  syncNow(): Promise<void>;
}

const iso = (d: string | Date) => (d instanceof Date ? d.toISOString() : d);

function checkRange(startAt: string, endAt: string, lang: Language) {
  if (Number.isNaN(Date.parse(startAt)) || Number.isNaN(Date.parse(endAt))) {
    throw new TarryError('validation', tr(lang, 'invalidDate'));
  }
  if (Date.parse(endAt) < Date.parse(startAt)) throw new TarryError('validation', tr(lang, 'endBeforeStart'));
}

export function createCalendarApi(ctx: ClientContext, reminders: RemindersApi): CalendarApi {
  const { supabase } = ctx;

  return {
    async list({ from, to }) {
      const res = await supabase
        .from('calendar_events')
        .select('*')
        .lt('start_at', iso(to))
        .gte('end_at', iso(from))
        .order('start_at', { ascending: true });
      return unwrap(res) as unknown as CalendarEvent[];
    },

    async get(id) {
      const res = await supabase.from('calendar_events').select('*').eq('id', id).maybeSingle();
      return unwrapMaybe(res) as unknown as CalendarEvent | null;
    },

    async create(input) {
      const title = input.title.trim();
      if (!title) throw new TarryError('validation', tr(ctx.language(), 'eventTitleRequired'));
      checkRange(input.startAt, input.endAt, ctx.language());
      const userId = await ctx.userId();
      const res = await supabase
        .from('calendar_events')
        .insert({
          id: ctx.newId(),
          user_id: userId,
          title,
          start_at: input.startAt,
          end_at: input.endAt,
          all_day: input.allDay ?? false,
          description: input.description ?? null,
          location: input.location ?? null,
          ...(input.calendarId ? { calendar_id: input.calendarId } : {}),
        })
        .select('*')
        .single();
      const event = unwrap(res) as unknown as CalendarEvent;
      const outcome = await reminders.createFor(
        { type: 'event', id: event.id, targetAt: event.start_at },
        input.reminders ?? 'default',
      );
      return { event, reminders: outcome };
    },

    async update(id, patch) {
      const body: TablesUpdate<'calendar_events'> = {};
      if (patch.title !== undefined) {
        if (!patch.title.trim()) throw new TarryError('validation', tr(ctx.language(), 'eventTitleRequired'));
        body.title = patch.title.trim();
      }
      if (patch.startAt !== undefined) body.start_at = patch.startAt;
      if (patch.endAt !== undefined) body.end_at = patch.endAt;
      if (patch.allDay !== undefined) body.all_day = patch.allDay;
      if (patch.description !== undefined) body.description = patch.description;
      if (patch.location !== undefined) body.location = patch.location;
      const res = await supabase.from('calendar_events').update(body).eq('id', id).select('*').single();
      return unwrap(res) as unknown as CalendarEvent;
    },

    async delete(id) {
      unwrapVoid(await supabase.from('calendar_events').delete().eq('id', id));
    },

    async googleStatus() {
      const res = await supabase.from('google_accounts_public').select('*').maybeSingle();
      const account = unwrapMaybe(res) as unknown as GoogleAccountPublic | null;
      return { connected: account !== null, account, canListCalendars: account?.can_list_calendars === true };
    },

    async startGoogleOAuth(redirectTo) {
      const data = await invokeFn<{ url?: unknown }>(supabase, 'google-oauth/start', { redirect_uri: redirectTo });
      const url = data?.url;
      if (typeof url !== 'string' || !url.startsWith('https://')) {
        throw new TarryError('unknown', 'google-oauth did not return a consent url');
      }
      return url;
    },

    async disconnectGoogle() {
      await invokeFn(supabase, 'google-oauth/disconnect');
    },

    async calendars() {
      const res = await supabase
        .from('google_calendars')
        .select(GOOGLE_CALENDAR_COLUMNS)
        .order('is_primary', { ascending: false })
        .order('summary', { ascending: true });
      return unwrap(res) as unknown as GoogleCalendar[];
    },

    async setCalendarSelected(calendarId, selected) {
      // the row's trigger calls calendar-sync/selection, which pulls (or drops) just this calendar: no need to
      // wait for a full sync of every calendar here
      unwrapVoid(await supabase.from('google_calendars').update({ selected }).eq('calendar_id', calendarId));
    },

    async setCalendarHidden(calendarId, hidden) {
      unwrapVoid(await supabase.from('google_calendars').update({ hidden }).eq('calendar_id', calendarId));
    },

    async syncNow() {
      await invokeFn(supabase, 'calendar-sync/sync');
    },
  };
}
