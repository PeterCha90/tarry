import { useEffect } from 'react';
import { createStore } from '@/data/store';
import { useConversations, useStore } from '@/data/hooks';

export interface AppState {
  /** User chose "나중에" on the pairing screen; do not nag again this session. */
  pairingSkipped: boolean;
  /** Conversation shown in the chat tab (null = most recent). */
  activeConversationId: string | null;
}

export const appStateStore = createStore<AppState>({ pairingSkipped: false, activeConversationId: null });

export function useAppState(): AppState {
  return useStore(appStateStore);
}

export function skipPairing(): void {
  appStateStore.update((s) => ({ ...s, pairingSkipped: true }));
}

export function setActiveConversation(id: string | null): void {
  appStateStore.update((s) => ({ ...s, activeConversationId: id }));
}

export function resetAppState(): void {
  appStateStore.set({ pairingSkipped: false, activeConversationId: null });
}

/** Current chat conversation; creates one when the account has none. */
export function useActiveConversationId(): string | null {
  const { activeConversationId } = useAppState();
  const { conversations, createConversation } = useConversations();
  const current = conversations.find((c) => c.id === activeConversationId) ?? conversations[0] ?? null;
  useEffect(() => {
    if (!current) void createConversation();
  }, [current, createConversation]);
  return current?.id ?? null;
}
