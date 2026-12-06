import { z } from 'zod';
import { MAX_CHART_ROWS } from './constants.js';

/** Component id reference (`ref`). */
export const ComponentIdSchema = z.string().min(1, 'component id must not be empty');

/** Data model binding: `{ "path": "/json/pointer" }` (relative paths resolve inside List templates). */
export const BindingSchema = z.object({ path: z.string().min(1) }).strict();
export type Binding = z.infer<typeof BindingSchema>;

export function isBinding(v: unknown): v is Binding {
  return (
    typeof v === 'object' &&
    v !== null &&
    !Array.isArray(v) &&
    typeof (v as { path?: unknown }).path === 'string' &&
    Object.keys(v).length === 1
  );
}

/** Dyn<T>: literal or binding. */
export const dyn = <T extends z.ZodType>(literal: T) => z.union([literal, BindingSchema]);

export const DynStringSchema = dyn(z.string());
export const DynNumberSchema = dyn(z.number());
export type DynString = string | Binding;
export type DynNumber = number | Binding;

export const RowSchema = z.record(z.string(), z.unknown());
/** Array of rows (max 500, GUI-6) or a binding to one. */
export const DynRowsSchema = dyn(
  z.array(RowSchema).max(MAX_CHART_ROWS, `too many rows: at most ${MAX_CHART_ROWS} allowed (GUI-6); aggregate or downsample`),
);
/** Generic (non-chart) list of rows or a binding. */
export const DynListSchema = dyn(z.array(z.unknown()));

/** JSON pointer for `bind`. */
export const BindPathSchema = z
  .string()
  .regex(/^\/[^\s]*$/, 'bind must be a JSON pointer starting with "/" (e.g. "/form/name")');

export const Iso8601Schema = z.iso.datetime({ offset: true });
export const IsoDateSchema = z.iso.date();
export const MonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'month must be YYYY-MM');

export const ToneSchema = z.enum(['neutral', 'info', 'success', 'warning', 'danger']);
export const GapSchema = z.enum(['sm', 'md', 'lg']);
export const AlignSchema = z.enum(['start', 'center', 'end', 'stretch']);

export const HttpsUrlSchema = z
  .string()
  .regex(/^https:\/\/\S+$/, 'url must start with https://');

export const ICON_NAMES = [
  'check', 'close', 'plus', 'minus', 'search', 'calendar', 'clock', 'bell', 'star', 'heart',
  'home', 'user', 'users', 'settings', 'mail', 'phone', 'link', 'file', 'folder', 'image',
  'trash', 'edit', 'copy', 'download', 'upload', 'share', 'warning', 'info', 'error', 'success',
  'help', 'refresh', 'arrow-up', 'arrow-down', 'arrow-left', 'arrow-right', 'chevron-up',
  'chevron-down', 'chevron-left', 'chevron-right', 'bookmark', 'todo', 'map-pin', 'tag', 'flag',
  'lock', 'eye', 'send', 'sparkles', 'bolt', 'sun', 'moon', 'paw',
] as const;
export const IconNameSchema = z.enum(ICON_NAMES);
