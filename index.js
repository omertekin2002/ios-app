// The web entry: Expo Router's own, which serves `src/app` (`src/app/_layout.tsx` at the root).
//
// iOS starts from `index.native.js` instead (`"main": "index"` in `package.json` lets Metro and the
// Xcode build pick the file per platform), which loads no Expo Router.
import 'expo-router/entry';
