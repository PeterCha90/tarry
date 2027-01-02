import { describe, it } from 'vitest';
import type * as E from './entities.js';
import type { Tables } from './database.types.js';

/** Enum-typed fields are `string` in generated DB types; widen them before comparing. */
type Widen<T> = {
  [K in keyof T]: T[K] extends string ? string : T[K] extends string | null ? string | null : T[K];
};
/** Entity and DB row must agree both ways (same columns, same nullability). */
type Same<Row, Entity> = [Row] extends [Widen<Entity>] ? ([Widen<Entity>] extends [Row] ? true : false) : false;
const ok = <T extends true>(_?: T) => undefined;

describe('database.types compatibility (compile-time)', () => {
  it('entity schemas match supabase row types', () => {
    ok<Same<Tables<'profiles'>, E.Profile>>();
    // session_id is server-internal (migration 07 bind_device_session); clients never read it.
    // agent_catalog is jsonb in the DB and validated with AgentCatalogSchema by readers, so the entity keeps it unknown
    ok<Same<Omit<Tables<'devices'>, 'session_id' | 'agent_catalog'>, Omit<E.Device, 'agent_catalog'>>>();
    ok<Same<Tables<'agent_profiles'>, E.AgentProfile>>();
    ok<Same<Tables<'conversations'>, E.Conversation>>();
    // edited_at is optional in the entity so older rows / fixtures without it still type-check
    // reply_to_id likewise: a database that has not had migration 20261209000005 yet returns rows without it
    ok<Same<Omit<Tables<'messages'>, 'edited_at' | 'reply_to_id'>, Omit<E.Message, 'edited_at' | 'reply_to_id'>>>();
    ok<Same<{ edited_at: Tables<'messages'>['edited_at'] }, { edited_at: NonNullable<E.Message['edited_at']> | null }>>();
    ok<Same<{ reply_to_id: Tables<'messages'>['reply_to_id'] }, { reply_to_id: NonNullable<E.Message['reply_to_id']> | null }>>();
    ok<Same<Tables<'ui_surfaces'>, E.UiSurface>>();
    ok<Same<Tables<'agent_jobs'>, E.AgentJob>>();
    ok<Same<Tables<'todo_categories'>, E.TodoCategory>>();
    // memo and sort_order are optional in the entity so rows / fixtures without them still type-check
    ok<Same<Omit<Tables<'todos'>, 'memo' | 'sort_order'>, Omit<E.Todo, 'memo' | 'sort_order'>>>();
    ok<Same<{ memo: Tables<'todos'>['memo'] }, { memo: NonNullable<E.Todo['memo']> | null }>>();
    ok<Same<{ sort_order: Tables<'todos'>['sort_order'] }, { sort_order: NonNullable<E.Todo['sort_order']> }>>();
    ok<Same<Tables<'bookmark_categories'>, E.BookmarkCategory>>();
    ok<Same<Tables<'bookmarks'>, E.Bookmark>>();
    ok<Same<Tables<'storage_folders'>, E.StorageFolder>>();
    // restore_* are optional in the entity: a database without migration 20261212000002 returns rows without them
    ok<Same<Omit<Tables<'storage_files'>, 'restore_requested_at' | 'restored_at'>, Omit<E.StorageFile, 'restore_requested_at' | 'restored_at'>>>();
    ok<Same<Pick<Tables<'storage_files'>, 'restore_requested_at' | 'restored_at'>, { restore_requested_at: NonNullable<E.StorageFile['restore_requested_at']> | null; restored_at: NonNullable<E.StorageFile['restored_at']> | null }>>();
    ok<Same<Tables<'calendar_events'>, E.CalendarEvent>>();
    ok<Same<Tables<'reminders'>, E.Reminder>>();
    ok<Same<Tables<'reminder_defaults'>, E.ReminderDefaults>>();
    ok<Same<Tables<'google_accounts'>, E.GoogleAccount>>();
    // clients read only the granted columns (GOOGLE_CALENDAR_COLUMNS); sync state stays server side
    ok<Same<Pick<Tables<'google_calendars'>, 'user_id' | 'calendar_id' | 'summary' | 'color' | 'access_role' | 'is_primary' | 'selected' | 'hidden' | 'last_synced_at' | 'sync_error'>, E.GoogleCalendar>>();
    ok<Same<Tables<'file_transfers'>, E.FileTransfer>>();
    ok<Same<Tables<'notifications'>, E.Notification>>();
    ok<Same<Tables<'subscriptions'>, E.Subscription>>();
    ok<Same<Tables<'memory_backups'>, E.MemoryBackup>>();
    ok<Same<Tables<'pairing_codes'>, E.PairingCode>>();
  });
});
