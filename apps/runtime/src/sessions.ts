import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Engine } from '@tarry/shared';

export interface ConversationState {
  /** Engine that produced the last answer (for MEM-4 handoff on switch). */
  lastEngine?: Engine;
  sessions: Partial<Record<Engine, { sessionId: string; cwd: string }>>;
  /** Handoff summary waiting for the next run of `to` (set by a `handoff` job). */
  pendingHandoff?: { from: Engine; to: Engine; text: string };
  updatedAt: number;
}

const MAX_CONVERSATIONS = 500;

/** Small JSON-file store: per-conversation engine session ids + last engine. */
export class SessionStore {
  private data = new Map<string, ConversationState>();
  private writing: Promise<void> = Promise.resolve();

  constructor(private readonly file: string) {}

  static at(stateDir: string): SessionStore {
    return new SessionStore(join(stateDir, 'sessions.json'));
  }

  async load(): Promise<void> {
    try {
      const raw = JSON.parse(await readFile(this.file, 'utf8')) as Record<string, ConversationState>;
      this.data = new Map(Object.entries(raw));
    } catch {
      this.data = new Map();
    }
  }

  get(conversationId: string): ConversationState | undefined {
    return this.data.get(conversationId);
  }

  sessionFor(conversationId: string, engine: Engine, cwd: string): string | null {
    const s = this.data.get(conversationId)?.sessions[engine];
    return s && s.cwd === cwd ? s.sessionId : null;
  }

  async record(conversationId: string, engine: Engine, cwd: string, sessionId: string | undefined): Promise<void> {
    const cur = this.data.get(conversationId) ?? { sessions: {}, updatedAt: 0 };
    if (sessionId) cur.sessions[engine] = { sessionId, cwd };
    cur.lastEngine = engine;
    cur.updatedAt = Date.now();
    this.data.set(conversationId, cur);
    if (this.data.size > MAX_CONVERSATIONS) {
      const oldest = [...this.data.entries()].sort((a, b) => a[1].updatedAt - b[1].updatedAt).slice(0, this.data.size - MAX_CONVERSATIONS);
      for (const [k] of oldest) this.data.delete(k);
    }
    await this.persist();
  }

  /** Stop continuing the engine's session of a conversation: its next run starts a new one from recent history. */
  async dropSession(conversationId: string, engine: Engine): Promise<void> {
    const cur = this.data.get(conversationId);
    if (!cur?.sessions[engine]) return;
    delete cur.sessions[engine];
    await this.persist();
  }

  async setPendingHandoff(conversationId: string, handoff: { from: Engine; to: Engine; text: string }): Promise<void> {
    const cur = this.data.get(conversationId) ?? { sessions: {}, updatedAt: 0 };
    cur.pendingHandoff = handoff;
    cur.updatedAt = Date.now();
    this.data.set(conversationId, cur);
    await this.persist();
  }

  /** Returns and clears the pending handoff when it targets `engine`. */
  async takePendingHandoff(conversationId: string, engine: Engine): Promise<{ from: Engine; to: Engine; text: string } | null> {
    const cur = this.data.get(conversationId);
    if (!cur?.pendingHandoff || cur.pendingHandoff.to !== engine) return null;
    const h = cur.pendingHandoff;
    delete cur.pendingHandoff;
    await this.persist();
    return h;
  }

  async forget(conversationId: string): Promise<void> {
    if (this.data.delete(conversationId)) await this.persist();
  }

  private persist(): Promise<void> {
    const snapshot = JSON.stringify(Object.fromEntries(this.data));
    this.writing = this.writing
      .then(async () => {
        await mkdir(dirname(this.file), { recursive: true });
        const tmp = `${this.file}.${process.pid}.tmp`;
        await writeFile(tmp, snapshot, { mode: 0o600 });
        await rename(tmp, this.file);
      })
      .catch(() => undefined);
    return this.writing;
  }
}
