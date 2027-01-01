// pnpm monorepo: Expo's default config (SDK 52+) already watches the workspace root and
// resolves workspace packages. We only pin `package.json#exports` resolution on so that
// `@tarry/shared/tokens` resolves (see docs/notes/foundation-packages.md).
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
config.resolver.unstable_enablePackageExports = true;
// the puppy's atlas and skeleton are read as files, not as source
config.resolver.assetExts.push('atlas', 'skel');
// the 3D puppy's model
config.resolver.assetExts.push('glb');

module.exports = config;
