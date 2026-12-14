/**
 * The navigation API the screens use, on iOS: the part of Expo Router's that the app calls,
 * implemented on `react-native-screens` directly, so the iOS bundle loads no Expo Router, React
 * Navigation or Expo module. `index.native.js` mounts {@link NativeAppShell} with the app's routes.
 * The web and `tsc` use `index.ts`, Expo Router's own; the screens are checked against its types
 * and run unchanged on both.
 *
 * It draws what Expo Router draws for the app's layouts (`src/app/_layout.tsx` and
 * `src/app/(tabs)/_layout.tsx`), with the same components and values:
 * - a native stack whose first screen holds the two tabs: each tab in a `Screen` with the header
 *   React Navigation's bottom tabs draw in JavaScript, and below them its tab bar. A tab mounts the
 *   first time it shows (so launch never loads the fund list) and is then only detached (and its
 *   React tree frozen) while the other tab shows, so it keeps its search, filters and scroll position;
 * - a native screen per pushed detail, with the native navigation bar (Liquid Glass from iOS 26),
 *   its back button titled by the screen's `headerBackTitle`, and the screen's `headerRight`.
 *   Swiping back pops it natively, and the stack here follows (`onDismissed`).
 * `vade://` links open the matching screen, at launch and while the app runs, and so does a tapped
 * alert notification (its alert's contract or spot screen).
 *
 * Re-renders are kept to what changed: the selected tab lives in a small store only the tabs read,
 * so a tab tap never re-renders the stack; whether a screen is focused reaches `useFocusEffect`
 * through a subscription, never as a context value, so focus changes never re-render a screen.
 *
 * The safe area insets come from the native engine (`getInitialSafeAreaInsetsSync`), read when the
 * shell first renders (the window exists by then) and again when the window changes, so the iOS
 * build needs no `react-native-safe-area-context`.
 */

import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from 'react';
import {
  Dimensions,
  I18nManager,
  Linking,
  PixelRatio,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ColorValue,
  type NativeSyntheticEvent,
} from 'react-native';
// Each component from its own module rather than the package's index, which also evaluates its
// tabs, search bar, overlays and gamma components at launch. The index's one side effect (looking up
// the TurboModule) is kept.
import 'react-native-screens/src/fabric/NativeScreensModule';
import Screen from 'react-native-screens/src/components/Screen';
import ScreenContainer from 'react-native-screens/src/components/ScreenContainer';
import ScreenStack from 'react-native-screens/src/components/ScreenStack';
import { ScreenStackHeaderRightView } from 'react-native-screens/src/components/ScreenStackHeaderConfig';
import ScreenStackItem from 'react-native-screens/src/components/ScreenStackItem';
import type { ScreenStackHeaderConfigProps } from 'react-native-screens/src/types';

import { VadeNative, vadeNotifications } from '../../modules/vade-native/src/index';
import { isAlertPath } from '../lib/alert-path.ts';

// MARK: - Theme

type FontStyle = { readonly fontFamily: string; readonly fontWeight: '400' | '500' | '600' | '700' };

/** React Navigation's theme: the colours and fonts every screen reads through {@link useTheme}. */
export type Theme = {
  readonly dark: boolean;
  readonly colors: {
    readonly primary: string;
    readonly background: string;
    readonly card: string;
    readonly text: string;
    readonly border: string;
    readonly notification: string;
  };
  readonly fonts: {
    readonly regular: FontStyle;
    readonly medium: FontStyle;
    readonly bold: FontStyle;
    readonly heavy: FontStyle;
  };
};

/** React Navigation's iOS fonts: the system font at four weights. */
const FONTS: Theme['fonts'] = {
  regular: { fontFamily: 'System', fontWeight: '400' },
  medium: { fontFamily: 'System', fontWeight: '500' },
  bold: { fontFamily: 'System', fontWeight: '600' },
  heavy: { fontFamily: 'System', fontWeight: '700' },
};

/** React Navigation's light theme, the values Expo Router 58 ships. */
export const DefaultTheme: Theme = {
  dark: false,
  colors: {
    primary: 'rgb(0, 122, 255)',
    background: 'rgb(242, 242, 242)',
    card: 'rgb(255, 255, 255)',
    text: 'rgb(28, 28, 30)',
    border: 'rgb(216, 216, 216)',
    notification: 'rgb(255, 59, 48)',
  },
  fonts: FONTS,
};

/** React Navigation's dark theme, the values Expo Router 58 ships. */
export const DarkTheme: Theme = {
  dark: true,
  colors: {
    primary: 'rgb(10, 132, 255)',
    background: 'rgb(1, 1, 1)',
    card: 'rgb(18, 18, 18)',
    text: 'rgb(229, 229, 231)',
    border: 'rgb(39, 39, 41)',
    notification: 'rgb(255, 69, 58)',
  },
  fonts: FONTS,
};

const ThemeContext = createContext<Theme>(DefaultTheme);

export function ThemeProvider({ value, children }: { value: Theme; children?: ReactNode }) {
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): Theme {
  return useContext(ThemeContext);
}

// MARK: - Routes

/** The header options the app's layouts and screens set; the rest of React Navigation's are not read. */
export type ScreenOptions = {
  title?: string;
  headerBackTitle?: string;
  headerLargeTitle?: boolean;
  /** `false` limits swiping back to the screen's left edge (iOS 26 otherwise takes a swipe anywhere). */
  fullScreenGestureEnabled?: boolean;
  headerRight?: (props: { tintColor?: ColorValue; canGoBack: boolean }) => ReactNode;
};

/** A tab of the first screen, as `src/app/(tabs)/_layout.tsx` declares it for Expo Router. */
export type TabRoute = {
  /** Its path: `/` or `/funds`. */
  path: string;
  title: string;
  /** The tab bar button's test ID. */
  testID: string;
  icon: ComponentType<{ color: ColorValue; size: number }>;
  /** The tab's screen, read the first time the tab shows, so its module is evaluated only then. */
  screen: () => ComponentType;
};

/** A screen pushed over the tabs, as `src/app/_layout.tsx` declares it for Expo Router. */
export type StackRoute = {
  /** Its path, with each parameter in brackets: `/fund/[code]`. */
  pattern: string;
  /** The path of the tab shown under it when a link opens it over an empty stack. */
  tab: string;
  /** Its header before the screen sets its own with `<Stack.Screen options>`. */
  options: ScreenOptions;
  /** The screen, read the first time it opens, so its module is evaluated only then. */
  screen: () => ComponentType;
};

/** Where to go: a path (`/fund/AAL`) or a pattern with its parameters, as Expo Router takes them. */
export type Href = string | { pathname: string; params?: Readonly<Record<string, unknown>> };

export type Router = {
  push(href: Href): void;
  navigate(href: Href): void;
  replace(href: Href): void;
  back(): void;
  canGoBack(): boolean;
};

type Params = Readonly<Record<string, string>>;

type Target = { kind: 'tab'; tab: number } | { kind: 'stack'; route: number; params: Params };

/** A path's segments, without empty ones or Expo Router groups such as `(tabs)`. */
function segmentsOf(path: string): string[] {
  return path.split('/').filter((segment) => segment !== '' && !/^\(.*\)$/.test(segment));
}

/** `[code]` → `code`; `null` for a literal segment. */
function paramName(segment: string): string | null {
  return /^\[(.+)\]$/.exec(segment)?.[1] ?? null;
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** `href` as path segments and the parameters that aren't part of its path. */
function locationOf(href: Href): { segments: string[]; query: Record<string, string> } {
  const query: Record<string, string> = {};
  if (typeof href === 'string') {
    const [withoutHash = ''] = href.split('#');
    const at = withoutHash.indexOf('?');
    if (at >= 0) {
      for (const pair of withoutHash.slice(at + 1).split('&')) {
        if (pair === '') continue;
        const equals = pair.indexOf('=');
        const name = decode(equals < 0 ? pair : pair.slice(0, equals));
        query[name] = equals < 0 ? '' : decode(pair.slice(equals + 1).replace(/\+/g, ' '));
      }
    }
    return { segments: segmentsOf(at < 0 ? withoutHash : withoutHash.slice(0, at)).map(decode), query };
  }
  const params = href.params ?? {};
  const used = new Set<string>();
  const segments = segmentsOf(href.pathname).map((segment) => {
    const name = paramName(segment);
    if (name === null) return segment;
    used.add(name);
    return String(params[name] ?? '');
  });
  for (const [name, value] of Object.entries(params)) {
    if (!used.has(name) && value !== undefined) query[name] = String(value);
  }
  return { segments, query };
}

/** The tab or the stack route `href` opens, with its parameters; `null` when no route matches. */
function targetOf(href: Href, tabs: readonly TabRoute[], routes: readonly StackRoute[]): Target | null {
  const { segments, query } = locationOf(href);
  const tab = tabs.findIndex((candidate) => segmentsOf(candidate.path).join('/') === segments.join('/'));
  if (tab >= 0) return { kind: 'tab', tab };
  for (let route = 0; route < routes.length; route++) {
    const pattern = segmentsOf(routes[route]!.pattern);
    if (pattern.length !== segments.length) continue;
    const params: Record<string, string> = { ...query };
    const matches = pattern.every((part, index) => {
      const segment = segments[index]!;
      const name = paramName(part);
      if (name === null) return part === segment;
      params[name] = segment;
      return segment !== '';
    });
    if (matches) return { kind: 'stack', route, params };
  }
  return null;
}

/**
 * The app path a link opens: `vade://fund/AAL` and `vade:///fund/AAL` give `/fund/AAL`, and a
 * development build's `exp://host:8081/--/fund/AAL` the part after `--`.
 */
function pathOfURL(url: string): string {
  const dashes = url.indexOf('/--/');
  const rest = dashes >= 0 ? url.slice(dashes + 3) : url.replace(/^[a-z][a-z\d+.-]*:\/\//i, '');
  return `/${rest.replace(/^\/+/, '')}`;
}

// MARK: - Screen contexts

/** A pushed screen's parameters and the setter `<Stack.Screen options>` updates its header with. */
type Scene = { readonly params: Params; readonly setOptions: (options: ScreenOptions) => void };

const NO_PARAMS: Params = Object.freeze({});
const SceneContext = createContext<Scene | null>(null);

const NOOP = (): void => {};

/**
 * Whether a screen is the one on top (the selected tab with nothing pushed, or the top pushed
 * screen), read and followed without re-rendering the screen: each scene keeps one of these for its
 * lifetime and tells its subscribers when focus changes.
 */
type FocusEmitter = {
  isFocused(): boolean;
  /** Calls `listener` after each change of {@link isFocused}; returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
};

type FocusSource = FocusEmitter & { set(focused: boolean): void };

function createFocusSource(initial: boolean): FocusSource {
  let focused = initial;
  const listeners = new Set<() => void>();
  return {
    isFocused: () => focused,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set(next) {
      if (next === focused) return;
      focused = next;
      for (const listener of [...listeners]) listener();
    },
  };
}

/** Outside any scene (never in the app): always focused. */
const ALWAYS_FOCUSED: FocusEmitter = { isFocused: () => true, subscribe: () => NOOP };

/** The scene's {@link FocusEmitter}: the same object for the scene's lifetime, so it never re-renders a screen. */
const FocusContext = createContext<FocusEmitter>(ALWAYS_FOCUSED);

/** A scene's focus emitter, following `focused` after each commit (as an effect would see it). */
function useFocusSource(focused: boolean): FocusEmitter {
  const [source] = useState(() => createFocusSource(focused));
  useEffect(() => {
    source.set(focused);
  }, [source, focused]);
  return source;
}

const NO_ROUTER: Router = {
  push() {},
  navigate() {},
  replace() {},
  back() {},
  canGoBack: () => false,
};
const RouterContext = createContext<Router>(NO_ROUTER);

/** The router; the same object for the app's lifetime, so it can sit in hook dependencies. */
export function useRouter(): Router {
  return useContext(RouterContext);
}

/** The pushed screen's parameters: `{ code }` on `/fund/[code]`. */
export function useLocalSearchParams<
  T extends Record<string, string | string[] | undefined> = Record<string, string>,
>(): Partial<T> {
  return (useContext(SceneContext)?.params ?? NO_PARAMS) as Partial<T>;
}

/**
 * Runs `effect` while the screen is focused and its cleanup when it loses focus (another tab, a
 * screen pushed over it) or unmounts, as React Navigation's `useFocusEffect` does. `effect` should
 * be a `useCallback`: a new function runs the cleanup and the effect again.
 *
 * It subscribes to the scene's focus rather than reading it from context, so focus changes run the
 * effect without re-rendering the screen.
 */
export function useFocusEffect(effect: () => void | (() => void)): void {
  const focus = useContext(FocusContext);
  useEffect(() => {
    let active = false;
    let cleanup: (() => void) | undefined;
    const stop = () => {
      if (!active) return;
      active = false;
      const done = cleanup;
      cleanup = undefined;
      done?.();
    };
    const follow = () => {
      const focused = focus.isFocused();
      if (focused === active) return;
      if (!focused) {
        stop();
        return;
      }
      active = true;
      const result = effect();
      cleanup = typeof result === 'function' ? result : undefined;
    };
    follow();
    const unsubscribe = focus.subscribe(follow);
    return () => {
      unsubscribe();
      stop();
    };
  }, [focus, effect]);
}

/**
 * Whether the screen is focused (the selected tab with nothing pushed over it, or the top pushed
 * screen), as React Navigation's `useIsFocused` says it. Unlike {@link useFocusEffect}, it re-renders
 * the screen when focus changes.
 */
export function useIsFocused(): boolean {
  const focus = useContext(FocusContext);
  return useSyncExternalStore(focus.subscribe, focus.isFocused, focus.isFocused);
}

/** Whether every option `next` sets already has that value in `current`. */
function setsNothingNew(current: ScreenOptions, next: ScreenOptions): boolean {
  for (const key of Object.keys(next) as (keyof ScreenOptions)[]) {
    if (!Object.is(current[key], next[key])) return false;
  }
  return true;
}

/**
 * Sets the pushed screen's header options, merged over the current ones, as Expo Router's
 * `<Stack.Screen options>` does inside a screen; they stay set after it unmounts. Nothing outside a
 * pushed screen.
 */
function StackScreen({ options }: { name?: string; options?: ScreenOptions }): null {
  const setOptions = useContext(SceneContext)?.setOptions;
  useLayoutEffect(() => {
    if (setOptions !== undefined && options !== undefined && Object.keys(options).length > 0) setOptions(options);
  }, [setOptions, options]);
  return null;
}

/** Only `Stack.Screen`: the stack itself is {@link NativeAppShell}. */
export const Stack = { Screen: StackScreen };

// MARK: - Safe area

/** The window's safe area insets, in points. */
export type EdgeInsets = { readonly top: number; readonly right: number; readonly bottom: number; readonly left: number };

const NO_INSETS: EdgeInsets = Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 });

/** The key window's insets as the native engine reads them now; none without the engine. Never throws. */
function readInsets(): EdgeInsets {
  try {
    const insets = VadeNative?.getInitialSafeAreaInsetsSync?.();
    if (insets != null) return insets;
  } catch {
    // No insets rather than no app.
  }
  return NO_INSETS;
}

function sameInsets(a: EdgeInsets, b: EdgeInsets): boolean {
  return a.top === b.top && a.right === b.right && a.bottom === b.bottom && a.left === b.left;
}

const InsetsContext = createContext<EdgeInsets>(NO_INSETS);

/**
 * The window's safe area insets for every screen under it: read synchronously on the first render,
 * so the first frame is laid out with them, then again after mounting and whenever the window
 * changes (rotation, a different size). Mount it once, near the root.
 */
export function SafeAreaInsetsProvider({ children }: { children?: ReactNode }) {
  const [insets, setInsets] = useState(readInsets);
  useEffect(() => {
    const refresh = () => {
      const next = readInsets();
      setInsets((current) => (sameInsets(current, next) ? current : next));
    };
    // In case the first read came before the window was laid out.
    refresh();
    const subscription = Dimensions.addEventListener('change', refresh);
    return () => subscription.remove();
  }, []);
  return <InsetsContext.Provider value={insets}>{children}</InsetsContext.Provider>;
}

/** The safe area insets from {@link SafeAreaInsetsProvider} (none outside it). */
export function useSafeAreaInsets(): EdgeInsets {
  return useContext(InsetsContext);
}

// MARK: - Navigation state

type Entry = { readonly key: string; readonly route: number; readonly params: Params };

const EMPTY_STACK: readonly Entry[] = Object.freeze([]);

type TabState = {
  /** The selected tab. */
  readonly tab: number;
  /** Which tabs have shown: each mounts the first time and then stays mounted. */
  readonly visited: readonly boolean[];
};

function withTab(state: TabState, tab: number): TabState {
  if (state.tab === tab && state.visited[tab] === true) return state;
  const visited = state.visited[tab] === true ? state.visited : state.visited.map((seen, index) => seen || index === tab);
  return { tab, visited };
}

/**
 * The selected tab, outside React state: only the tabs subscribe to it, so selecting one re-renders
 * the tabs and their bar and never the stack around them.
 */
type TabStore = {
  get(): TabState;
  subscribe(listener: () => void): () => void;
  select(tab: number): void;
};

function createTabStore(initial: TabState): TabStore {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    select(tab) {
      const next = withTab(state, tab);
      if (next === state) return;
      state = next;
      for (const listener of [...listeners]) listener();
    },
  };
}

/** The launch link's URL, read once per run; `undefined` until read. */
let launchURL: string | null | undefined;

/**
 * The URL the app was opened with, from the native engine synchronously, so the first frame already
 * shows its screen; read once per run (the engine hands it out once), the same value after that.
 * `null` without one, or without the engine (`Linking.getInitialURL()` is asked after mounting then).
 */
function launchURLOf(): string | null {
  if (launchURL === undefined) launchURL = readLaunchURL();
  return launchURL;
}

function readLaunchURL(): string | null {
  try {
    const url = VadeNative?.consumeInitialURLSync?.() ?? null;
    return url === '' ? null : url;
  } catch {
    return null;
  }
}

// MARK: - Shell

/** iOS 26's Liquid Glass bars: the native stack's header uses the system's bar and title font. */
const LIQUID_GLASS = Platform.OS === 'ios' && parseInt(String(Platform.Version), 10) >= 26;

/** React Navigation's iPhone header below the status bar, and its tab bar above the home indicator. */
const HEADER_HEIGHT = 44;
const TAB_BAR_HEIGHT = 49;
const TAB_ICON_SIZE = 25;

/** The native stack's scroll edge effects, as React Navigation sets them on every screen. */
const SCROLL_EDGE_EFFECTS = { top: 'automatic', bottom: 'automatic', left: 'automatic', right: 'automatic' } as const;

/** The first screen draws its own headers (one per tab). */
const HIDDEN_HEADER: ScreenStackHeaderConfigProps = { hidden: true };

/**
 * The app's navigation: the tabs, the screens pushed over them and the `vade://` links that open
 * them. Mount it once, under the providers every screen reads (and {@link SafeAreaInsetsProvider}).
 */
export function NativeAppShell({ tabs, routes }: { tabs: readonly TabRoute[]; routes: readonly StackRoute[] }) {
  const { colors } = useTheme();
  const nextKey = useRef(0);
  // The launch link, opened on the first frame: its tab selected, its screen pushed.
  const [launch] = useState(() => {
    const url = launchURLOf();
    const target = url === null ? null : targetOf(pathOfURL(url), tabs, routes);
    let tab = 0;
    let stack: readonly Entry[] = EMPTY_STACK;
    if (target?.kind === 'tab') {
      tab = target.tab;
    } else if (target?.kind === 'stack') {
      const route = routes[target.route]!;
      const routeTab = tabs.findIndex((candidate) => candidate.path === route.tab);
      if (routeTab >= 0) tab = routeTab;
      stack = [{ key: `${route.pattern}#${nextKey.current++}`, route: target.route, params: target.params }];
    }
    return { read: url !== null, tab, stack };
  });
  const [tabStore] = useState(() =>
    createTabStore(withTab({ tab: 0, visited: tabs.map((_, index) => index === 0) }, launch.tab)),
  );
  const [stack, setStack] = useState<readonly Entry[]>(launch.stack);
  // The stack as of the last change, for `canGoBack()` and changes made before React re-renders.
  const latest = useRef(stack);

  const update = useCallback((change: (stack: readonly Entry[]) => readonly Entry[]) => {
    const next = change(latest.current);
    if (next === latest.current) return;
    latest.current = next;
    setStack(next);
  }, []);

  const go = useCallback(
    (href: Href, mode: 'push' | 'replace' | 'link') => {
      const target = targetOf(href, tabs, routes);
      // A link the app has no screen for (a development build's launcher URL) leaves the screen as is.
      if (target === null) {
        if (__DEV__ && mode !== 'link') console.warn(`[nav] No screen for ${JSON.stringify(href)}`);
        return;
      }
      // A tab path shows that tab with nothing over it.
      if (target.kind === 'tab') {
        tabStore.select(target.tab);
        update((current) => (current.length === 0 ? current : EMPTY_STACK));
        return;
      }
      const route = routes[target.route]!;
      const entry: Entry = { key: `${route.pattern}#${nextKey.current++}`, route: target.route, params: target.params };
      const current = latest.current;
      if (mode === 'replace' && current.length > 0) {
        update((now) => [...now.slice(0, -1), entry]);
        return;
      }
      // A link over the tabs opens on the tab its screen belongs to, so back leads where its back button says.
      if (mode === 'link' && current.length === 0) {
        const tab = tabs.findIndex((candidate) => candidate.path === route.tab);
        if (tab >= 0) tabStore.select(tab);
        update(() => [entry]);
        return;
      }
      update((now) => [...now, entry]);
    },
    [tabs, routes, update, tabStore],
  );

  const router = useMemo<Router>(
    () => ({
      push: (href) => go(href, 'push'),
      navigate: (href) => go(href, 'push'),
      replace: (href) => go(href, 'replace'),
      back: () => update((current) => (current.length === 0 ? current : current.slice(0, -1))),
      canGoBack: () => latest.current.length > 0,
    }),
    [go, update],
  );

  // The screen swiped away (or popped by the back button, or by a long press on it choosing an
  // earlier screen) and the `count - 1` under it: the native stack has already removed them.
  const onDismissed = useCallback(
    (key: string, count: number) =>
      update((current) => {
        const index = current.findIndex((entry) => entry.key === key);
        if (index < 0) return current;
        const start = Math.max(index - Math.max(count, 1) + 1, 0);
        return [...current.slice(0, start), ...current.slice(index + 1)];
      }),
    [update],
  );

  const onSelectTab = useCallback((tab: number) => tabStore.select(tab), [tabStore]);

  const launchRead = launch.read;
  useEffect(() => {
    let mounted = true;
    const open = (url: string | null | undefined) => {
      if (mounted && url != null && url !== '') go(pathOfURL(url), 'link');
    };
    // The engine gave no launch link (or isn't there): ask React Native for one.
    if (!launchRead) Linking.getInitialURL().then(open, () => {});
    const subscription = Linking.addEventListener('url', ({ url }) => open(url));
    // An alert notification tapped while the app runs opens its screen like a link. (A tap that
    // launched the app arrived as the launch link.) The engine checked the path; check it again.
    const stopTaps =
      vadeNotifications?.onTap((path) => {
        if (mounted && isAlertPath(path)) go(path, 'link');
      }) ?? NOOP;
    return () => {
      mounted = false;
      subscription.remove();
      stopTaps();
    };
  }, [go, launchRead]);

  const background = useMemo(() => ({ backgroundColor: colors.background }), [colors.background]);
  const depth = stack.length;
  return (
    <RouterContext.Provider value={router}>
      <ScreenStack style={styles.fill} nativeContainerStyle={background}>
        <ScreenStackItem
          screenId="(tabs)"
          activityState={2}
          style={StyleSheet.absoluteFill}
          aria-hidden={depth > 0}
          stackPresentation="push"
          freezeOnBlur={false}
          scrollEdgeEffects={SCROLL_EDGE_EFFECTS}
          contentStyle={background}
          headerConfig={HIDDEN_HEADER}>
          <Tabs tabs={tabs} store={tabStore} focused={depth === 0} onSelect={onSelectTab} />
        </ScreenStackItem>
        {stack.map((entry, index) => (
          <StackScene
            key={entry.key}
            entry={entry}
            route={routes[entry.route]!}
            focused={index === depth - 1}
            onDismissed={onDismissed}
          />
        ))}
      </ScreenStack>
    </RouterContext.Provider>
  );
}

// MARK: - Pushed screens

/** The layout direction, read once (it doesn't change while the app runs). */
let layoutDirection: 'rtl' | 'ltr' | undefined;

function layoutDirectionOf(): 'rtl' | 'ltr' {
  if (layoutDirection === undefined) layoutDirection = I18nManager.getConstants().isRTL ? 'rtl' : 'ltr';
  return layoutDirection;
}

/** A detail screen's native navigation bar, as React Navigation's native stack configures it. */
function headerConfigOf(options: ScreenOptions, { colors, dark, fonts }: Theme): ScreenStackHeaderConfigProps {
  const right = options.headerRight?.({ tintColor: colors.primary, canGoBack: true });
  const largeTitle = options.headerLargeTitle ?? false;
  // With Liquid Glass the bar is the system's: no background or title colour, and the system font.
  const themed = !LIQUID_GLASS;
  return {
    backgroundColor: LIQUID_GLASS || largeTitle ? 'transparent' : colors.card,
    backTitle: options.headerBackTitle,
    backTitleFontFamily: themed ? fonts.regular.fontFamily : undefined,
    color: colors.primary,
    direction: layoutDirectionOf(),
    disableBackButtonMenu: false,
    hidden: false,
    hideBackButton: false,
    hideShadow: false,
    largeTitle,
    largeTitleBackgroundColor: LIQUID_GLASS ? 'transparent' : undefined,
    largeTitleFontFamily: themed ? fonts.heavy.fontFamily : undefined,
    largeTitleFontWeight: themed ? fonts.heavy.fontWeight : undefined,
    largeTitleHideShadow: false,
    title: options.title ?? '',
    titleColor: themed ? colors.text : undefined,
    titleFontFamily: themed ? fonts.bold.fontFamily : undefined,
    titleFontWeight: themed ? fonts.bold.fontWeight : undefined,
    topInsetEnabled: true,
    translucent: LIQUID_GLASS || largeTitle,
    experimental_userInterfaceStyle: dark ? 'dark' : 'light',
    children: right == null ? undefined : <ScreenStackHeaderRightView>{right}</ScreenStackHeaderRightView>,
  };
}

type StackSceneProps = {
  entry: Entry;
  route: StackRoute;
  focused: boolean;
  onDismissed: (key: string, count: number) => void;
};

const StackScene = memo(function StackScene({ entry, route, focused, onDismissed }: StackSceneProps) {
  const theme = useTheme();
  const [options, setOptionsState] = useState<ScreenOptions>(route.options);
  // Options equal to the current ones keep the state, so the scene doesn't render again for them.
  const setOptions = useCallback(
    (next: ScreenOptions) =>
      setOptionsState((current) => (setsNothingNew(current, next) ? current : { ...current, ...next })),
    [],
  );
  const scene = useMemo<Scene>(() => ({ params: entry.params, setOptions }), [entry.params, setOptions]);
  const focus = useFocusSource(focused);
  const RouteScreen = route.screen();
  // Made once, so a header change re-renders the header and not the screen.
  const content = useMemo(() => <RouteScreen />, [RouteScreen]);
  const headerConfig = useMemo(() => headerConfigOf(options, theme), [options, theme]);
  const contentStyle = useMemo(() => ({ backgroundColor: theme.colors.background }), [theme.colors.background]);
  const { key } = entry;
  const onDismissedEvent = useCallback(
    (event: NativeSyntheticEvent<{ dismissCount: number }>) => onDismissed(key, event.nativeEvent.dismissCount),
    [onDismissed, key],
  );

  return (
    <ScreenStackItem
      screenId={key}
      activityState={2}
      style={StyleSheet.absoluteFill}
      aria-hidden={!focused}
      stackPresentation="push"
      // Unset follows iOS (a swipe anywhere from iOS 26, the left edge before); `false` keeps the
      // fund's price chart scrubbable by limiting it to the left edge.
      fullScreenSwipeEnabled={options.fullScreenGestureEnabled}
      fullScreenSwipeShadowEnabled
      gestureEnabled
      swipeDirection="horizontal"
      replaceAnimation="push"
      nativeBackButtonDismissalEnabled={false}
      onDismissed={onDismissedEvent}
      scrollEdgeEffects={SCROLL_EDGE_EFFECTS}
      contentStyle={contentStyle}
      freezeOnBlur={false}
      headerConfig={headerConfig}>
      <SceneContext.Provider value={scene}>
        <FocusContext.Provider value={focus}>{content}</FocusContext.Provider>
      </SceneContext.Provider>
    </ScreenStackItem>
  );
});

// MARK: - Tabs

type TabsProps = {
  tabs: readonly TabRoute[];
  store: TabStore;
  /** Whether nothing is pushed over the tabs. */
  focused: boolean;
  onSelect: (tab: number) => void;
};

/**
 * React Navigation's bottom tabs: each tab's scene in a detachable `Screen`, then the tab bar. The
 * only component that follows the selected tab, so a tab tap re-renders it, the two scenes' frames
 * and the bar, and nothing above.
 */
const Tabs = memo(function Tabs({ tabs, store, focused, onSelect }: TabsProps) {
  const { tab, visited } = useSyncExternalStore(store.subscribe, store.get, store.get);
  return (
    <View style={styles.fill}>
      <ScreenContainer enabled hasTwoStates style={styles.scenes}>
        {tabs.map((route, index) =>
          visited[index] === true ? (
            <TabScene key={route.path} route={route} selected={index === tab} focused={focused && index === tab} />
          ) : null,
        )}
      </ScreenContainer>
      <TabBar tabs={tabs} tab={tab} onSelect={onSelect} />
    </View>
  );
});

type TabSceneProps = { route: TabRoute; selected: boolean; focused: boolean };

const TabScene = memo(function TabScene({ route, selected, focused }: TabSceneProps) {
  const { colors } = useTheme();
  const focus = useFocusSource(focused);
  const TabScreen = route.screen();
  // Made once, so switching tabs re-renders the scene's frame and not the screen.
  const content = useMemo(() => <TabScreen />, [TabScreen]);
  const frame = useMemo(() => [styles.fill, { backgroundColor: colors.background }], [colors.background]);
  return (
    // Frozen while hidden: the other tab's updates (a pin, a refresh, the clock) wait until it shows.
    <Screen enabled activityState={selected ? 2 : 0} freezeOnBlur style={StyleSheet.absoluteFill}>
      <View aria-hidden={!selected} collapsable={false} style={frame}>
        <View style={styles.header}>
          <TabHeader title={route.title} />
        </View>
        <View style={styles.fill}>
          <FocusContext.Provider value={focus}>{content}</FocusContext.Provider>
        </View>
      </View>
    </Screen>
  );
});

/**
 * A tab's header, as React Navigation draws it on an iPhone: the card colour with a hairline shadow,
 * 44 points under the status bar (whose height, on a Dynamic Island model, is a little less than the
 * top inset), and the centred title at a fixed size: this bar doesn't grow with the text, so a
 * larger title would be cut off.
 */
const TabHeader = memo(function TabHeader({ title }: { title: string }) {
  const { colors, dark, fonts } = useTheme();
  const insets = useSafeAreaInsets();
  const layout = useMemo(() => {
    const statusBarHeight = insets.top > 50 ? insets.top - (5 + 1 / PixelRatio.get()) : insets.top;
    return {
      bar: [styles.boxNone, { height: HEADER_HEIGHT + statusBarHeight }],
      background: [
        StyleSheet.absoluteFill,
        styles.headerBackground,
        { backgroundColor: colors.card, shadowColor: dark ? 'rgba(255, 255, 255, 0.45)' : 'rgba(0, 0, 0, 1)' },
      ],
      statusBar: [styles.noPointer, { height: insets.top }],
      content: [styles.headerContent, { marginStart: insets.left, marginEnd: insets.right }],
      title: [styles.headerTitle, fonts.bold, { color: colors.text }],
    };
  }, [insets, colors.card, colors.text, dark, fonts.bold]);
  return (
    <View style={layout.bar}>
      <View style={layout.background} />
      <View style={layout.statusBar} />
      <View style={layout.content}>
        <Text accessibilityRole="header" numberOfLines={1} allowFontScaling={false} style={layout.title}>
          {title}
        </Text>
      </View>
    </View>
  );
});

/** `rgb(28, 28, 30)` at `opacity`; other colour formats unchanged. */
function withOpacity(color: string, opacity: number): string {
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(color);
  return rgb === null ? color : `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, ${opacity})`;
}

type TabBarProps = { tabs: readonly TabRoute[]; tab: number; onSelect: (tab: number) => void };

/** React Navigation's iPhone tab bar: 49 points over the home indicator, a hairline on top. */
const TabBar = memo(function TabBar({ tabs, tab, onSelect }: TabBarProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  // Once per theme, not per tab switch.
  const inactive = useMemo(() => withOpacity(colors.text, 0.5), [colors.text]);
  const bar = useMemo(
    () => [
      styles.tabBar,
      {
        height: TAB_BAR_HEIGHT + insets.bottom,
        paddingBottom: insets.bottom,
        paddingHorizontal: Math.max(insets.left, insets.right),
        backgroundColor: colors.card,
        borderColor: colors.border,
      },
    ],
    [insets, colors.card, colors.border],
  );
  return (
    <View style={bar}>
      <View role="tablist" style={styles.tabBarContent}>
        {tabs.map((route, index) => (
          <TabButton
            key={route.path}
            route={route}
            index={index}
            count={tabs.length}
            selected={index === tab}
            color={index === tab ? colors.primary : inactive}
            onSelect={onSelect}
          />
        ))}
      </View>
    </View>
  );
});

type TabButtonProps = {
  route: TabRoute;
  index: number;
  count: number;
  selected: boolean;
  color: string;
  onSelect: (tab: number) => void;
};

/**
 * A tab bar button. Its label keeps its size at every text size, as iOS's own tab bars do; a long
 * press shows it enlarged instead (the Large Content Viewer). VoiceOver reads it as React
 * Navigation labels it on iOS: "Funds, tab, 2 of 2".
 */
const TabButton = memo(function TabButton({ route, index, count, selected, color, onSelect }: TabButtonProps) {
  const { fonts } = useTheme();
  const onPress = useCallback(() => onSelect(index), [onSelect, index]);
  const accessibilityState = useMemo(() => ({ selected }), [selected]);
  const labelStyle = useMemo(() => [styles.tabLabel, fonts.medium, { color }], [fonts.medium, color]);
  const Icon = route.icon;
  return (
    <Pressable
      onPress={onPress}
      testID={route.testID}
      accessibilityRole="button"
      accessibilityLabel={`${route.title}, tab, ${index + 1} of ${count}`}
      accessibilityState={accessibilityState}
      accessibilityLargeContentTitle={route.title}
      accessibilityShowsLargeContentViewer
      style={styles.tab}>
      <View style={styles.tabIcon}>
        <Icon color={color} size={TAB_ICON_SIZE} />
      </View>
      <Text numberOfLines={1} allowFontScaling={false} style={labelStyle}>
        {route.title}
      </Text>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  fill: { flex: 1 },
  scenes: { flex: 1, overflow: 'hidden' },
  boxNone: { pointerEvents: 'box-none' },
  noPointer: { pointerEvents: 'none' },
  header: { zIndex: 1, pointerEvents: 'box-none' },
  headerBackground: {
    shadowOpacity: 0.3,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: StyleSheet.hairlineWidth },
  },
  headerContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    pointerEvents: 'box-none',
  },
  headerTitle: { fontSize: 17 },
  tabBar: { borderTopWidth: StyleSheet.hairlineWidth },
  tabBarContent: { flex: 1, flexDirection: 'row' },
  tab: {
    flex: 1,
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'flex-start',
    padding: 5,
    borderRadius: 10,
    borderCurve: 'continuous',
  },
  tabIcon: { width: 31, height: 28, alignItems: 'center', justifyContent: 'center' },
  tabLabel: { fontSize: 10, textAlign: 'center', backgroundColor: 'transparent' },
});
