/**
 * The ONLY place where PC calls @tarry/shared helpers that return user-facing text, so each call
 * gets the current UI language.
 */
import {
  DOG_PRESET_META,
  dogLabel as sharedDogLabel,
  formatRemaining as sharedFormatRemaining,
  reminderOffsetLabel as sharedReminderOffsetLabel,
  type ReminderTargetKind,
} from '@tarry/shared';
import { currentLanguage, type Lang } from './index';

/** "1시간 뒤 마감이에요" / "Due in 1 hr". */
export function remainingText(remainingMs: number, kind: ReminderTargetKind = 'due', lang: Lang = currentLanguage()): string {
  return sharedFormatRemaining(remainingMs, kind, lang);
}

/** 120 -> "2시간 전" / "2 hrs before", 0 -> "정각" / "At time". */
export function offsetLabel(offsetMin: number, lang: Lang = currentLanguage()): string {
  return sharedReminderOffsetLabel(offsetMin, lang);
}

/** Dog preset name in the current language; `fallback` for an unknown id. */
export function dogLabel(id: string, fallback: string, lang: Lang = currentLanguage()): string {
  const meta = DOG_PRESET_META.find((d) => d.id === id);
  return meta ? sharedDogLabel(meta, lang) : fallback;
}
