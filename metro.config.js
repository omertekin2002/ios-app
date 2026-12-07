// Expo's Metro config, with inline requires: a module is evaluated the first time it is used rather
// than when the bundle starts, so launch runs only the code the first screen needs.
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

const getDefaultTransformOptions = config.transformer.getTransformOptions;
config.transformer = {
  ...config.transformer,
  getTransformOptions: async (...args) => {
    const options = (await getDefaultTransformOptions?.(...args)) ?? {};
    return {
      ...options,
      transform: {
        ...options.transform,
        // Kept as Expo sets it (true): its import/export transform names the helpers that inline
        // requires knows how to inline.
        experimentalImportSupport: options.transform?.experimentalImportSupport ?? true,
        inlineRequires: true,
      },
    };
  },
};

module.exports = config;
