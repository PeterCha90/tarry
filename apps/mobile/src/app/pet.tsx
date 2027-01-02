import { Redirect } from 'expo-router';

// Development only for now. Metro folds `__DEV__` before it collects dependencies, so a release bundle has neither the screen nor the puppy's files.
export default function Pet() {
  if (__DEV__) {
    const { PetHomeScreen } = require('@/features/pet/PetHomeScreen') as typeof import('@/features/pet/PetHomeScreen');
    return <PetHomeScreen />;
  }
  return <Redirect href="/" />;
}
