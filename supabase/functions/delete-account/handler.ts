import type { Authenticate } from '../_shared/auth.ts';
import { HttpError, json, readJson, requireMethod, withErrors } from '../_shared/http.ts';

export type StepOutcome = 'done' | 'skipped';

export interface DeleteAccountDeps {
  authenticate: Authenticate;
  /** revoke the Google grant, stop the push channel, drop google_accounts. Best effort: must not block deletion. */
  disconnectGoogle: (userId: string) => Promise<void>;
  /** relay DELETE /users/:id/data (R2 files + memory backups). Throws when the relay did not confirm. */
  deleteRelayData: (userId: string) => Promise<StepOutcome>;
  /** storage objects are not removed by the auth.users cascade */
  deleteStorageObjects: (userId: string) => Promise<void>;
  /** deletes the auth user; every public table cascades from auth.users */
  deleteAuthUser: (userId: string) => Promise<void>;
}

/**
 * POST { confirm: true } -> { deleted: true, relay: "done" | "skipped" }
 * Order matters: external data first (a failure aborts, nothing local is lost and the call can be retried),
 * the auth user last (that is the point of no return; all DB rows go with it through ON DELETE CASCADE).
 */
export function createHandler(deps: DeleteAccountDeps) {
  return withErrors(async (req) => {
    requireMethod(req, 'POST');
    const user = await deps.authenticate(req);
    const body = await readJson(req).catch(() => ({} as Record<string, unknown>));
    if (body.confirm !== true) {
      throw new HttpError(400, 'confirmation_required', 'send { "confirm": true } to delete the account permanently');
    }

    await deps.disconnectGoogle(user.id).catch((e) => console.warn('google disconnect failed (continuing)', e));

    let relay: StepOutcome;
    try {
      relay = await deps.deleteRelayData(user.id);
    } catch (e) {
      console.error('relay deletion failed', e);
      throw new HttpError(502, 'relay_delete_failed', '파일/백업 삭제에 실패했어요. 잠시 후 다시 시도해주세요');
    }

    await deps.deleteStorageObjects(user.id).catch((e) => console.warn('storage cleanup failed (continuing)', e));
    await deps.deleteAuthUser(user.id);
    return json({ deleted: true, relay });
  });
}
