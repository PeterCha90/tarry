import { Redirect } from 'expo-router';

// Development only. Metro folds `__DEV__` before it collects dependencies, so a release bundle has neither
// the screen nor the puppy's files.
export default function PetSpike() {
  if (__DEV__) {
    const { PetSpikeScreen } = require('@/features/pet/PetSpikeScreen') as typeof import('@/features/pet/PetSpikeScreen');
    return <PetSpikeScreen />;
  }
  return <Redirect href="/" />;
}
