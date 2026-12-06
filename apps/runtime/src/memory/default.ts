import { errMessage, type Logger } from '../log.js';
import type { Sb } from '../supabase.js';

/**
 * A freshly registered Core device has `memory_enabled = false` and the column default
 * `memory_status = 'unavailable'` (nothing has ever been reported). Only then do we apply the default.
 * A user who switched memory off later has a non-default status, so their choice is never overridden.
 */
export function isFreshMemoryRow(row: { memory_enabled: boolean; memory_status?: string | null }): boolean {
  return !row.memory_enabled && (row.memory_status ?? 'unavailable') === 'unavailable';
}

/**
 * Registration default: memory is on when ai-memory is available.
 * Returns true when the row was updated (the client update path allows these columns).
 */
export async function enableMemoryByDefault(sb: Sb, deviceId: string, memoryStatus: string, log: Logger): Promise<boolean> {
  if (memoryStatus !== 'ready') return false;
  const { error } = await sb.from('devices').update({ memory_enabled: true, memory_status: memoryStatus }).eq('id', deviceId);
  if (error) {
    log.warn('could not enable memory by default', errMessage(error.message));
    return false;
  }
  return true;
}
