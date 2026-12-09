import { useEffect } from 'react';
import { createStore } from '@/data/store';
import { clearAllDrafts } from '@/features/chat/drafts';
import { useConversations, useStore } from '@/data/hooks';

export interface AppState {
  /** User chose "나중에" on the pairing screen; do not nag again this session. */
  pairingSkipped: boolean;
  /** Conversation shown in the chat tab (null = most recent). */
  activeConversationId: string | null;
  /** The chat conversation that was open last (never 메모장): where a swipe out of 메모장 goes back to. */
  lastChatId: string | null;
  /** A message the chat screen should bring to the middle of its list (picked in the search); cleared once handled. */
  focusMessage: FocusMessage | null;
}

export interface FocusMessage {
  conversationId: string;
  messageId: string;
  /** ISO moment of the message: how far back an older hit has to be loaded. */
  createdAt: string;
}

export const appStateStore = createStore<AppState>({ pairingSkipped: false, activeConversationId: null, lastChatId: null, focusMessage: null });

export function useAppState(): AppState {
  return useStore(appStateStore);
}

export function skipPairing(): void {
  appStateStore.update((s) => ({ ...s, pairingSkipped: true }));
}

export function setActiveConversation(id: string | null): void {
  appStateStore.update((s) => ({ ...s, activeConversationId: id }));
}

export function setFocusMessage(target: FocusMessage | null): void {
  appStateStore.update((s) => ({ ...s, focusMessage: target }));
}

export function resetAppState(): void {
  appStateStore.set({ pairingSkipped: false, activeConversationId: null, lastChatId: null, focusMessage: null });
  clearAllDrafts();
}

/** Current chat conversation; creates one when the account has none. */
export function useActiveConversationId(): string | null {
  const { activeConversationId } = useAppState();
  const { conversations, ensureConversation } = useConversations();
  // default = the newest *chat* conversation; 메모장 (notes) is only open when picked explicitly
  const current = conversations.find((c) => c.id === activeConversationId) ?? conversations.find((c) => c.kind !== 'notes') ?? null;
  useEffect(() => {
    // waits for the conversation list to load, so an existing account never gets a stray empty conversation
    if (!current) void ensureConversation();
  }, [current, ensureConversation]);
  // remember the chat that is open, so 메모장 knows which one was talked in last
  const chatId = current && current.kind !== 'notes' ? current.id : null;
  useEffect(() => {
    if (chatId && appStateStore.getSnapshot().lastChatId !== chatId) appStateStore.update((s) => ({ ...s, lastChatId: chatId }));
  }, [chatId]);
  return current?.id ?? null;
}

/**
 * The chat to show when leaving 메모장: the one that was open last, else the newest in the list (the same pick the
 * chat tab makes by default). null when the account has no chat conversation yet.
 */
export function latestChatId(conversations: readonly { id: string; kind: string }[], lastChatId: string | null): string | null {
  const chats = conversations.filter((c) => c.kind !== 'notes');
  return (chats.find((c) => c.id === lastChatId) ?? chats[0])?.id ?? null;
}
