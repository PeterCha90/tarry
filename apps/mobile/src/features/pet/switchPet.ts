/** The switch, wherever it is turned from. */
import { setPetFailed } from '@/state/app';
import { setPetShown } from './petPrefs';

export function switchPet(on: boolean): void {
  // a dog that could not be drawn gets another try
  if (on) setPetFailed(false);
  void setPetShown(on);
}
