import { JobKindSchema, parseJobPayload, verifyJobSignature, type Database, type JobKind } from '@tarry/shared';
import type { Sb } from '../supabase.js';
import type { Language } from '@tarry/shared';
import { rt } from '../i18n.js';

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

const reject = (code: VerifyFailureCode, lang?: Language, extra?: string): VerifyResult => {
  const base = rt(lang, `v_${code}`);
  return { ok: false, code, message: extra ? `${base}: ${extra}` : base };
};

/**
 * PRD 7.1: remote requests can run commands on the Core PC, so every job must carry a valid Ed25519
 * signature from a non-revoked device of the SAME user before anything executes.
 * Signed string: `job.id|message_id|kind|sha256(canonicalJson(payload))` (`message_id` is '' when null).
 */
export async function verifyJob(job: JobRow, sb: Sb, userId: string, lang?: Language): Promise<VerifyResult> {
  if (job.user_id !== userId) return reject('wrong_user', lang);
  const kind = JobKindSchema.safeParse(job.kind);
  if (!kind.success) return reject('bad_kind', lang);
  if (!job.signature || !job.requested_by_device_id) return reject('unsigned', lang);

  // Always read the device fresh: revocation must take effect immediately.
  const { data: dev, error } = await sb
    .from('devices')
    .select('id,user_id,public_key,revoked_at')
    .eq('id', job.requested_by_device_id)
    .maybeSingle();
  if (error) return reject('lookup_failed', lang, error.message);
  if (!dev) return reject('unknown_device', lang);
  if (dev.user_id !== userId) return reject('device_user_mismatch', lang);
  if (dev.revoked_at) return reject('device_revoked', lang);
  if (!dev.public_key) return reject('no_public_key', lang);

  const okSig = verifyJobSignature(
    { id: job.id, message_id: job.message_id ?? '', kind: job.kind, payload: job.payload },
    job.signature,
    dev.public_key,
  );
  if (!okSig) return reject('bad_signature', lang);

  const p = parseJobPayload(kind.data, job.payload);
  if (!p.ok) return reject('bad_payload', lang, p.error);
  return { ok: true, kind: kind.data, payload: p.payload, deviceId: dev.id };
}
