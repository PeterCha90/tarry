import {
  DEFAULT_REMINDER_OFFSETS_MIN,
  MAX_REMINDERS_PER_ITEM,
  canAddReminder,
  offsetFromInput,
  planReminders,
  reminderOffsetLabel,
  type OffsetUnit,
  type Reminder,
  type ReminderDefaults,
  type ReminderPlan,
  type ReminderTargetKind,
  type ReminderTargetType,
} from '@tarry/shared';
import { TarryError, unwrap, unwrapMaybe, unwrapVoid } from './errors.js';
import type { ClientContext } from './types.js';

/** NOTI-8 presets (minutes before the target). */
export const REMINDER_PRESETS: readonly { label: string; offsetMin: number }[] = [
  { label: '정각', offsetMin: 0 },
  { label: '10분 전', offsetMin: 10 },
  { label: '30분 전', offsetMin: 30 },
  { label: '1시간 전', offsetMin: 60 },
  { label: '2시간 전', offsetMin: 120 },
  { label: '1일 전', offsetMin: 1440 },
  { label: '2일 전', offsetMin: 2880 },
];

export type ReminderSpec = 'default' | 'none' | readonly number[];

export interface ReminderTarget {
  type: ReminderTargetType;
  id: string;
  /** Due (todo) or start (event) time, ISO. Needed to evaluate NOTI-9. */
  targetAt: string;
}

export interface ReminderOutcome {
  /** Rows that were inserted (future reminders only). */
  created: Reminder[];
  plan: ReminderPlan;
  /** NOTI-9 creation confirmation, e.g. "1시간 뒤 마감이에요 · 이미 지난 알림 1개는 건너뛰었어요". Null when nothing to say. */
  confirmation: string | null;
}

export function kindOf(type: ReminderTargetType): ReminderTargetKind {
  return type === 'todo' ? 'due' : 'start';
}

/** NOTI-9: the text shown after creating an item whose reminder time (partly) already passed. */
export function confirmationText(plan: ReminderPlan): string | null {
  if (plan.skipped.length === 0 && !plan.targetPassed) return null;
  if (plan.targetPassed) return plan.remainingText;
  return `${plan.remainingText} · 이미 지난 알림 ${plan.skipped.length}개는 건너뛰었어요`;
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
    let created: Reminder[] = [];
    if (plan.schedule.length > 0) {
      const userId = await ctx.userId();
      const res = await supabase
        .from('reminders')
        .insert(
          plan.schedule.map((s) => ({
            user_id: userId,
            target_type: target.type,
            target_id: target.id,
            offset_min: s.offset_min,
            is_default: isDefault,
          })),
        )
        .select('*');
      created = unwrap(res) as unknown as Reminder[];
    }
    return { created, plan, confirmation: confirmationText(plan) };
  }

  const add: RemindersApi['add'] = async (target, offsetMin) => {
    const existing = await list(target.type, target.id);
    if (existing.some((r) => r.offset_min === offsetMin)) {
      throw new TarryError('validation', '같은 알림이 이미 있어요');
    }
    if (!canAddReminder(existing.length)) throw new TarryError('reminder_limit_exceeded');
    return insertPlanned(target, [offsetMin], false);
  };

  return {
    list,
    getDefaults,

    async createFor(target, spec) {
      if (spec === 'none') {
        const plan = planReminders({ targetAt: target.targetAt, offsetsMin: [], now: ctx.now(), kind: kindOf(target.type) });
        return { created: [], plan, confirmation: confirmationText(plan) };
      }
      const offsets = spec === 'default' ? (await getDefaults()).offsets_min : normalizeOffsets(spec);
      return insertPlanned(target, offsets, spec === 'default');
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
