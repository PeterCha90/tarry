import type { A2uiActionPayload, AgentJob, Conversation, Engine, Message, UiSurface } from '@tarry/shared';
import { TarryError, toTarryError, unwrap, unwrapMaybe, unwrapVoid } from './errors.js';
import type { JobsApi } from './jobs.js';
import type { ClientContext } from './types.js';
import { notesTitle } from '@tarry/shared';
import { tr } from './messages.js';

export const MESSAGE_PAGE_SIZE = 30;
/** Most rows `listMessages` returns when it is asked for everything since a moment (`since`). */
export const MESSAGE_SINCE_MAX = 500;
/** Longest keyword `searchMessages` looks for; anything longer is cut. */
export const SEARCH_KEYWORD_MAX = 100;
/** Hits one `searchMessages` call returns unless told otherwise. */
export const SEARCH_LIMIT = 50;

/** A keyword as an `ilike` pattern that matches it anywhere: `%`, `_` and `\` are wildcards there, so they are escaped. */
export function likePattern(keyword: string): string {
  return `%${keyword.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}
/**
 * Korean title of the notes conversation (the Archive); use `notesTitle(lang)` from @tarry/shared for display.
 * Nothing matches rows by this title (they are found by `kind = 'notes'`), so rows stored as 메모장 or Notes still work.
 */
export const NOTES_TITLE = '보관소';

export interface MessagePage {
  /** Oldest first (render order). */
  messages: Message[];
  /** Pass as `before` to load older messages; null when there is nothing older. */
  nextCursor: string | null;
}

export interface SendMessageInput {
  conversationId: string | null;
  text: string;
  engine?: Engine;
  /** `file_transfers` ids from `files.send` (CHAT-6). */
  attachmentTransferIds?: string[];
  /** The agent message this one comments on. Sent only when set, so a database without `reply_to_id` still takes normal messages. */
  replyToMessageId?: string;
  /** The 메모장 note open next to the chat. Travels with the job only, so "this note" means something to the agent. */
  openNoteId?: string;
}

export interface SendMessageResult {
  message: Message;
  /** null for 보관소 (notes) messages: no job is submitted and the agent never answers. */
  job: AgentJob | null;
}

export interface SendNoteInput {
  /** The notes conversation (see `getOrCreateNotesConversation`). */
  conversationId: string;
  text: string;
  /** `file_transfers` ids from `files.send`. */
  attachmentTransferIds?: string[];
}

export interface SendAgentActionInput {
  conversationId: string | null;
  action: A2uiActionPayload;
  engine?: Engine;
}

export interface ChatApi {
  /** The 보관소 (kind 'notes') conversation always comes first, the rest newest-updated first. */
  listConversations(): Promise<Conversation[]>;
  /**
   * The user's single 보관소 (notes-to-self) conversation. Race-safe: the unique partial index
   * `conversations_one_notes_per_user` decides, a losing insert re-reads the winner.
   */
  getOrCreateNotesConversation(): Promise<Conversation>;
  /** Stores a note (text and/or files) in 보관소. Never creates a job; the agent does not answer. */
  sendNote(input: SendNoteInput): Promise<SendMessageResult>;
  createConversation(title?: string | null): Promise<Conversation>;
  renameConversation(id: string, title: string): Promise<Conversation>;
  /** CHAT-8: delete one conversation (messages, surfaces and jobs cascade) on all devices. */
  deleteConversation(id: string): Promise<void>;
  /** CHAT-8: delete messages in a time range (optionally within one conversation). Returns the deleted count. */
  deleteMessagesBetween(range: { from: Date | string; to: Date | string; conversationId?: string | null }): Promise<number>;
  /**
   * Newest page first; page back with `before = previous.nextCursor`. `conversationId: null` = messages without one.
   * With `since` (ISO, inclusive) the page is everything from that moment to now instead (at most `limit`, default
   * `MESSAGE_SINCE_MAX`, newest kept): how a screen brings an older message found by search into view.
   */
  listMessages(
    conversationId: string | null,
    opts?: { before?: string | null; limit?: number; since?: string | null },
  ): Promise<MessagePage>;
  /**
   * Keyword search over the user's own messages in every conversation and 보관소 (both the user's and the agent's
   * words), newest first. Case-insensitive, matches anywhere in the text. A blank keyword returns nothing without
   * asking the server.
   */
  searchMessages(keyword: string, opts?: { limit?: number }): Promise<Message[]>;
  /**
   * Edit the text of one of the user's own messages (chat or 보관소). The server stamps `edited_at`.
   * In chat this does not ask the agent again: its earlier answer stays as it was.
   */
  editMessage(id: string, text: string): Promise<Message>;
  /**
   * Takes one file off a 보관소 note (`messages.attachment_transfer_ids`). A note left with no text and no files is
   * deleted. Returns the updated message, or null when it was deleted. Deleting the relay blob is the caller's job.
   */
  removeAttachment(messageId: string, transferId: string): Promise<Message | null>;
  /**
   * Deletes one of the user's own messages (a 보관소 note) with the whole row, files included. Only `role = 'user'`
   * rows are touched. Deleting relay blobs is the caller's job, like with `removeAttachment`.
   */
  deleteMessage(id: string): Promise<void>;
  /** Persisted A2UI surfaces of messages (GUI-12 late join). */
  listSurfaces(messageIds: readonly string[]): Promise<UiSurface[]>;
  /**
   * Inserts the user message and a signed `agent_jobs` row (kind=chat). Rolls the message back if the job fails.
   * In a notes conversation it only inserts the message (see `sendNote`) and returns `job: null`.
   */
  sendMessage(input: SendMessageInput): Promise<SendMessageResult>;
  /** A2UI agent action (button press) -> `agent_jobs` row kind=chat with `{ action, surfaceId, context }`. */
  sendAgentAction(input: SendAgentActionInput): Promise<AgentJob>;
  /** Ask the runtime to hand the conversation over to another engine (kind=handoff). */
  requestEngineSwitch(input: { conversationId: string | null; from: Engine; to: Engine; summary?: string }): Promise<AgentJob>;
}

/** PostgREST / Postgres unique violation. */
const isUniqueViolation = (e: unknown): boolean => {
  const err = e as { code?: string; details?: unknown; message?: string } | null;
  return err?.code === '23505' || /duplicate key|unique constraint/i.test(err?.message ?? '');
};

/** Notes first, then the order the server gave (updated_at desc). */
export function notesFirst<T extends { kind?: string }>(list: readonly T[]): T[] {
  return [...list.filter((c) => c.kind === 'notes'), ...list.filter((c) => c.kind !== 'notes')];
}

const toIso = (d: Date | string) => (d instanceof Date ? d.toISOString() : d);

export function createChatApi(ctx: ClientContext, jobs: JobsApi): ChatApi {
  const { supabase, keyStore } = ctx;

  const insertNote = async (input: SendNoteInput): Promise<SendMessageResult> => {
    const text = input.text.trim();
    if (!text && !input.attachmentTransferIds?.length) throw new TarryError('validation', 'empty message');
    const key = await keyStore.getDeviceKey();
    if (!key?.deviceId) throw new TarryError('device_not_registered');
    const userId = await ctx.userId();
    const res = await supabase
      .from('messages')
      .insert({
        id: ctx.newId(),
        user_id: userId,
        conversation_id: input.conversationId,
        role: 'user',
        content: text,
        engine: null,
        device_id: key.deviceId,
        status: 'complete',
        ...(input.attachmentTransferIds?.length ? { attachment_transfer_ids: input.attachmentTransferIds } : {}),
      })
      .select('*')
      .single();
    return { message: unwrap(res) as unknown as Message, job: null };
  };

  return {
    async listConversations() {
      const res = await supabase.from('conversations').select('*').order('updated_at', { ascending: false });
      return notesFirst(unwrap(res) as unknown as Conversation[]);
    },

    async getOrCreateNotesConversation() {
      const read = async () =>
        unwrapMaybe(await supabase.from('conversations').select('*').eq('kind', 'notes').limit(1).maybeSingle()) as unknown as Conversation | null;
      const existing = await read();
      if (existing) return existing;
      const userId = await ctx.userId();
      const ins = await supabase
        .from('conversations')
        .insert({ id: ctx.newId(), user_id: userId, kind: 'notes', title: notesTitle(ctx.language()) })
        .select('*')
        .single();
      if (ins.error) {
        // another device / tab created it between our read and insert: the unique index made us lose, use the winner
        if (isUniqueViolation(ins.error)) {
          const winner = await read();
          if (winner) return winner;
        }
        unwrap(ins);
      }
      return ins.data as unknown as Conversation;
    },

    async sendNote(input) {
      return insertNote(input);
    },

    async createConversation(title = null) {
      const userId = await ctx.userId();
      const res = await supabase
        .from('conversations')
        .insert({ id: ctx.newId(), user_id: userId, title })
        .select('*')
        .single();
      return unwrap(res) as unknown as Conversation;
    },

    async renameConversation(id, title) {
      const res = await supabase.from('conversations').update({ title }).eq('id', id).select('*').single();
      return unwrap(res) as unknown as Conversation;
    },

    async deleteConversation(id) {
      unwrapVoid(await supabase.rpc('delete_conversation', { p_conversation_id: id }));
    },

    async deleteMessagesBetween({ from, to, conversationId }) {
      const res = await supabase.rpc('delete_messages_between', {
        p_from: toIso(from),
        p_to: toIso(to),
        ...(conversationId ? { p_conversation_id: conversationId } : {}),
      });
      return unwrap(res) as number;
    },

    async listMessages(conversationId, opts = {}) {
      const limit = opts.limit ?? (opts.since ? MESSAGE_SINCE_MAX : MESSAGE_PAGE_SIZE);
      let q = supabase.from('messages').select('*');
      q = conversationId === null ? q.is('conversation_id', null) : q.eq('conversation_id', conversationId);
      if (opts.before) q = q.lt('created_at', opts.before);
      if (opts.since) q = q.gte('created_at', opts.since);
      // newest first so the page boundary is stable; fetch one extra row to know whether older rows exist
      const rows = unwrap(await q.order('created_at', { ascending: false }).limit(limit + 1)) as unknown as Message[];
      const hasMore = rows.length > limit;
      const page = (hasMore ? rows.slice(0, limit) : rows).reverse();
      return { messages: page, nextCursor: hasMore ? (page[0]?.created_at ?? null) : null };
    },

    async searchMessages(keyword, opts = {}) {
      const word = keyword.trim().slice(0, SEARCH_KEYWORD_MAX);
      if (!word) return [];
      const res = await supabase
        .from('messages')
        .select('*')
        .ilike('content', likePattern(word))
        .order('created_at', { ascending: false })
        .limit(opts.limit ?? SEARCH_LIMIT);
      return unwrap(res) as unknown as Message[];
    },

    async listSurfaces(messageIds) {
      if (messageIds.length === 0) return [];
      const res = await supabase
        .from('ui_surfaces')
        .select('*')
        .in('message_id', [...messageIds])
        .order('created_at', { ascending: true });
      return unwrap(res) as unknown as UiSurface[];
    },

    async removeAttachment(messageId, transferId) {
      const row = unwrap(
        await supabase.from('messages').select('id, content, attachment_transfer_ids').eq('id', messageId).eq('role', 'user').single(),
      ) as unknown as Pick<Message, 'id' | 'content' | 'attachment_transfer_ids'>;
      const rest = (row.attachment_transfer_ids ?? []).filter((id) => id !== transferId);
      if (rest.length === 0 && !row.content?.trim()) {
        unwrapVoid(await supabase.from('messages').delete().eq('id', messageId));
        return null;
      }
      const res = await supabase.from('messages').update({ attachment_transfer_ids: rest }).eq('id', messageId).select('*').single();
      return unwrap(res) as unknown as Message;
    },

    async deleteMessage(id) {
      unwrapVoid(await supabase.from('messages').delete().eq('id', id).eq('role', 'user'));
    },

    async editMessage(id, text) {
      const content = text.trim();
      if (!content) throw new TarryError('validation', tr(ctx.language(), 'contentRequired'));
      const res = await supabase.from('messages').update({ content }).eq('id', id).eq('role', 'user').select('*').single();
      return unwrap(res) as unknown as Message;
    },

    async sendMessage(input) {
      const text = input.text.trim();
      if (!text && !input.attachmentTransferIds?.length) throw new TarryError('validation', 'empty message');
      if (input.conversationId) {
        const conv = unwrapMaybe(await supabase.from('conversations').select('kind').eq('id', input.conversationId).maybeSingle()) as { kind?: string } | null;
        if (conv?.kind === 'notes') {
          return insertNote({
            conversationId: input.conversationId,
            text,
            ...(input.attachmentTransferIds?.length ? { attachmentTransferIds: input.attachmentTransferIds } : {}),
          });
        }
      }
      const key = await keyStore.getDeviceKey();
      if (!key?.deviceId) throw new TarryError('device_not_registered');
      const userId = await ctx.userId();
      const messageId = ctx.newId();
      const msgRes = await supabase
        .from('messages')
        .insert({
          id: messageId,
          user_id: userId,
          conversation_id: input.conversationId,
          role: 'user',
          content: text,
          engine: input.engine ?? null,
          device_id: key.deviceId,
          status: 'complete',
          // also kept on the row (not only in the job payload) so every device can show the files after the job ages out
          ...(input.attachmentTransferIds?.length ? { attachment_transfer_ids: input.attachmentTransferIds } : {}),
          ...(input.replyToMessageId ? { reply_to_id: input.replyToMessageId } : {}),
        })
        .select('*')
        .single();
      const message = unwrap(msgRes) as unknown as Message;
      try {
        const job = await jobs.submit({
          kind: 'chat',
          payload: {
            prompt: text,
            ...(input.engine ? { engine: input.engine } : {}),
            ...(input.attachmentTransferIds?.length ? { attachment_transfer_ids: input.attachmentTransferIds } : {}),
            ...(input.replyToMessageId ? { reply_to_message_id: input.replyToMessageId } : {}),
            ...(input.openNoteId ? { open_note_id: input.openNoteId } : {}),
          },
          conversationId: input.conversationId,
          messageId,
          engine: input.engine ?? null,
        });
        return { message, job };
      } catch (e) {
        // do not leave an orphan message that no job will ever answer
        await supabase.from('messages').delete().eq('id', messageId);
        throw e instanceof TarryError ? e : toTarryError(e);
      }
    },

    sendAgentAction(input) {
      return jobs.submit({
        kind: 'chat',
        payload: { action: input.action, ...(input.engine ? { engine: input.engine } : {}) },
        conversationId: input.conversationId,
        engine: input.engine ?? null,
      });
    },

    requestEngineSwitch({ conversationId, from, to, summary }) {
      if (from === to) return Promise.reject(new TarryError('validation', 'engines are identical'));
      return jobs.submit({
        kind: 'handoff',
        payload: { from_engine: from, to_engine: to, ...(summary ? { summary } : {}) },
        conversationId,
        engine: to,
      });
    },
  };
}
