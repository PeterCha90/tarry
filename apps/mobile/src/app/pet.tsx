export default function Pet() {
  // on first use: a phone that never opens the puppy never loads three.js
  const { PetHomeScreen } = require('@/features/pet/PetHomeScreen') as typeof import('@/features/pet/PetHomeScreen');
  return <PetHomeScreen />;
}
