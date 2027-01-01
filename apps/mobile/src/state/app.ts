import { useEffect } from 'react';
import { createStore } from '@/data/store';
import { clearAllDrafts } from '@/features/chat/drafts';
import { START, type PetHome } from '@/features/pet/homeRules';
import { useConversations, useStore } from '@/data/hooks';

export interface AppState {
  /** Conversation shown in the chat tab (null = most recent). */
  activeConversationId: string | null;
  /** The chat conversation that was open last (never 보관소): the one the 메모장's small chat continues. */
  lastChatId: string | null;
  /** A message the chat screen should bring to the middle of its list (picked in the search); cleared once handled. */
  focusMessage: FocusMessage | null;
  /** The puppy walks above the tab bar (development builds only for now). */
  petWalks: boolean;
  /** The puppy's care today, shared by the walk above the tabs and its home. In memory only. */
  petHome: PetHome;
}

export interface FocusMessage {
  conversationId: string;
  messageId: string;
  /** ISO moment of the message: how far back an older hit has to be loaded. */
  createdAt: string;
}

function initial(): AppState {
  return { activeConversationId: null, lastChatId: null, focusMessage: null, petWalks: true, petHome: START };
}

export const appStateStore = createStore<AppState>(initial());

export function useAppState(): AppState {
  return useStore(appStateStore);
}

export function setActiveConversation(id: string | null): void {
  appStateStore.update((s) => ({ ...s, activeConversationId: id }));
}

export function setFocusMessage(target: FocusMessage | null): void {
  appStateStore.update((s) => ({ ...s, focusMessage: target }));
}

export function setPetWalks(petWalks: boolean): void {
  appStateStore.update((s) => ({ ...s, petWalks }));
}

export function updatePetHome(change: (home: PetHome) => PetHome): void {
  appStateStore.update((s) => ({ ...s, petHome: change(s.petHome) }));
}

export function resetAppState(): void {
  appStateStore.set(initial());
  clearAllDrafts();
}

/** Current chat conversation; creates one when the account has none. 보관소 (the notes conversation) is never it. */
export function useActiveConversationId(): string | null {
  const { activeConversationId } = useAppState();
  const { conversations, ensureConversation } = useConversations();
  const chats = conversations.filter((c) => c.kind !== 'notes');
  const current = chats.find((c) => c.id === activeConversationId) ?? chats[0] ?? null;
  useEffect(() => {
    // waits for the conversation list to load, so an existing account never gets a stray empty conversation
    if (!current) void ensureConversation();
  }, [current, ensureConversation]);
  // remember the chat that is open, for the 메모장's small chat
  const chatId = current?.id ?? null;
  useEffect(() => {
    if (chatId && appStateStore.getSnapshot().lastChatId !== chatId) appStateStore.update((s) => ({ ...s, lastChatId: chatId }));
  }, [chatId]);
  return chatId;
}

/**
 * The chat the 메모장's small chat continues: the one that was open last, else the newest in the list (the same pick
 * the chat tab makes by default). null when the account has no chat conversation yet.
 */
export function latestChatId(conversations: readonly { id: string; kind: string }[], lastChatId: string | null): string | null {
  const chats = conversations.filter((c) => c.kind !== 'notes');
  return (chats.find((c) => c.id === lastChatId) ?? chats[0])?.id ?? null;
}
