import type {
  Action,
  ActionName,
  AgentActionPayload,
  ComponentName,
  ComponentOf,
} from '@tarry/a2ui';
import type {
  Bookmark,
  CalendarEvent,
  FileTransfer,
  Reminder,
  Todo,
} from '@tarry/shared';

/**
 * Data source for the Tarry-specific cards (GUI-8). The agent only sends ids; the
 * app fills the cards with the latest rows. Same interface as the PC renderer.
 *
 * Getters are synchronous reads of the app's local cache. Return
 *   - the entity when known,
 *   - `undefined` while it is still loading (a skeleton is shown),
 *   - `null` when it does not exist (or was deleted).
 * Call every `subscribe` listener whenever any cached row changes; the renderer then
 * re-reads. Returned objects do not need stable identity.
 */
export interface TarryDataProvider {
  getTodo(id: string): Todo | null | undefined;
  getEvent(id: string): CalendarEvent | null | undefined;
  getBookmark(id: string): Bookmark | null | undefined;
  subscribe(listener: () => void): () => void;

  // ---- optional capabilities (components degrade gracefully when absent) ----
  /** Todos for TodoList / DailyBriefing. The renderer applies filter / limit / ordering itself. */
  listTodos?(query: { categoryId?: string }): readonly Todo[] | undefined;
  /** Bookmarks for BookmarkList / DailyBriefing (renderer applies `unreadOnly` / `limit`). */
  listBookmarks?(query: { categoryId?: string }): readonly Bookmark[] | undefined;
  /** Events overlapping [fromIso, toIso) for AgendaView / DailyBriefing. */
  listEvents?(range: { from: string; to: string }): readonly CalendarEvent[] | undefined;
  /** Category display names (todo / bookmark categories). */
  getCategoryName?(kind: 'todo' | 'bookmark', id: string): string | undefined;
  getReminders?(targetType: 'todo' | 'event', targetId: string): readonly Reminder[] | undefined;
  getFileTransfer?(id: string): FileTransfer | null | undefined;
  getDeviceName?(deviceId: string): string | undefined;
  getEngineStatus?(): EngineStatusInfo | undefined;
  getLinkPreview?(url: string): LinkPreviewInfo | null | undefined;

  // ---- optional local mutations that have no catalog action yet ----
  /** TodoCard due-date edit. */
  updateTodoDue?(todoId: string, dueAt: string | null): void | Promise<void>;
  /** ReminderEditor. `offsetMin` = minutes before the due / start time. */
  addReminder?(targetType: 'todo' | 'event', targetId: string, offsetMin: number): void | Promise<void>;
  removeReminder?(reminderId: string): void | Promise<void>;
}

export interface EngineStatusInfo {
  coreOnline: boolean;
  engines: readonly { id: 'claude-code' | 'codex' | 'ollama'; available: boolean }[];
}

export interface LinkPreviewInfo {
  title?: string | null;
  description?: string | null;
  image?: string | null;
}

/** Everything the host needs to run an action. */
export interface ActionContext {
  surfaceId: string;
  /** Id of the component that raised the action. */
  componentId: string;
  name: ActionName;
  /** `local`: the app handles it (works offline). `agent`: becomes an agent job. */
  target: 'local' | 'agent';
  /** `action.event.context` with bindings resolved against the surface data model. */
  values: Record<string, unknown>;
  /** Present for agent actions: ready to be stored as the `agent_jobs.payload` (`{ action, surfaceId, context }`). */
  payload?: AgentActionPayload;
  /** Current surface data model (user inputs). */
  dataModel: unknown;
}

export type ActionHandler = (action: Action, context: ActionContext) => void | Promise<void>;

export interface PickedFile {
  uri: string;
  name: string;
  size?: number;
  mimeType?: string;
}
/** Host-supplied file picker (e.g. expo-document-picker). Return null when cancelled. */
export type FilePicker = (options: { accept?: string }) => Promise<PickedFile | null>;

export interface NodeProps<N extends ComponentName> {
  c: ComponentOf<N>;
  depth: number;
}
