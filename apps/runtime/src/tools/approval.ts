import { rt } from '../i18n.js';
import type { ConfirmDecision } from './render.js';
import type { ToolContext } from './types.js';

export interface ApprovalCard {
  title: string;
  description: string;
  risk: 'low' | 'medium' | 'high';
  confirm?: string;
  cancel?: string;
  /** Overrides ctx.confirmTimeoutMs for this wait. */
  timeoutMs?: number;
}

/** Shows an approval card and waits for the user. `aborted` is a decision too, so callers only act on 'approved'. */
export async function askApproval(
  ctx: ToolContext,
  card: ApprovalCard,
): Promise<{ decision: ConfirmDecision; surfaceId: string } | { error: string }> {
  const { surfaceId, result } = ctx.render.confirmSurface({
    title: card.title,
    description: card.description,
    risk: card.risk,
    confirm: card.confirm ?? rt(ctx.lang, 'confirmApprove'),
    cancel: card.cancel ?? rt(ctx.lang, 'confirmCancel'),
  });
  if (result.isError) return { error: result.text };
  return { decision: await ctx.confirm.wait(surfaceId, card.timeoutMs ?? ctx.confirmTimeoutMs, ctx.signal), surfaceId };
}
