import { useEffect } from 'react';
import { createStore } from '@/data/store';
import { clearAllDrafts } from '@/features/chat/drafts';
import { localDay, onDay, START, type PetHome } from '@/features/pet/homeRules';
import { useAuth, useConversations, useStore } from '@/data/hooks';

export interface AppState {
  /** Conversation shown in the chat tab (null = most recent). */
  activeConversationId: string | null;
  /** The chat conversation that was open last (never 보관소): the one the 메모장's small chat continues. */
  lastChatId: string | null;
  /** A message the chat screen should bring to the middle of its list (picked in the search); cleared once handled. */
  focusMessage: FocusMessage | null;
  /** The dog could not be drawn: the tabs take its floor back. */
  petFailed: boolean;
  /** The puppy's care today, shared by the walk above the tabs and its home. In memory only. */
  petHome: PetHome;
  /** Whose puppy `petHome` is about; null before anyone has signed in. */
  petOwner: string | null;
  /** The dog's menu or play mode is over the tabs, which a screen reader then leaves alone. */
  petCovers: boolean;
}

export interface FocusMessage {
  conversationId: string;
  messageId: string;
  /** ISO moment of the message: how far back an older hit has to be loaded. */
  createdAt: string;
}

function initial(): AppState {
  return { activeConversationId: null, lastChatId: null, focusMessage: null, petFailed: false, petHome: START, petOwner: null, petCovers: false };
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

export function setPetFailed(petFailed: boolean): void {
  if (appStateStore.getSnapshot().petFailed !== petFailed) appStateStore.update((s) => ({ ...s, petFailed }));
}

export function updatePetHome(change: (home: PetHome) => PetHome): void {
  const today = localDay(new Date());
  appStateStore.update((s) => ({ ...s, petHome: change(onDay(s.petHome, today)) }));
}

/** Starts a new day for the puppy when the date has changed. */
export function refreshPetDay(): void {
  const { petHome } = appStateStore.getSnapshot();
  if (petHome.day !== localDay(new Date())) updatePetHome((home) => home);
}

/** Another user than before gets a puppy of their own; signing out or an expired session changes nothing here. */
export function ownPetHome(userId: string): void {
  if (appStateStore.getSnapshot().petOwner === userId) return;
  appStateStore.update((s) => ({ ...s, petOwner: userId, petHome: START }));
}

/** Mounted once, over everything: the one place that notices who is signed in. */
export function usePetOwner(): void {
  const userId = useAuth().session?.userId;
  useEffect(() => {
    if (userId) ownPetHome(userId);
  }, [userId]);
}

export function setPetCovers(petCovers: boolean): void {
  if (appStateStore.getSnapshot().petCovers !== petCovers) appStateStore.update((s) => ({ ...s, petCovers }));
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
