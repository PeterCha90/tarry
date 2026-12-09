import { useSyncExternalStore } from 'react';

/** The message a search result asked to bring into view; it travels from the click to the message list of the conversation it belongs to. */
export interface SearchTarget {
  conversationId: string;
  messageId: string;
  /** When the click happened: a target nobody picked up for a while is dropped, so it cannot jump later. */
  at: number;
}

const TARGET_TTL_MS = 15_000;
let current: SearchTarget | null = null;
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());

export function setSearchTarget(conversationId: string, messageId: string): void {
  current = { conversationId, messageId, at: Date.now() };
  emit();
}

/** Called once the list scrolled to it, so a later re-render does not jump again. */
export function clearSearchTarget(): void {
  if (!current) return;
  current = null;
  emit();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** The pending target of this conversation, or null. */
export function useSearchTarget(conversationId: string | null): SearchTarget | null {
  const t = useSyncExternalStore(subscribe, () => current);
  return t && t.conversationId === conversationId && Date.now() - t.at < TARGET_TTL_MS ? t : null;
}
