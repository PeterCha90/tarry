// jest-expo's default transformIgnorePatterns do not know pnpm's `.pnpm/<pkg>/node_modules/<pkg>` layout
// nor the ESM-only @noble/* packages that @tarry/shared uses.
const transformAllowlist = [
  '\\.pnpm',
  '(jest-)?react-native',
  '@react-native(-community)?',
  'expo(nent)?',
  '@expo(nent)?/.*',
  '@expo-google-fonts/.*',
  'react-navigation',
  '@react-navigation/.*',
  'react-native-svg',
  '@noble/.*',
  '@tarry/.*',
  // font files required from src/theme/fonts.ts go through jest-expo's asset transformer
  'pretendard',
  'test-renderer',
  // expo-router's own dependency, ESM only (src/tabs.test.tsx runs the real router)
  'standard-navigation',
  // the 3D puppy's framing is tested on the real three.js
  'three',
];

module.exports = {
  preset: 'jest-expo',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
  testPathIgnorePatterns: ['/node_modules/', '/dist/', '/ios/', '/android/'],
  // The native build folders are generated. A Swift package checked out there (a native module's) can ship
  // `__mocks__/react-native.js`, which jest would otherwise use in place of the real module in every test.
  modulePathIgnorePatterns: ['<rootDir>/ios/', '<rootDir>/android/'],
  moduleNameMapper: { '^@/(.*)$': '<rootDir>/src/$1' },
  transformIgnorePatterns: [`/node_modules/(?!(${transformAllowlist.join('|')}))`],
};
