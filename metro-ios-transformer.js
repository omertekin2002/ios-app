// Expo's Metro transform worker, with ES module exports compiled without live bindings in the iOS
// bundle: `export`s become plain property assignments instead of getters, so every read of an
// imported binding is a property load rather than a function call. Live bindings matter only for
// an `export let` or `export var` reassigned after its module has run, and neither the app nor
// react-native nor react-native-screens declares one. Other platforms (web) are passed through
// unchanged.
const { unstable_transformerPath } = require('expo/metro-config');

const upstream = require(unstable_transformerPath);

module.exports = {
  ...upstream,
  transform(config, projectRoot, filename, data, options) {
    // A value set explicitly (for example `transform.liveBindings=true` in a bundle URL) wins.
    if (options.platform === 'ios' && options.customTransformOptions?.liveBindings == null) {
      options = {
        ...options,
        customTransformOptions: { ...options.customTransformOptions, liveBindings: 'false' },
      };
    }
    return upstream.transform(config, projectRoot, filename, data, options);
  },
};
