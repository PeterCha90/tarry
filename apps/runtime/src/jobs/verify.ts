import { JobKindSchema, parseJobPayload, verifyJobSignature, type Database, type JobKind } from '@tarry/shared';
import type { Sb } from '../supabase.js';

export type JobRow = Database['public']['Tables']['agent_jobs']['Row'];

export type VerifyFailureCode =
  | 'wrong_user'
  | 'unsigned'
  | 'unknown_device'
  | 'device_revoked'
  | 'device_user_mismatch'
  | 'no_public_key'
  | 'bad_signature'
  | 'bad_kind'
  | 'bad_payload'
  | 'lookup_failed';

export type VerifyResult =
  | { ok: true; kind: JobKind; payload: unknown; deviceId: string }
  | { ok: false; code: VerifyFailureCode; message: string };

const MSG: Record<VerifyFailureCode, string> = {
  wrong_user: '다른 사용자의 요청이에요',
  unsigned: '서명이 없는 요청이에요',
  unknown_device: '등록되지 않은 기기의 요청이에요',
  device_revoked: '해제된 기기의 요청이에요',
  device_user_mismatch: '기기와 사용자가 맞지 않아요',
  no_public_key: '기기의 공개 키가 없어요',
  bad_signature: '서명이 올바르지 않아요',
  bad_kind: '알 수 없는 요청 종류예요',
  bad_payload: '요청 내용이 올바르지 않아요',
  lookup_failed: '기기 정보를 확인하지 못했어요',
};

const reject = (code: VerifyFailureCode, extra?: string): VerifyResult => ({ ok: false, code, message: extra ? `${MSG[code]}: ${extra}` : MSG[code] });

/**
 * PRD 7.1: remote requests can run commands on the Core PC, so every job must carry a valid Ed25519
 * signature from a non-revoked device of the SAME user before anything executes.
 * Signed string: `job.id|message_id|kind|sha256(canonicalJson(payload))` (`message_id` is '' when null).
 */
export async function verifyJob(job: JobRow, sb: Sb, userId: string): Promise<VerifyResult> {
  if (job.user_id !== userId) return reject('wrong_user');
  const kind = JobKindSchema.safeParse(job.kind);
  if (!kind.success) return reject('bad_kind');
  if (!job.signature || !job.requested_by_device_id) return reject('unsigned');

  // Always read the device fresh: revocation must take effect immediately.
  const { data: dev, error } = await sb
    .from('devices')
    .select('id,user_id,public_key,revoked_at')
    .eq('id', job.requested_by_device_id)
    .maybeSingle();
  if (error) return reject('lookup_failed', error.message);
  if (!dev) return reject('unknown_device');
  if (dev.user_id !== userId) return reject('device_user_mismatch');
  if (dev.revoked_at) return reject('device_revoked');
  if (!dev.public_key) return reject('no_public_key');

  const okSig = verifyJobSignature(
    { id: job.id, message_id: job.message_id ?? '', kind: job.kind, payload: job.payload },
    job.signature,
    dev.public_key,
  );
  if (!okSig) return reject('bad_signature');

  const p = parseJobPayload(kind.data, job.payload);
  if (!p.ok) return reject('bad_payload', p.error);
  return { ok: true, kind: kind.data, payload: p.payload, deviceId: dev.id };
}
