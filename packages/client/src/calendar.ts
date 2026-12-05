import type { CalendarEvent, GoogleAccountPublic, TablesUpdate } from '@tarry/shared';
import { TarryError, unwrap, unwrapMaybe, unwrapVoid } from './errors.js';
import { invokeFn } from './functions.js';
import type { ReminderOutcome, ReminderSpec, RemindersApi } from './reminders.js';
import type { ClientContext } from './types.js';

export interface EventInput {
  title: string;
  startAt: string;
  endAt: string;
  allDay?: boolean;
  description?: string | null;
  location?: string | null;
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
}

const iso = (d: string | Date) => (d instanceof Date ? d.toISOString() : d);

function checkRange(startAt: string, endAt: string) {
  if (Number.isNaN(Date.parse(startAt)) || Number.isNaN(Date.parse(endAt))) {
    throw new TarryError('validation', '날짜 형식이 올바르지 않아요');
  }
  if (Date.parse(endAt) < Date.parse(startAt)) throw new TarryError('validation', '끝나는 시간이 시작보다 빠를 수 없어요');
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
      if (!title) throw new TarryError('validation', '일정 제목을 입력해 주세요');
      checkRange(input.startAt, input.endAt);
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
        if (!patch.title.trim()) throw new TarryError('validation', '일정 제목을 입력해 주세요');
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
      return { connected: account !== null, account };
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
  };
}
