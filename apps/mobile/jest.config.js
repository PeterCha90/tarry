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
];

module.exports = {
  preset: 'jest-expo',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
  testPathIgnorePatterns: ['/node_modules/', '/dist/', '/ios/', '/android/'],
  moduleNameMapper: { '^@/(.*)$': '<rootDir>/src/$1' },
  transformIgnorePatterns: [`/node_modules/(?!(${transformAllowlist.join('|')}))`],
};
