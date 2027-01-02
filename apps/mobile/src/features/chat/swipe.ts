/** Where a finished sideways swipe on the chat screen leads. */
export type SwipeTarget = 'conversations' | null;

const DISTANCE = 70;
const VELOCITY = 600;

/** Left opens the conversation drawer. A short flick counts as much as a long drag. */
export function swipeTarget(e: { translationX: number; velocityX: number }): SwipeTarget {
  return e.translationX < -DISTANCE || e.velocityX < -VELOCITY ? 'conversations' : null;
}
