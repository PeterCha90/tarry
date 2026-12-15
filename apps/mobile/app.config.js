// Extends app.json with what cannot be written statically.
//
// Android push goes through Firebase, and the build needs the project's `google-services.json` for the phone to
// get an FCM token. The file is per Firebase project and is not in the repository: drop it next to this file and
// the next `expo prebuild` picks it up. Without it the app still builds, it just registers no Android push token.
const fs = require('fs');
const path = require('path');

module.exports = ({ config }) => {
  const googleServices = path.join(__dirname, 'google-services.json');
  if (!fs.existsSync(googleServices)) return config;
  return { ...config, android: { ...config.android, googleServicesFile: './google-services.json' } };
};
