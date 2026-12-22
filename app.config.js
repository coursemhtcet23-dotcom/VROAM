// Dynamic additions to app.json (VROAM-16). Expo passes app.json in as `config`.
//
// Firebase's google-services.json is needed for Android push (FCM). It is not committed:
// - EAS builds: upload it as the file environment variable GOOGLE_SERVICES_JSON
//   (eas env:create --name GOOGLE_SERVICES_JSON --type file --visibility secret ...),
//   and EAS sets the variable to the file's path during the build.
// - Local development builds: put the file in the project root (it is git-ignored).
// Without it the app still builds and runs; push notifications just aren't available.
const fs = require('node:fs');
const path = require('node:path');

const LOCAL_FILE = './google-services.json';

function googleServicesFile() {
  if (process.env.GOOGLE_SERVICES_JSON) return process.env.GOOGLE_SERVICES_JSON;
  return fs.existsSync(path.join(__dirname, LOCAL_FILE)) ? LOCAL_FILE : undefined;
}

module.exports = ({ config }) => {
  const file = googleServicesFile();
  return file ? { ...config, android: { ...config.android, googleServicesFile: file } } : config;
};
