import { Easing, FadeInDown, LinearTransition } from 'react-native-reanimated';

/**
 * Layout motion without overshoot. Reanimated 4's default spring is heavy (mass 4, stiffness 900, critical damping
 * 120), so a bare `.springify().damping(22)` rings for a long time: a checked to-do bounced into its new place.
 */

/** A row sliding to its new place when the list reorders or one leaves. */
export const rowReflow = () => LinearTransition.duration(240).easing(Easing.bezier(0.65, 0, 0.35, 1));

/** Something small arriving from below (a toast). */
export const riseIn = () => FadeInDown.duration(220).easing(Easing.bezier(0.23, 1, 0.32, 1));
