import {
  DEFAULT_REMINDER_OFFSETS_MIN,
  MAX_REMINDERS_PER_ITEM,
  canAddReminder,
  offsetFromInput,
  planReminders,
  reminderOffsetLabel,
  type Language,
  type OffsetUnit,
  type Reminder,
  type ReminderDefaults,
  type ReminderPlan,
  type ReminderTargetKind,
  type ReminderTargetType,
} from '@tarry/shared';
import { TarryError, unwrap, unwrapMaybe, unwrapVoid } from './errors.js';
import type { ClientContext } from './types.js';
import { tr } from './messages.js';

/** NOTI-8 presets (minutes before the target). */
const PRESET_OFFSETS = [0, 10, 30, 60, 120, 1440, 2880] as const;

/** NOTI-8 presets with labels in `lang` (default Korean). */
export function reminderPresets(lang: Language = 'ko'): readonly { label: string; offsetMin: number }[] {
  return PRESET_OFFSETS.map((offsetMin) => ({ label: reminderOffsetLabel(offsetMin, lang), offsetMin }));
}

/** Korean presets (kept for existing callers; use `reminderPresets(lang)` for English). */
export const REMINDER_PRESETS: readonly { label: string; offsetMin: number }[] = reminderPresets('ko');

export type ReminderSpec = 'default' | 'none' | readonly number[];

export interface ReminderTarget {
  type: ReminderTargetType;
  id: string;
  /** Due (todo) or start (event) time, ISO. Needed to evaluate NOTI-9. */
  targetAt: string;
}

export interface ReminderOutcome {
  /**
   * Rows this call inserted. The server also applies the user's default reminders when a todo / event is created
   * (`apply_default_reminders` trigger), so for 'default' this is often empty: use `all` for what exists now.
   */
  created: Reminder[];
  /** Every reminder of the target after the call (server-created + client-created). */
  all: Reminder[];
  plan: ReminderPlan;
  /** NOTI-9 creation confirmation, e.g. "1시간 뒤 마감이에요 · 이미 지난 알림 1개는 건너뛰었어요". Null when nothing to say. */
  confirmation: string | null;
}

export function kindOf(type: ReminderTargetType): ReminderTargetKind {
  return type === 'todo' ? 'due' : 'start';
}

/** NOTI-9: the text shown after creating an item whose reminder time (partly) already passed. */
export function confirmationText(plan: ReminderPlan, lang?: Language): string | null {
  if (plan.skipped.length === 0 && !plan.targetPassed) return null;
  if (plan.targetPassed) return plan.remainingText;
  return tr(lang, 'skippedReminders', { remaining: plan.remainingText, n: plan.skipped.length });
}

export interface RemindersApi {
  list(type: ReminderTargetType, targetId: string): Promise<Reminder[]>;
  /** Inserts the reminders of `spec` that are still in the future (`default` = the user's defaults). */
  createFor(target: ReminderTarget, spec: ReminderSpec): Promise<ReminderOutcome>;
  /** NOTI-7: adds one reminder (max 5). A reminder whose time already passed is not created (NOTI-9). */
  add(target: ReminderTarget, offsetMin: number): Promise<ReminderOutcome>;
  /** NOTI-8: custom interval ("30", "minute"). Returns null for invalid input. */
  addCustom(target: ReminderTarget, value: number, unit: OffsetUnit): Promise<ReminderOutcome | null>;
  remove(reminderId: string): Promise<void>;
  /** NOTI-2: turn all reminders of an item off. */
  clear(type: ReminderTargetType, targetId: string): Promise<void>;
  getDefaults(): Promise<ReminderDefaults>;
  /** NOTI-3: global default offsets (max 5, de-duplicated). */
  setDefaults(offsetsMin: readonly number[]): Promise<ReminderDefaults>;
}

export function normalizeOffsets(offsets: readonly number[]): number[] {
  const out: number[] = [];
  for (const o of offsets) {
    if (!Number.isInteger(o) || o < 0) throw new TarryError('validation', `invalid reminder offset ${o}`);
    if (!out.includes(o)) out.push(o);
  }
  if (out.length > MAX_REMINDERS_PER_ITEM) throw new TarryError('reminder_limit_exceeded');
  return out;
}

export function createRemindersApi(ctx: ClientContext): RemindersApi {
  const { supabase } = ctx;

  const list: RemindersApi['list'] = async (type, targetId) => {
    const res = await supabase
      .from('reminders')
      .select('*')
      .eq('target_type', type)
      .eq('target_id', targetId)
      .order('offset_min', { ascending: false });
    return unwrap(res) as unknown as Reminder[];
  };

  const getDefaults: RemindersApi['getDefaults'] = async () => {
    const userId = await ctx.userId();
    const row = unwrapMaybe(await supabase.from('reminder_defaults').select('*').eq('user_id', userId).maybeSingle());
    if (row) return row as unknown as ReminderDefaults;
    return { user_id: userId, offsets_min: [...DEFAULT_REMINDER_OFFSETS_MIN], updated_at: new Date(ctx.now()).toISOString() };
  };

  /**
   * Inserts the planned reminders that do not exist yet. Past reminders are never created (NOTI-9). Tolerates the
   * server having created the defaults already (unique per target + offset).
   */
  async function insertPlanned(
    target: ReminderTarget,
    offsets: readonly number[],
    isDefault: boolean,
  ): Promise<ReminderOutcome> {
    const plan = planReminders({
      targetAt: target.targetAt,
      offsetsMin: offsets,
      now: ctx.now(),
      kind: kindOf(target.type),
    });
    const existing = await list(target.type, target.id);
    const have = new Set(existing.map((r) => r.offset_min));
    const missing = plan.schedule.filter((s) => !have.has(s.offset_min));
    let created: Reminder[] = [];
    if (missing.length > 0) {
      const userId = await ctx.userId();
      const res = await supabase
        .from('reminders')
        .upsert(
          missing.map((s) => ({
            user_id: userId,
            target_type: target.type,
            target_id: target.id,
            offset_min: s.offset_min,
            is_default: isDefault,
          })),
          { onConflict: 'target_type,target_id,offset_min', ignoreDuplicates: true },
        )
        .select('*');
      created = unwrap(res) as unknown as Reminder[];
    }
    return { created, all: [...existing, ...created], plan, confirmation: confirmationText(plan, ctx.language()) };
  }

  const add: RemindersApi['add'] = async (target, offsetMin) => {
    const existing = await list(target.type, target.id);
    const same = existing.find((r) => r.offset_min === offsetMin);
    if (same && !same.is_default) throw new TarryError('validation', tr(ctx.language(), 'sameReminderExists'));
    // a user-added reminder takes over a default one with the same offset (server does the same on insert)
    if (same) {
      unwrapVoid(await supabase.from('reminders').update({ is_default: false }).eq('id', same.id));
      const plan = planReminders({ targetAt: target.targetAt, offsetsMin: [offsetMin], now: ctx.now(), kind: kindOf(target.type), lang: ctx.language() });
      return {
        created: [],
        all: existing.map((r) => (r.id === same.id ? { ...r, is_default: false } : r)),
        plan,
        confirmation: confirmationText(plan, ctx.language()),
      };
    }
    // full of user-set reminders => no room; defaults are evicted by the server to make room
    if (!canAddReminder(existing.length) && !existing.some((r) => r.is_default)) {
      throw new TarryError('reminder_limit_exceeded');
    }
    return insertPlanned(target, [offsetMin], false);
  };

  return {
    list,
    getDefaults,

    async createFor(target, spec) {
      if (spec === 'default') return insertPlanned(target, (await getDefaults()).offsets_min, true);
      // explicit choice: the server already attached the defaults when the item was created, drop those first
      const keep = spec === 'none' ? [] : normalizeOffsets(spec);
      let del = supabase.from('reminders').delete().eq('target_type', target.type).eq('target_id', target.id).eq('is_default', true);
      if (keep.length > 0) del = del.not('offset_min', 'in', `(${keep.join(',')})`);
      unwrapVoid(await del);
      if (keep.length === 0) {
        const plan = planReminders({ targetAt: target.targetAt, offsetsMin: [], now: ctx.now(), kind: kindOf(target.type), lang: ctx.language() });
        return { created: [], all: await list(target.type, target.id), plan, confirmation: confirmationText(plan, ctx.language()) };
      }
      return insertPlanned(target, keep, false);
    },

    add,

    async addCustom(target, value, unit) {
      const offset = offsetFromInput(value, unit);
      if (offset === null) return null;
      return add(target, offset);
    },

    async remove(reminderId) {
      unwrapVoid(await supabase.from('reminders').delete().eq('id', reminderId));
    },

    async clear(type, targetId) {
      unwrapVoid(await supabase.from('reminders').delete().eq('target_type', type).eq('target_id', targetId));
    },

    async setDefaults(offsetsMin) {
      const offsets = normalizeOffsets(offsetsMin);
      const userId = await ctx.userId();
      const res = await supabase
        .from('reminder_defaults')
        .upsert({ user_id: userId, offsets_min: offsets }, { onConflict: 'user_id' })
        .select('*')
        .single();
      return unwrap(res) as unknown as ReminderDefaults;
    },
  };
}

export { reminderOffsetLabel };
