/**
 * Onboarding is "in progress" from the moment this PC registers as Core until the wizard
 * finishes. A reload in between must resume the wizard instead of dropping into the app.
 * (Per-PC UI state, not account data, so localStorage is the right place.)
 */
const KEY = 'tarry.onboarding.inProgress';

export function isOnboardingInProgress(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function setOnboardingInProgress(v: boolean): void {
  try {
    if (v) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
