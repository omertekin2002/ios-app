// Expo's Metro config, with inline requires: a module is evaluated the first time it is used rather
// than when the bundle starts, so launch runs only the code the first screen needs. The iOS bundle
// also leaves out code the iOS app never runs (`iosStubbed` below), and compiles `export`s without
// live bindings (metro-ios-transformer.js). The web bundle is built as Expo builds it.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const IOS_EMPTY_MODULE = require.resolve('./metro-ios-empty.js');
const STREAMS_POLYFILL = require.resolve('expo/virtual/streams.js');
const REACT_NATIVE = path.dirname(require.resolve('react-native/package.json'));
const VIRTUALIZED_LISTS = path.dirname(
  require.resolve('@react-native/virtualized-lists/package.json', { paths: [REACT_NATIVE] }),
);

/** The list components. The iOS screens draw their lists natively or in a `ScrollView`. */
const LIST_FILES = new Set(
  ['FlatList', 'SectionList', 'VirtualizedList', 'VirtualizedSectionList'].map((name) =>
    path.join(REACT_NATIVE, 'Libraries', 'Lists', `${name}.js`),
  ),
);
/**
 * Installs a generator polyfill when the engine has no native generators. Hermes has them, so on
 * iOS the module does nothing but load the two helper modules it checks with.
 */
const REGENERATOR_SETUP = path.join(REACT_NATIVE, 'Libraries', 'Core', 'setUpRegeneratorRuntime.js');
/**
 * Installs `fetch`, `XMLHttpRequest`, `WebSocket`, `Blob`, `URL`, `AbortController` and the rest of
 * the networking globals. The iOS app downloads through its native module (modules/vade-native), so
 * a release bundle leaves the networking stack out. Dev bundles keep it for Metro, LogBox and the
 * dev tools.
 */
const XHR_SETUP = path.join(REACT_NATIVE, 'Libraries', 'Core', 'setUpXHR.js');

/** Whether the iOS bundle swaps this file for an empty module. */
function iosStubbed(filePath, dev) {
  if (LIST_FILES.has(filePath) || filePath.startsWith(VIRTUALIZED_LISTS + path.sep)) return true;
  if (filePath === REGENERATOR_SETUP) return true;
  return !dev && filePath === XHR_SETUP;
}

const config = getDefaultConfig(__dirname, {
  unstable_beforeAssetSerializationPlugins: [
    // Expo prepends a web streams polyfill (`ReadableStream` and friends, for `expo/fetch`) to every
    // bundle. Nothing in the iOS app uses streams, so the iOS bundle leaves it out.
    ({ graph, premodules }) =>
      graph.transformOptions?.platform === 'ios'
        ? premodules.filter((module) => module.path !== STREAMS_POLYFILL)
        : premodules,
  ],
});

config.transformerPath = require.resolve('./metro-ios-transformer.js');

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

const upstreamResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const resolve = upstreamResolveRequest ?? context.resolveRequest;
  const resolution = resolve(context, moduleName, platform);
  if (platform === 'ios' && resolution.type === 'sourceFile' && iosStubbed(resolution.filePath, context.dev)) {
    return { type: 'sourceFile', filePath: IOS_EMPTY_MODULE };
  }
  return resolution;
};

module.exports = config;
