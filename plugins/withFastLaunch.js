/**
 * Config plugin for the iOS cold launch, listed after expo-router in app.json.
 *
 * - AppDelegate.swift: creates the React Native factory in `init()`, and in release builds starts
 *   the React host (Hermes, TurboModules, Fabric, the bundle) on a background queue while UIKit is
 *   still launching, instead of on the main thread once the scene connects.
 * - SceneDelegate.swift: hands a cold-start URL and the window's safe-area insets to the native
 *   store (the pre-warmed host never sees the URL in its launch options), and waits for the host
 *   before React Native starts on it.
 * - Podfile: leaves out react-native-screens' Gamma components, the legacy component interop layer,
 *   ExpoModulesWorklets and ExpoFetchModule. `VADE_STATIC_LINK=1 pod install` builds React Native
 *   and Expo's modules from source and links them statically.
 *
 * Each edit is a block between `@generated begin <tag>` and `@generated end <tag>` comments, so
 * running prebuild again without `--clean` replaces the blocks instead of adding them twice. An edit
 * whose anchor isn't in the file (Expo changed its template) fails the prebuild, rather than leave
 * AppDelegate.swift and SceneDelegate.swift out of step with each other.
 */
const fs = require('fs');
const path = require('path');
const { IOSConfig, withAppDelegate, withDangerousMod, withPodfile } = require('expo/config-plugins');

const SOURCE = 'plugins/withFastLaunch.js';

/** A tagged block: `body` between begin and end marker lines, commented with `comment`. */
function taggedBlock(tag, comment, body) {
  return `${comment} @generated begin ${tag} - ${SOURCE}\n${body}\n${comment} @generated end ${tag}\n`;
}

/**
 * Puts `block` (from {@link taggedBlock}) in place of the block already tagged `tag`, or else where
 * `locate(src)` says: `{ start, end }` is the range of template text it replaces (empty to insert),
 * and `before`/`after` are added around it the first time only.
 */
function upsertBlock(src, tag, block, file, locate) {
  const existing = new RegExp(
    `^[ \\t]*(?://|#) @generated begin ${tag} - .*\\n[\\s\\S]*?^[ \\t]*(?://|#) @generated end ${tag}\\n`,
    'm',
  );
  if (existing.test(src)) return src.replace(existing, () => block);
  const place = locate(src);
  if (place === null) {
    throw new Error(
      `${SOURCE}: couldn't find where "${tag}" goes in ${file}; the Expo template may have changed. ` +
        `Update the plugin to match it.`,
    );
  }
  const { start, end = start, before = '', after = '' } = place;
  return src.slice(0, start) + before + block + after + src.slice(end);
}

/** The place right after the first line matching `pattern` (multiline), or null. */
function afterLine(src, pattern, extra = {}) {
  const match = pattern.exec(src);
  return match === null ? null : { start: match.index + match[0].length, ...extra };
}

// MARK: - AppDelegate.swift

const APP_DELEGATE_MEMBERS = `  /// Left once the React host exists. \`SceneDelegate\` waits on it before it starts React Native,
  /// so React Native starts on the pre-warmed host rather than creating a second one.
  let hostPrewarmGroup = DispatchGroup()

  /// Creates the React Native factory as soon as the app delegate exists, so that in release
  /// builds the React host can start while UIKit is still launching.
  override init() {
    super.init()
    let delegate = ReactNativeDelegate()
    let factory = ExpoReactNativeFactory(delegate: delegate)
    delegate.dependencyProvider = RCTAppDependencyProvider()
    reactNativeDelegate = delegate
    reactNativeFactory = factory
#if !DEBUG
    prewarmReactHost(factory, delegate: delegate)
#endif
  }

#if !DEBUG
  /// Starts the React host (Hermes, TurboModules, Fabric, the embedded bundle) on a background
  /// queue. Release builds only: a debug build sets up the dev menu with a synchronous hop to the
  /// main queue, which would deadlock with \`SceneDelegate\` waiting on \`hostPrewarmGroup\`.
  private func prewarmReactHost(_ factory: ExpoReactNativeFactory, delegate: ReactNativeDelegate) {
    let rootViewFactory = factory.rootViewFactory
    // The host reads the bundle URL as it starts, which is now off the main thread. Expo's block
    // for it was made in main-actor code, so it's swapped for one made outside any actor. In a
    // release build the URL is the embedded bundle's and never changes.
    if let configuration = rootViewFactory.value(forKey: "_configuration") as? RCTRootViewFactoryConfiguration {
      configuration.bundleURLBlock = Self.bundleURLBlock(returning: delegate.bundleURL())
    }
    let bundleConfiguration = factory.bundleConfiguration
    guard let devMenuConfiguration = factory.devMenuConfiguration ?? RCTDevMenuConfiguration.default() else {
      return
    }
    let group = hostPrewarmGroup
    group.enter()
    DispatchQueue.global(qos: .userInteractive).async {
      rootViewFactory.initializeReactHost(
        launchOptions: nil,
        bundleConfiguration: bundleConfiguration,
        devMenuConfiguration: devMenuConfiguration
      )
      group.leave()
    }
  }

  private nonisolated static func bundleURLBlock(returning url: URL?) -> RCTBundleURLBlock {
    return { url }
  }
#endif`;

const APP_DELEGATE_DID_FINISH = `    // \`init()\` has created the factory; this covers an app delegate made without it.
    if reactNativeFactory == nil {
      let delegate = ReactNativeDelegate()
      let factory = ExpoReactNativeFactory(delegate: delegate)
      delegate.dependencyProvider = RCTAppDependencyProvider()
      reactNativeDelegate = delegate
      reactNativeFactory = factory
    }`;

function withFastLaunchAppDelegate(config) {
  return withAppDelegate(config, (config) => {
    const { modResults } = config;
    if (modResults.language !== 'swift') {
      throw new Error(`${SOURCE}: expected a Swift AppDelegate, found ${modResults.language}.`);
    }
    const file = 'AppDelegate.swift';
    let src = modResults.contents;
    // First the factory lines in `didFinishLaunching`, so the search can't land on the copy in
    // `init()` below.
    src = upsertBlock(
      src,
      'vade-fast-launch-did-finish',
      taggedBlock('vade-fast-launch-did-finish', '    //', APP_DELEGATE_DID_FINISH),
      file,
      (src) => {
        const didFinish = src.indexOf('didFinishLaunchingWithOptions launchOptions');
        if (didFinish === -1) return null;
        const lines =
          /^[ \t]*let delegate = ReactNativeDelegate\(\)\n[ \t]*let factory = ExpoReactNativeFactory\(delegate: delegate\)\n[ \t]*delegate\.dependencyProvider = RCTAppDependencyProvider\(\)\n(?:[ \t]*\n)?[ \t]*reactNativeDelegate = delegate\n[ \t]*reactNativeFactory = factory\n/m;
        const match = lines.exec(src.slice(didFinish));
        if (match === null) return null;
        const start = didFinish + match.index;
        return { start, end: start + match[0].length };
      },
    );
    src = upsertBlock(
      src,
      'vade-fast-launch-prewarm',
      taggedBlock('vade-fast-launch-prewarm', '  //', APP_DELEGATE_MEMBERS),
      file,
      (src) => afterLine(src, /^[ \t]*var reactNativeFactory: RCTReactNativeFactory\?\n/m, { before: '\n' }),
    );
    modResults.contents = src;
    return config;
  });
}

// MARK: - SceneDelegate.swift

const SCENE_DELEGATE_IMPORT = `#if canImport(VadeNative)
internal import VadeNative
#endif`;

const SCENE_DELEGATE_MEMBERS = `  override func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
#if canImport(VadeNative)
    // The React host may have started before this URL arrived, so its launch options don't carry
    // it, and JavaScript reads it from the native store instead.
    if let url = connectionOptions.urlContexts.first?.url {
      VadeBootSubscriber.recordPendingInitialURL(url)
    }
#endif
    // The host \`AppDelegate\` started off the main thread is normally ready long before this, so
    // the wait is a formality that makes the host visible here before \`super\` starts on it.
    (UIApplication.shared.delegate as? AppDelegate)?.hostPrewarmGroup.wait()
    super.scene(scene, willConnectTo: session, options: connectionOptions)
#if canImport(VadeNative)
    // The window is on screen now. JavaScript lays out its first frame with these insets instead
    // of waiting for them to come back from native.
    if let insets = window?.safeAreaInsets, insets != .zero {
      VadeBootSubscriber.recordInitialSafeAreaInsets(
        top: Double(insets.top),
        right: Double(insets.right),
        bottom: Double(insets.bottom),
        left: Double(insets.left)
      )
    }
#endif
  }`;

function patchSceneDelegate(src) {
  const file = 'SceneDelegate.swift';
  src = upsertBlock(
    src,
    'vade-fast-launch-import',
    taggedBlock('vade-fast-launch-import', '//', SCENE_DELEGATE_IMPORT),
    file,
    (src) => afterLine(src, /^internal import Expo\n/m),
  );
  return upsertBlock(
    src,
    'vade-fast-launch-scene',
    taggedBlock('vade-fast-launch-scene', '  //', SCENE_DELEGATE_MEMBERS),
    file,
    (src) =>
      afterLine(src, /^class SceneDelegate: ExpoAppSceneDelegate \{\n(?:[ \t]*\/\/ Extension point for config plugins\.\n)?/m, {
        before: '\n',
      }),
  );
}

function withFastLaunchSceneDelegate(config) {
  return withDangerousMod(config, [
    'ios',
    async (config) => {
      const appDelegate = IOSConfig.Paths.getAppDelegateFilePath(config.modRequest.projectRoot);
      const sceneDelegate = path.join(path.dirname(appDelegate), 'SceneDelegate.swift');
      if (!fs.existsSync(sceneDelegate)) {
        throw new Error(`${SOURCE}: ${sceneDelegate} doesn't exist; the Expo template may have changed.`);
      }
      const contents = await fs.promises.readFile(sceneDelegate, 'utf8');
      const patched = patchSceneDelegate(contents);
      if (patched !== contents) await fs.promises.writeFile(sceneDelegate, patched);
      return config;
    },
  ]);
}

// MARK: - Podfile

const PODFILE_ENV = `# react-native-screens' Gamma components (Fabric-only views and their \`+load\` methods) aren't
# used, so they aren't built. expo-router turns them on with \`||= '1'\` only when the Podfile
# doesn't mention them, and this line, coming after its default, wins either way.
ENV['RNS_GAMMA_ENABLED'] = '0'
# Every native view in the app is a Fabric component, so the legacy component interop layer goes.
# With the prebuilt React.xcframework this prunes only the headers the app compiles against.
ENV['RCT_REMOVE_LEGACY_COMPONENT_INTEROP'] = '1'
# \`VADE_STATIC_LINK=1 pod install\` builds React Native, its dependencies and Expo's modules from
# source and links them statically, instead of embedding them as prebuilt dynamic frameworks: fewer
# images for dyld to load at launch, for a much slower clean build.
if ENV['VADE_STATIC_LINK'] == '1'
  ENV['RCT_USE_PREBUILT_RNCORE'] = '0'
  ENV['RCT_USE_RN_DEP'] = '0'
  ENV['EXPO_USE_PRECOMPILED_MODULES'] = '0'
end
# ExpoModulesWorklets (shipped in expo-modules-core) bridges to react-native-worklets, which the app
# doesn't use, and no other pod depends on it. Leaving it out spares a dynamic framework and its
# \`+load\` at launch. \`use_expo_modules!\` adds pods through this method, so it skips it here.
vade_pod = method(:pod)
define_singleton_method(:pod) do |name = nil, *requirements|
  next if ['ExpoModulesWorklets', 'ExpoModulesWorkletsAdapter'].include?(name)
  vade_pod.call(name, *requirements)
end`;

const PODFILE_POST_INTEGRATE = `# The app downloads through its own native module, never \`expo/fetch\`, so ExpoFetchModule (the
# only module the \`expo\` package lists) is left out of ExpoModulesProvider.swift and isn't set up at
# launch. Expo writes that file at \`pod install\` and again on every build, from
# expo-configure-project.sh, so the package comes off that script's list and the module out of the
# file written now.
post_integrate do |installer|
  installer.aggregate_targets.each do |target|
    script = File.join(target.support_files_dir, 'expo-configure-project.sh')
    if File.exist?(script)
      contents = File.read(script)
      patched = contents.gsub(/^(\\s*--packages\\b.*?) "expo"(?= |$)/, '\\1')
      File.write(script, patched) if patched != contents
    end
    provider = File.join(target.support_files_dir, 'ExpoModulesProvider.swift')
    if File.exist?(provider)
      contents = File.read(provider)
      patched = contents.lines.reject { |line| line =~ /^\\s*\\(module: ExpoFetchModule\\.self, name: [^)]*\\),?\\s*$/ }.join
      File.write(provider, patched) if patched != contents
    end
  end
end`;

function withFastLaunchPodfile(config) {
  return withPodfile(config, (config) => {
    const file = 'Podfile';
    let src = config.modResults.contents;
    src = upsertBlock(src, 'vade-fast-launch-env', taggedBlock('vade-fast-launch-env', '#', PODFILE_ENV), file, (src) => {
      const match = /^prepare_react_native_project!\n/m.exec(src);
      return match === null ? null : { start: match.index, after: '\n' };
    });
    const withoutOurs = src.replace(/^# @generated begin vade-fast-launch-post-integrate[\s\S]*?^# @generated end vade-fast-launch-post-integrate\n/m, '');
    if (/^\s*post_integrate\b/m.test(withoutOurs)) {
      throw new Error(`${SOURCE}: the Podfile already has a post_integrate hook, and CocoaPods allows one. Merge the two.`);
    }
    src = upsertBlock(
      src,
      'vade-fast-launch-post-integrate',
      taggedBlock('vade-fast-launch-post-integrate', '#', PODFILE_POST_INTEGRATE),
      file,
      (src) => ({ start: src.length, before: src.endsWith('\n') ? '\n' : '\n\n' }),
    );
    config.modResults.contents = src;
    return config;
  });
}

module.exports = function withFastLaunch(config) {
  config = withFastLaunchAppDelegate(config);
  config = withFastLaunchSceneDelegate(config);
  return withFastLaunchPodfile(config);
};
