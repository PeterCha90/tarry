/** Where a finished sideways swipe on the chat screen leads. */
export type SwipeTarget = 'conversations' | 'latest-chat' | null;

const DISTANCE = 70;
const VELOCITY = 600;

/**
 * Left opens the conversation drawer, everywhere. Right only means something in 메모장: back to the chat that was
 * talked in last. A short flick counts as much as a long drag.
 */
export function swipeTarget(e: { translationX: number; velocityX: number }, isNotes: boolean): SwipeTarget {
  if (e.translationX < -DISTANCE || e.velocityX < -VELOCITY) return 'conversations';
  if (isNotes && (e.translationX > DISTANCE || e.velocityX > VELOCITY)) return 'latest-chat';
  return null;
}
