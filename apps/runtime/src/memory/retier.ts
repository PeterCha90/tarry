import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { errMessage, type Logger } from '../log.js';
import { CONVERSATION_TIER, type MemoryService } from './service.js';
import { splitPage } from './summary.js';

const FILE = 'memory-tier.json';

export interface RetierDeps {
  memory: Pick<MemoryService, 'ready' | 'conversationPaths' | 'readPage' | 'writePage'>;
  /** True while a chat (or any) job is running: the move waits. */
  isBusy: () => boolean;
  log: Logger;
  stateDir: string;
  idleMs?: number;
  readyTimeoutMs?: number;
  now?: () => Date;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export interface RetierResult {
  moved: number;
  stopped?: 'done_before' | 'aborted' | 'memory';
}

const defaultSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    t.unref?.();
    signal?.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true });
  });

/**
 * One-time move of the conversations remembered by earlier versions into the tier ai-memory forgets by its own formula.
 * They were written in its default tier (semantic), which it keeps forever. A page is written again unchanged,
 * only its tier differs; ai-memory counts its age from that rewrite, so an old page gets the full time of a new one.
 * Runs once: `memory-tier.json` is written only after a pass in which every page could be read and written.
 */
export async function retierConversations(d: RetierDeps, signal: AbortSignal): Promise<RetierResult> {
  const file = join(d.stateDir, FILE);
  const sleep = d.sleep ?? defaultSleep;
  const idleMs = d.idleMs ?? 60_000;
  let moved = 0;
  try {
    if ((JSON.parse(await readFile(file, 'utf8')) as { done?: unknown }).done === true) return { moved, stopped: 'done_before' };
  } catch {
    // not done yet
  }
  const deadline = Date.now() + (d.readyTimeoutMs ?? 120_000);
  while (!d.memory.ready) {
    if (signal.aborted) return { moved, stopped: 'aborted' };
    if (Date.now() > deadline) return { moved, stopped: 'memory' };
    await sleep(idleMs, signal);
  }
  let paths: string[];
  try {
    paths = await d.memory.conversationPaths(d.now ? d.now() : new Date());
  } catch (e) {
    d.log.debug('memory tier move: list failed', errMessage(e));
    return { moved, stopped: 'memory' };
  }
  let complete = true;
  for (const path of paths) {
    while (d.isBusy()) {
      if (signal.aborted) return { moved, stopped: 'aborted' };
      await sleep(idleMs, signal);
    }
    if (signal.aborted) return { moved, stopped: 'aborted' };
    const page = await d.memory.readPage(path);
    if (!page) {
      complete = false;
      continue;
    }
    // a page cut short by the read limit cannot be written back whole: it stays as it is
    if (page.kind !== 'conversation' || page.tier === CONVERSATION_TIER || page.truncated) continue;
    const parts = splitPage(page.body);
    const ok = await d.memory.writePage(page.scope, {
      path: page.path,
      kind: 'conversation',
      ...(parts.title ? { title: parts.title } : {}),
      ...(parts.description ? { description: parts.description } : {}),
      ...(parts.description ?? parts.title ? { abstract: parts.description ?? parts.title } : {}),
      body: parts.rest,
      ...(page.pageId ? { expectedPageId: page.pageId } : {}),
    });
    if (ok) moved++;
    else complete = false;
  }
  if (complete) {
    try {
      await mkdir(d.stateDir, { recursive: true });
      await writeFile(file, JSON.stringify({ done: true }), 'utf8');
    } catch (e) {
      d.log.debug('memory tier ledger not saved', errMessage(e));
    }
  }
  return { moved };
}
