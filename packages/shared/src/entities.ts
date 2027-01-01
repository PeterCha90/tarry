/**
 * Domain entities (PRD section 6 + extra columns from docs/ARCHITECTURE.md).
 * Field names are snake_case and match DB columns. Each entity exports a zod
 * schema (`XxxSchema`) and the inferred row type (`Xxx`).
 */
import { z } from 'zod';

// ---- primitives -----------------------------------------------------------

/** Postgres uuid (permissive: any 8-4-4-4-12 hex). */
export const UuidSchema = z.guid();
/** Postgres timestamptz as returned by PostgREST (ISO 8601, offset allowed). */
export const TimestampSchema = z.iso.datetime({ offset: true });
export type Uuid = z.infer<typeof UuidSchema>;
export type Timestamp = z.infer<typeof TimestampSchema>;

/** JSON value (jsonb columns). */
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];
export const JsonSchema: z.ZodType<Json> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(JsonSchema),
    z.record(z.string(), JsonSchema),
  ]),
);

// ---- enums ----------------------------------------------------------------

export const DeviceTypeSchema = z.enum(['pc', 'mobile']);
export type DeviceType = z.infer<typeof DeviceTypeSchema>;

export const DevicePlatformSchema = z.enum(['macos', 'windows', 'linux', 'ios', 'android']);
export type DevicePlatform = z.infer<typeof DevicePlatformSchema>;

export const MemoryStatusSchema = z.enum(['unavailable', 'off', 'starting', 'ready', 'error']);
export type MemoryStatus = z.infer<typeof MemoryStatusSchema>;

export const MessageRoleSchema = z.enum(['user', 'agent']);
export type MessageRole = z.infer<typeof MessageRoleSchema>;

export const MessageStatusSchema = z.enum(['streaming', 'complete', 'error']);
export type MessageStatus = z.infer<typeof MessageStatusSchema>;

export const EngineSchema = z.enum(['claude-code', 'codex', 'ollama']);
export type Engine = z.infer<typeof EngineSchema>;

export const JobStatusSchema = z.enum(['queued', 'running', 'done', 'failed']);
export type JobStatus = z.infer<typeof JobStatusSchema>;

export const JobKindSchema = z.enum(['chat', 'memory_list', 'memory_search', 'memory_delete', 'handoff', 'wiki_graph', 'wiki_page', 'wiki_search', 'wiki_delete']);
export type JobKind = z.infer<typeof JobKindSchema>;

export const ReminderTargetTypeSchema = z.enum(['todo', 'event']);
export type ReminderTargetType = z.infer<typeof ReminderTargetTypeSchema>;

export const SubscriptionPlanSchema = z.string();
export const SubscriptionStatusSchema = z.enum(['active', 'trial', 'expired']);
export type SubscriptionStatus = z.infer<typeof SubscriptionStatusSchema>;
export const SubscriptionStoreSchema = z.enum(['apple', 'google', 'web']);
export type SubscriptionStore = z.infer<typeof SubscriptionStoreSchema>;

// ---- tables ---------------------------------------------------------------
// Columns mirror supabase/migrations (see database.types.ts). Enum-like text columns are
// validated with their enum here; the generated DB types only know `string`.

const created = { created_at: TimestampSchema };
const timestamps = { created_at: TimestampSchema, updated_at: TimestampSchema };

/** public.profiles (1:1 with auth.users). */
export const ProfileSchema = z.object({
  id: UuidSchema,
  email: z.string().nullable(),
  display_name: z.string().nullable(),
  /** 'ko' | 'en', or null while the user never chose (clients then follow the device language). */
  locale: z.string().nullable(),
  ...timestamps,
});
export type Profile = z.infer<typeof ProfileSchema>;

export const DeviceSchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  type: DeviceTypeSchema,
  name: z.string(),
  is_core: z.boolean(),
  push_token: z.string().nullable(),
  last_seen_at: TimestampSchema.nullable(),
  memory_enabled: z.boolean(),
  /** Runtime-reported memory state (see MemoryStatusSchema for the known values). */
  memory_status: z.string(),
  /** Ed25519 public key, base64. */
  public_key: z.string().nullable(),
  revoked_at: TimestampSchema.nullable(),
  platform: DevicePlatformSchema.nullable(),
  /** Runtime-published slash commands, skills and MCP names; parse with AgentCatalogSchema before use. */
  agent_catalog: z.unknown().nullable().optional(),
  ...timestamps,
});
export type Device = z.infer<typeof DeviceSchema>;

export const AgentProfileSchema = z.object({
  user_id: UuidSchema,
  name: z.string(),
  image_url: z.string().nullable(),
  preset_id: z.string().nullable(),
  updated_at: TimestampSchema,
});
export type AgentProfile = z.infer<typeof AgentProfileSchema>;

export const ConversationKindSchema = z.enum(['chat', 'notes']);
export type ConversationKind = z.infer<typeof ConversationKindSchema>;

export const ConversationSchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  title: z.string().nullable(),
  /** 'notes' = 보관소 (notes-to-self, the agent never answers); at most one per user. */
  kind: ConversationKindSchema,
  ...timestamps,
});
export type Conversation = z.infer<typeof ConversationSchema>;

export const MessageSchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  conversation_id: UuidSchema.nullable(),
  role: MessageRoleSchema,
  content: z.string(),
  engine: z.string().nullable(),
  device_id: UuidSchema.nullable(),
  run_id: z.string().nullable(),
  status: MessageStatusSchema,
  surface_ids: z.array(z.string()),
  /** File transfers attached to a message that has no job (보관소). Chat attachments live in the job payload. */
  attachment_transfer_ids: z.array(UuidSchema),
  /** Set by the server when the user edits the text of their own message (chat or 보관소); null = never edited. */
  edited_at: TimestampSchema.nullable().optional(),
  /** The earlier message this one comments on. Optional like `edited_at`, so rows (and fixtures) from a database without the column still parse and type-check; readers treat undefined as null. */
  reply_to_id: UuidSchema.nullable().optional(),
  ...timestamps,
});
export type Message = z.infer<typeof MessageSchema>;

export const UiSurfaceSchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  message_id: UuidSchema,
  surface_id: z.string(),
  catalog_id: z.string(),
  a2ui_version: z.string(),
  /** A2UI messages (createSurface / updateComponents / ...). */
  operations: JsonSchema,
  data_model: JsonSchema,
  ...timestamps,
});
export type UiSurface = z.infer<typeof UiSurfaceSchema>;

export const AgentJobSchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  message_id: UuidSchema.nullable(),
  conversation_id: UuidSchema.nullable(),
  requested_by_device_id: UuidSchema.nullable(),
  engine: z.string().nullable(),
  kind: JobKindSchema,
  status: JobStatusSchema,
  payload: JsonSchema,
  result: JsonSchema.nullable(),
  error: z.string().nullable(),
  /** Ed25519 signature (base64) over the canonical job string. */
  signature: z.string().nullable(),
  created_at: TimestampSchema,
  started_at: TimestampSchema.nullable(),
  finished_at: TimestampSchema.nullable(),
});
export type AgentJob = z.infer<typeof AgentJobSchema>;

export const TodoCategorySchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  name: z.string(),
  /** PRD column `order` (reserved word in SQL; named sort_order). */
  sort_order: z.number().int(),
  ...timestamps,
});
export type TodoCategory = z.infer<typeof TodoCategorySchema>;

export const TodoSchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  category_id: UuidSchema.nullable(),
  title: z.string(),
  /** Free-text memo. Optional so a row read before the column existed still parses. */
  memo: z.string().nullable().optional(),
  due_at: TimestampSchema.nullable(),
  done: z.boolean(),
  done_at: TimestampSchema.nullable(),
  /** Hand-set order (직접 정렬), smaller first. New tasks default above older ones. Optional so a row read before the column existed still parses. */
  sort_order: z.number().int().optional(),
  ...timestamps,
});
export type Todo = z.infer<typeof TodoSchema>;

export const BookmarkCategorySchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  name: z.string(),
  ...timestamps,
});
export type BookmarkCategory = z.infer<typeof BookmarkCategorySchema>;

export const BookmarkSchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  category_id: UuidSchema.nullable(),
  url: z.string(),
  title: z.string().nullable(),
  description: z.string().nullable(),
  thumbnail: z.string().nullable(),
  is_read: z.boolean(),
  ...timestamps,
});
export type Bookmark = z.infer<typeof BookmarkSchema>;

export const StorageFolderSchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  /** null = top level; folders nest up to 3 levels */
  parent_id: UuidSchema.nullable(),
  name: z.string(),
  ...timestamps,
});
export type StorageFolder = z.infer<typeof StorageFolderSchema>;

/** A 저장소 entry: names a relay transfer plus display metadata. The bytes live on devices, not here. */
export const StorageFileSchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  folder_id: UuidSchema.nullable(),
  transfer_id: UuidSchema,
  file_name: z.string(),
  mime_type: z.string().nullable(),
  size: z.number(),
  /** A device asked for the file again after the relay dropped it; a PC with a copy answers and clears this. */
  restore_requested_at: TimestampSchema.nullable().optional(),
  /** When a PC last uploaded its copy again: the relay keeps that upload for its 48 hours from here. */
  restored_at: TimestampSchema.nullable().optional(),
  ...timestamps,
});
export type StorageFile = z.infer<typeof StorageFileSchema>;

/** Active devices one account may have; the server enforces it. */
export const DEVICE_LIMIT = 10;

/** Any expiry past this moment means "kept until deleted". */
export const RETAINED_AFTER_MS = Date.parse('9000-01-01T00:00:00.000Z');

export function isRetainedTransfer(t: Pick<FileTransfer, 'expires_at'>): boolean {
  return Date.parse(t.expires_at) > RETAINED_AFTER_MS;
}

/** How long the relay keeps an upload that is not retained. */
export const RELAY_FILE_TTL_MS = 48 * 60 * 60 * 1000;

/** Until when a 저장소 file can be fetched from the relay (ms): 48 hours from its upload, or from its last restore. */
export function storageFileExpiresAt(f: Pick<StorageFile, 'created_at' | 'restored_at'>): number {
  return Date.parse(f.restored_at ?? f.created_at) + RELAY_FILE_TTL_MS;
}

export const CalendarEventSchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  google_event_id: z.string().nullable(),
  /** Google calendar the event lives in; the account's primary calendar is always 'primary'. */
  calendar_id: z.string().default('primary'),
  title: z.string(),
  description: z.string().nullable(),
  location: z.string().nullable(),
  all_day: z.boolean(),
  start_at: TimestampSchema,
  end_at: TimestampSchema,
  synced_at: TimestampSchema.nullable(),
  ...timestamps,
});
export type CalendarEvent = z.infer<typeof CalendarEventSchema>;

export const ReminderSchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  target_type: ReminderTargetTypeSchema,
  target_id: UuidSchema,
  offset_min: z.number().int().nonnegative(),
  is_default: z.boolean(),
  ...created,
});
export type Reminder = z.infer<typeof ReminderSchema>;

export const ReminderDefaultsSchema = z.object({
  user_id: UuidSchema,
  offsets_min: z.array(z.number().int().nonnegative()),
  updated_at: TimestampSchema,
});
export type ReminderDefaults = z.infer<typeof ReminderDefaultsSchema>;

/** Full row (server only: refresh_token is encrypted and never sent to clients). */
export const GoogleAccountSchema = z.object({
  user_id: UuidSchema,
  google_email: z.string().nullable(),
  refresh_token: z.string(),
  calendar_id: z.string(),
  sync_token: z.string().nullable(),
  channel_id: z.string().nullable(),
  channel_expires_at: TimestampSchema.nullable(),
  channel_resource_id: z.string().nullable(),
  last_synced_at: TimestampSchema.nullable(),
  sync_error: z.string().nullable(),
  /** OAuth scopes Google granted (space separated), recorded on connect and token refresh. */
  granted_scopes: z.string().nullable(),
  connected_at: TimestampSchema,
  updated_at: TimestampSchema,
});
export type GoogleAccount = z.infer<typeof GoogleAccountSchema>;

/** Client-safe view `google_accounts_public` (no tokens). */
export const GoogleAccountPublicSchema = GoogleAccountSchema.pick({
  user_id: true,
  google_email: true,
  calendar_id: true,
  channel_expires_at: true,
  last_synced_at: true,
  sync_error: true,
  connected_at: true,
  updated_at: true,
}).extend({
  /** false: the connection predates the calendar-list scope, so only 'primary' syncs until the user reconnects. */
  can_list_calendars: z.boolean().nullable().optional(),
});
export type GoogleAccountPublic = z.infer<typeof GoogleAccountPublicSchema>;

export const GoogleCalendarAccessRoleSchema = z.enum(['owner', 'writer', 'reader', 'freeBusyReader']);
export type GoogleCalendarAccessRole = z.infer<typeof GoogleCalendarAccessRoleSchema>;

/**
 * A Google calendar of the connected account (table `google_calendars`, client-visible columns only).
 * `selected` = shown and synced (the user toggles it). Events of reader calendars are read-only.
 */
export const GoogleCalendarSchema = z.object({
  user_id: UuidSchema,
  calendar_id: z.string(),
  summary: z.string(),
  /** '#rrggbb' from Google, null = use the app default */
  color: z.string().nullable(),
  access_role: GoogleCalendarAccessRoleSchema,
  is_primary: z.boolean(),
  /** Synced into Tarry (server pulls it). Turning it off drops its events locally. */
  selected: z.boolean(),
  /** View-only: synced but not shown in the calendar views (instant, no re-download when shown again). */
  hidden: z.boolean().default(false),
  last_synced_at: TimestampSchema.nullable(),
  sync_error: z.string().nullable(),
});
export type GoogleCalendar = z.infer<typeof GoogleCalendarSchema>;

/** Columns clients may select from `google_calendars` (column grants: `select *` is refused). */
export const GOOGLE_CALENDAR_COLUMNS = 'user_id,calendar_id,summary,color,access_role,is_primary,selected,hidden,last_synced_at,sync_error';

/** Can the user edit events of this calendar in Tarry (pushes go back to Google)? */
export function isWritableCalendar(c: Pick<GoogleCalendar, 'access_role'> | null | undefined): boolean {
  return !c || c.access_role === 'owner' || c.access_role === 'writer';
}

export const FileTransferSchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  r2_key: z.string(),
  file_name: z.string().nullable(),
  mime_type: z.string().nullable(),
  size: z.number().int().nonnegative(),
  uploader_device_id: UuidSchema.nullable(),
  target_device_ids: z.array(UuidSchema),
  acked_device_ids: z.array(UuidSchema),
  expires_at: TimestampSchema,
  ...timestamps,
});
export type FileTransfer = z.infer<typeof FileTransferSchema>;

export const NotificationSchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  reminder_id: UuidSchema,
  fire_at: TimestampSchema,
  sent_at: TimestampSchema.nullable(),
  /** NOTI-9: reminder time was already past at creation. */
  skipped: z.boolean(),
  ...created,
});
export type Notification = z.infer<typeof NotificationSchema>;

export const SubscriptionSchema = z.object({
  user_id: UuidSchema,
  plan: SubscriptionPlanSchema,
  status: SubscriptionStatusSchema,
  store: SubscriptionStoreSchema.nullable(),
  expires_at: TimestampSchema.nullable(),
  ...timestamps,
});
export type Subscription = z.infer<typeof SubscriptionSchema>;

export const MemoryBackupSchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  r2_key: z.string(),
  size: z.number().int().nonnegative(),
  ...created,
});
export type MemoryBackup = z.infer<typeof MemoryBackupSchema>;

export const PairingCodeSchema = z.object({
  id: UuidSchema,
  code: z.string().regex(/^\d{6}$/),
  user_id: UuidSchema,
  core_device_id: UuidSchema,
  expires_at: TimestampSchema,
  used_at: TimestampSchema.nullable(),
  used_by_device_id: UuidSchema.nullable(),
  ...created,
});
export type PairingCode = z.infer<typeof PairingCodeSchema>;
