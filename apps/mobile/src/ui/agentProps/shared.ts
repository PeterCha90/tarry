import type { SharedValue } from 'react-native-reanimated';

/**
 * Props drawn inside the floating avatar while the agent works (magnifier, book, laptop, notepad, thought bubble).
 * Every prop fills the avatar (absolute, size x size) and draws in a 100 x 100 viewBox, so 1 unit = size / 100.
 * The avatar is a circle (centre 50,50, radius 50) that clips its children: keep the important parts inside it.
 * The dog's eyes sit around y = 34..43; its chest/scarf fills y > 60, which is where held props go.
 */
export interface AgentPropProps {
  /** Avatar diameter in points */
  size: number;
  /** Theme primary colour (orange) */
  accent: string;
  /** Reduced motion: draw the prop still, start no loops */
  reduce: boolean;
  /**
   * The pupils' horizontal shift, in pupil radii (about -0.42..0.42). FloatingAgent animates it per activity
   * (see GAZE below); a prop may read it in a worklet to move in step with the eyes, never write it.
   */
  gx: SharedValue<number>;
}

export const INK = '#4A3B2E';
export const PAPER = '#FFF9EF';
export const PAPER_EDGE = '#E2D9C8';
export const WOOD = '#8A5A3B';

/** How far the pupils may travel sideways (pupil radii). */
export const GAZE_X = 0.42;

/** Shared beats so the eyes (FloatingAgent) and the props move together. */
export const SEARCH_SWEEP_MS = 1100; // one pass of the magnifier, left to right (or back)
export const READ_LINE_MS = 1300; // eyes cross one line of text
export const READ_RETURN_MS = 220; // eyes snap back to the start of the next line
export const WRITE_LINE_MS = 1300; // pencil crosses the notepad once
export const WRITE_RETURN_MS = 250; // pencil hops back to the start
