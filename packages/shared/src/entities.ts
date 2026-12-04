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
export type Json = string | number | boolean | null | { [key: string]: Json } | Json[];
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

export const DevicePlatformSchema = z.enum(['macos', 'windows', 'ios', 'android']);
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

export const JobKindSchema = z.enum(['chat', 'memory_list', 'memory_search', 'memory_delete', 'handoff']);
export type JobKind = z.infer<typeof JobKindSchema>;

export const ReminderTargetTypeSchema = z.enum(['todo', 'event']);
export type ReminderTargetType = z.infer<typeof ReminderTargetTypeSchema>;

export const SubscriptionPlanSchema = z.string();
export const SubscriptionStatusSchema = z.enum(['active', 'trial', 'expired']);
export type SubscriptionStatus = z.infer<typeof SubscriptionStatusSchema>;
export const SubscriptionStoreSchema = z.enum(['apple', 'google', 'web']);
export type SubscriptionStore = z.infer<typeof SubscriptionStoreSchema>;

// ---- tables ---------------------------------------------------------------

/** public.profiles (extends auth.users: id, email, created_at). */
export const ProfileSchema = z.object({
  id: UuidSchema,
  email: z.string().nullable(),
  created_at: TimestampSchema,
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
  memory_status: z.string().nullable(),
  /** Ed25519 public key, base64. */
  public_key: z.string().nullable(),
  revoked_at: TimestampSchema.nullable(),
  platform: DevicePlatformSchema.nullable(),
});
export type Device = z.infer<typeof DeviceSchema>;

export const AgentProfileSchema = z.object({
  user_id: UuidSchema,
  name: z.string(),
  image_url: z.string().nullable(),
  preset_id: z.string().nullable(),
});
export type AgentProfile = z.infer<typeof AgentProfileSchema>;

export const ConversationSchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  title: z.string().nullable(),
  created_at: TimestampSchema,
});
export type Conversation = z.infer<typeof ConversationSchema>;

export const MessageSchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  conversation_id: UuidSchema,
  role: MessageRoleSchema,
  content: z.string(),
  engine: z.string().nullable(),
  device_id: UuidSchema.nullable(),
  run_id: z.string().nullable(),
  status: MessageStatusSchema,
  surface_ids: z.array(z.string()),
  created_at: TimestampSchema,
});
export type Message = z.infer<typeof MessageSchema>;

export const UiSurfaceSchema = z.object({
  id: UuidSchema,
  message_id: UuidSchema,
  surface_id: z.string(),
  catalog_id: z.string(),
  a2ui_version: z.string(),
  /** A2UI messages (createSurface / updateComponents / ...). */
  operations: JsonSchema,
  data_model: JsonSchema.nullable(),
  updated_at: TimestampSchema,
});
export type UiSurface = z.infer<typeof UiSurfaceSchema>;

export const AgentJobSchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  message_id: UuidSchema,
  conversation_id: UuidSchema,
  requested_by_device_id: UuidSchema,
  engine: z.string().nullable(),
  kind: JobKindSchema,
  status: JobStatusSchema,
  payload: JsonSchema,
  result: JsonSchema.nullable(),
  error: z.string().nullable(),
  /** Ed25519 signature (base64) over the canonical job string. */
  signature: z.string(),
  created_at: TimestampSchema,
  started_at: TimestampSchema.nullable(),
  finished_at: TimestampSchema.nullable(),
});
export type AgentJob = z.infer<typeof AgentJobSchema>;

export const TodoCategorySchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  name: z.string(),
  /** PRD column `order` (reserved word in SQL; exposed as sort_order). */
  sort_order: z.number().int(),
});
export type TodoCategory = z.infer<typeof TodoCategorySchema>;

export const TodoSchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  category_id: UuidSchema.nullable(),
  title: z.string(),
  due_at: TimestampSchema.nullable(),
  done: z.boolean(),
});
export type Todo = z.infer<typeof TodoSchema>;

export const BookmarkCategorySchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  name: z.string(),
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
});
export type Bookmark = z.infer<typeof BookmarkSchema>;

export const CalendarEventSchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  google_event_id: z.string().nullable(),
  title: z.string(),
  start_at: TimestampSchema,
  end_at: TimestampSchema.nullable(),
  synced_at: TimestampSchema.nullable(),
});
export type CalendarEvent = z.infer<typeof CalendarEventSchema>;

export const ReminderSchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  target_type: ReminderTargetTypeSchema,
  target_id: UuidSchema,
  offset_min: z.number().int().nonnegative(),
  is_default: z.boolean(),
});
export type Reminder = z.infer<typeof ReminderSchema>;

export const ReminderDefaultsSchema = z.object({
  user_id: UuidSchema,
  offsets_min: z.array(z.number().int().nonnegative()),
});
export type ReminderDefaults = z.infer<typeof ReminderDefaultsSchema>;

export const GoogleAccountSchema = z.object({
  user_id: UuidSchema,
  /** Encrypted at rest; never sent to clients. */
  refresh_token: z.string(),
  calendar_id: z.string().nullable(),
  sync_token: z.string().nullable(),
});
export type GoogleAccount = z.infer<typeof GoogleAccountSchema>;

export const FileTransferSchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  r2_key: z.string(),
  size: z.number().int().nonnegative(),
  target_device_ids: z.array(UuidSchema),
  acked_device_ids: z.array(UuidSchema),
  expires_at: TimestampSchema,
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
});
export type Notification = z.infer<typeof NotificationSchema>;

export const SubscriptionSchema = z.object({
  user_id: UuidSchema,
  plan: SubscriptionPlanSchema,
  status: SubscriptionStatusSchema,
  store: SubscriptionStoreSchema.nullable(),
  expires_at: TimestampSchema.nullable(),
});
export type Subscription = z.infer<typeof SubscriptionSchema>;

export const MemoryBackupSchema = z.object({
  id: UuidSchema,
  user_id: UuidSchema,
  r2_key: z.string(),
  size: z.number().int().nonnegative(),
  created_at: TimestampSchema,
});
export type MemoryBackup = z.infer<typeof MemoryBackupSchema>;

export const PairingCodeSchema = z.object({
  code: z.string().regex(/^\d{6}$/),
  user_id: UuidSchema,
  core_device_id: UuidSchema,
  expires_at: TimestampSchema,
  used_at: TimestampSchema.nullable(),
});
export type PairingCode = z.infer<typeof PairingCodeSchema>;
