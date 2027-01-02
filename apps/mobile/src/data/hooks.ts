/**
 * Hook surface of the data layer. Names match the `@tarry/client` brief so phase 2 can swap
 * the adapter without touching screens.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { petView, type PetView, type ReleaseFlags } from '@tarry/shared';
import { usePorts } from './provider';
import type { Store, TarryPorts } from './ports';

export { TarryDataProvider, useMockControls } from './provider';

export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

export function useAuth() {
  const { auth } = usePorts();
  const state = useStore(auth.state);
  return { ...state, signInWithPassword: auth.signInWithPassword, signUp: auth.signUp, requestEmailOtp: auth.requestEmailOtp, verifyEmailOtp: auth.verifyEmailOtp, signInWithProvider: auth.signInWithProvider, handleAuthCallbackUrl: auth.handleAuthCallbackUrl, signOut: auth.signOut };
}

export function useTodos() {
  const { todos } = usePorts();
  const state = useStore(todos.state);
  return {
    ...state,
    createTodo: todos.createTodo,
    updateTodo: todos.updateTodo,
    setDone: todos.setDone,
    deleteTodo: todos.deleteTodo,
    restoreTodo: todos.restoreTodo,
    createCategory: todos.createCategory,
    renameCategory: todos.renameCategory,
    reorderCategories: todos.reorderCategories,
    deleteCategory: todos.deleteCategory,
    reorderTodos: todos.reorder,
  };
}

export function useChat(conversationId: string) {
  const { chat, core } = usePorts();
  const store = useMemo(() => chat.messages(conversationId), [chat, conversationId]);
  const messages = useStore(store);
  const status = useStore(core.state);
  const streaming = messages.some((m) => m.status === 'streaming');
  return {
    messages,
    streaming,
    online: status.online,
    queueLength: status.queueLength,
    send: (text: string, extra?: { engine?: import('@tarry/shared').Engine; attachments?: import('./ports').OutgoingAttachment[]; replyToId?: string; openNoteId?: string }) =>
      chat.send({ conversationId, text, ...extra }),
    cancelSend: (pendingMessageId: string) => chat.cancelSend(pendingMessageId),
    deleteConversation: () => chat.deleteConversation(conversationId),
    editMessage: (id: string, text: string) => chat.editMessage(id, text),
    deleteMessage: (id: string) => chat.deleteMessage(id),
    deleteMessagesBefore: (before: string) => chat.deleteMessagesBefore(conversationId, before),
    deleteAttachment: (messageId: string, attachmentId: string) => chat.deleteAttachment(messageId, attachmentId),
    hideAttachment: (messageId: string, attachment: import('./ports').ChatAttachment) => chat.hideAttachment(messageId, attachment),
  };
}

export function useConversations() {
  const { chat } = usePorts();
  const conversations = useStore(chat.conversations);
  return { conversations, createConversation: chat.createConversation, ensureConversation: chat.ensureConversation };
}

/** Keyword search over messages, and bringing an old hit into the loaded list. */
export function useMessageSearch() {
  const { chat } = usePorts();
  return { search: chat.search, revealMessage: chat.revealMessage };
}

export function useCoreStatus() {
  const { core } = usePorts();
  const status = useStore(core.state);
  return { ...status, selectEngine: core.selectEngine };
}

export function useDevices() {
  const { devices } = usePorts();
  const state = useStore(devices.state);
  return {
    ...state,
    ensureRegistered: devices.ensureRegistered,
    signOutDevice: devices.signOutDevice,
    updatePushToken: devices.updatePushToken,
  };
}

export function useBookmarks() {
  const { bookmarks } = usePorts();
  const state = useStore(bookmarks.state);
  return { ...state, add: bookmarks.add, setRead: bookmarks.setRead, setCategory: bookmarks.setCategory, remove: bookmarks.remove, createCategory: bookmarks.createCategory, renameCategory: bookmarks.renameCategory };
}

export function useStorage() {
  const { storage } = usePorts();
  const state = useStore(storage.state);
  return { ...state, createFolder: storage.createFolder, renameFolder: storage.renameFolder, deleteFolder: storage.deleteFolder, upload: storage.upload, addExisting: storage.addExisting, moveFile: storage.moveFile, renameFile: storage.renameFile, deleteFile: storage.deleteFile, requestRestore: storage.requestRestore };
}

export function useNotepad() {
  const { notepad } = usePorts();
  const state = useStore(notepad.state);
  return { ...state, get: notepad.get, create: notepad.create, update: notepad.update, remove: notepad.remove };
}

export function useCalendar() {
  const { calendar } = usePorts();
  const state = useStore(calendar.state);
  return { ...state, connected: state.google !== null, connectGoogle: calendar.connectGoogle, createEvent: calendar.createEvent, updateEvent: calendar.updateEvent, deleteEvent: calendar.deleteEvent, setCalendarSelected: calendar.setCalendarSelected, setCalendarHidden: calendar.setCalendarHidden, syncNow: calendar.syncNow };
}

export function useMemory() {
  const { memory } = usePorts();
  const state = useStore(memory.state);
  return { ...state, load: memory.load, remove: memory.remove };
}

export function useWiki() {
  const { wiki } = usePorts();
  const state = useStore(wiki.state);
  return { ...state, load: wiki.load, page: wiki.page, search: wiki.search, forget: wiki.forget };
}

export function useProfile() {
  const { profile } = usePorts();
  const state = useStore(profile.state);
  return { ...state, updateAgent: profile.updateAgent, updateDisplayName: profile.updateDisplayName, deleteAccount: profile.deleteAccount };
}

export function useReminders() {
  const { reminders } = usePorts();
  const state = useStore(reminders.state);
  return { ...state, setDefaults: reminders.setDefaults, setForTarget: reminders.setForTarget };
}

export function useSubscription() {
  const { subscription } = usePorts();
  return useStore(subscription.state);
}

export function useSupport() {
  const { support } = usePorts();
  const state = useStore(support.state);
  return { ...state, load: support.load, buy: support.buy, release: support.release };
}

/** What has been released of the puppy's stages. */
export function useFlags(): ReleaseFlags {
  return usePorts().flags;
}

/** The puppy as it stands now: looked at again each minute and when the app comes to the front. */
export function usePet(): { view: PetView | null; online: boolean; care: TarryPorts['pet']['care'] } {
  const { pet } = usePorts();
  const { record, online } = useStore(pet.state);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const again = () => setTick((n) => n + 1);
    const timer = setInterval(again, 60_000);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') again();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `tick` is the clock
  const view = useMemo(() => (record ? petView(record, new Date()) : null), [record, tick]);
  return { view, online, care: pet.care };
}
