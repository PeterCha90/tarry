import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { A2uiActionPayload, AgentJob, Engine, Message, UiSurface } from '@tarry/shared';
import type { MessagePage, SendMessageInput } from '../chat.js';
import type { LiveRun } from '../live/run-state.js';
import { buildChatItems, deriveQueueState, type ChatItem, type QueueState } from '../live/view.js';
import { qk } from './keys.js';
import { useTarryClient } from './provider.js';
import { useCoreStatus, type UseCoreStatus } from './use-devices.js';
import { useLanguageValue } from './use-language.js';

export function useConversations() {
  const client = useTarryClient();
  return useQuery({ queryKey: qk.conversations, queryFn: () => client.chat.listConversations() });
}

export function useCreateConversation() {
  const client = useTarryClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (title?: string | null) => client.chat.createConversation(title ?? null),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.conversations }),
  });
}

export function useRenameConversation() {
  const client = useTarryClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; title: string }) => client.chat.renameConversation(v.id, v.title),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.conversations }),
  });
}

/** CHAT-8: delete a whole conversation (all devices). */
export function useDeleteConversation() {
  const client = useTarryClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => client.chat.deleteConversation(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.chat }),
  });
}

/** CHAT-8: delete a date range. */
export function useDeleteMessagesBetween() {
  const client = useTarryClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { from: Date | string; to: Date | string; conversationId?: string | null }) =>
      client.chat.deleteMessagesBetween(v),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.chat }),
  });
}

/**
 * Live runs belong to a conversation through the AG-UI `threadId` (runtime contract: threadId = conversation id).
 * Runs without a threadId yet are shown optimistically.
 */
export function runBelongsTo(run: LiveRun, conversationId: string | null): boolean {
  return run.threadId === null || conversationId === null || run.threadId === conversationId;
}

export interface UseChat {
  items: ChatItem[];
  isLoading: boolean;
  error: unknown;
  hasOlder: boolean;
  isLoadingOlder: boolean;
  loadOlder: () => Promise<void>;
  /** Inserts the message + signed job. Resolves when both rows exist (the answer streams in later). */
  send: (input: Omit<SendMessageInput, 'conversationId'>) => Promise<{ message: Message; job: AgentJob | null }>;
  isSending: boolean;
  /** A2UI agent action (button) -> job. */
  sendAction: (action: A2uiActionPayload, engine?: Engine) => Promise<AgentJob>;
  /** MEM-4 / CHAT-2: ask the runtime to hand over to another engine. */
  switchEngine: (from: Engine, to: Engine, summary?: string) => Promise<AgentJob>;
  queue: QueueState;
  core: UseCoreStatus;
  /** An agent run is streaming or a job is running. */
  busy: boolean;
}

/** Everything a chat screen needs for one conversation. */
export function useChat(conversationId: string | null): UseChat {
  const client = useTarryClient();
  const qc = useQueryClient();
  const core = useCoreStatus();
  const language = useLanguageValue();
  const live = useSyncExternalStore(client.live.subscribe, client.live.getSnapshot, client.live.getSnapshot);

  const messagesQ = useInfiniteQuery({
    queryKey: qk.messages(conversationId),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }): Promise<MessagePage> => client.chat.listMessages(conversationId, { before: pageParam }),
    getNextPageParam: (last) => last.nextCursor,
  });

  const messages = useMemo<Message[]>(() => {
    const seen = new Map<string, Message>();
    for (const page of [...(messagesQ.data?.pages ?? [])].reverse()) for (const m of page.messages) seen.set(m.id, m);
    return [...seen.values()].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  }, [messagesQ.data]);

  const surfaceMessageIds = useMemo(
    () => messages.filter((m) => m.role === 'agent' && m.surface_ids.length > 0).map((m) => m.id),
    [messages],
  );
  const surfacesQ = useQuery({
    queryKey: qk.surfaces(conversationId, surfaceMessageIds.join(',')),
    queryFn: (): Promise<UiSurface[]> => client.chat.listSurfaces(surfaceMessageIds),
    enabled: surfaceMessageIds.length > 0,
  });

  const jobsQ = useQuery({
    queryKey: qk.jobsFor(conversationId),
    queryFn: () => client.jobs.listRecent(conversationId),
  });

  const items = useMemo(() => {
    const runs: Record<string, LiveRun> = {};
    const order: string[] = [];
    for (const id of live.order) {
      const run = live.runs[id];
      if (run && runBelongsTo(run, conversationId)) {
        runs[id] = run;
        order.push(id);
      }
    }
    return buildChatItems({
      messages,
      surfaceRows: surfacesQ.data ?? [],
      runs,
      runOrder: order,
      jobs: jobsQ.data ?? [],
      lang: language,
    });
  }, [messages, surfacesQ.data, live, jobsQ.data, conversationId, language]);

  const queue = useMemo(() => deriveQueueState(jobsQ.data ?? [], core.online), [jobsQ.data, core.online]);

  const sendM = useMutation({
    mutationFn: (input: Omit<SendMessageInput, 'conversationId'>) => client.chat.sendMessage({ ...input, conversationId }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: qk.messages(conversationId) });
      void qc.invalidateQueries({ queryKey: qk.jobs });
    },
  });

  const sendAction = useCallback(
    async (action: A2uiActionPayload, engine?: Engine) => {
      const job = await client.chat.sendAgentAction({ conversationId, action, ...(engine ? { engine } : {}) });
      void qc.invalidateQueries({ queryKey: qk.jobs });
      return job;
    },
    [client, conversationId, qc],
  );

  const switchEngine = useCallback(
    async (from: Engine, to: Engine, summary?: string) => {
      const job = await client.chat.requestEngineSwitch({ conversationId, from, to, ...(summary ? { summary } : {}) });
      void qc.invalidateQueries({ queryKey: qk.jobs });
      return job;
    },
    [client, conversationId, qc],
  );

  const loadOlder = useCallback(async () => {
    if (messagesQ.hasNextPage && !messagesQ.isFetchingNextPage) await messagesQ.fetchNextPage();
  }, [messagesQ]);

  const busy = queue.running > 0 || Object.values(live.runs).some((r) => r.status === 'running' && runBelongsTo(r, conversationId));

  return {
    items,
    isLoading: messagesQ.isPending,
    error: messagesQ.error ?? jobsQ.error ?? surfacesQ.error,
    hasOlder: messagesQ.hasNextPage ?? false,
    isLoadingOlder: messagesQ.isFetchingNextPage,
    loadOlder,
    send: sendM.mutateAsync,
    isSending: sendM.isPending,
    sendAction,
    switchEngine,
    queue,
    core,
    busy,
  };
}
