/**
 * AG-UI re-exports (@ag-ui/core, pinned 1.0.5).
 * Everything is available under the `AGUI` namespace; the event-related names
 * are also re-exported flat. AG-UI `Message`/`State`/`Tool` etc. are NOT flat
 * to avoid clashing with Tarry's DB entities (use `AGUI.Message`).
 */
export * as AGUI from '@ag-ui/core';
export {
  EventType,
  PROTOCOL_VERSION,
  type Event as AGUIEvent,
  type BaseEvent as AGUIBaseEvent,
  type RunStartedEvent,
  type RunFinishedEvent,
  type RunErrorEvent,
  type StepStartedEvent,
  type StepFinishedEvent,
  type TextMessageStartEvent,
  type TextMessageContentEvent,
  type TextMessageEndEvent,
  type TextMessageChunkEvent,
  type ToolCallStartEvent,
  type ToolCallArgsEvent,
  type ToolCallEndEvent,
  type ToolCallResultEvent,
  type ToolCallChunkEvent,
  type StateSnapshotEvent,
  type StateDeltaEvent,
  type MessagesSnapshotEvent,
  type ActivitySnapshotEvent,
  type ActivityDeltaEvent,
  type RawEvent,
  type CustomEvent,
} from '@ag-ui/core';
export { EventSchemas } from '@ag-ui/core/schemas';

/** ACTIVITY_SNAPSHOT `activityType` used for A2UI surfaces. */
export const A2UI_ACTIVITY_TYPE = 'a2ui-surface';
