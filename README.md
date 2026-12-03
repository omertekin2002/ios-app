# Vade

Vade is a fast, offline-first iPhone app for public market data: first the TRY futures curve that
[futuresyield](https://github.com/omertekin2002/futuresyield) publishes (USD/TRY, EUR/TRY and XAU/TRY
spot and futures, with premiums and implied yields), later the TEFAS fund screener from fund-returns.
It reads only public GitHub Pages JSON, has no backend, accounts or keys, and shows published values
as they are. It is built with React Native, Expo (SDK 58) and Expo Router, from Linux, without a Mac.
Right now it shows the USD/TRY futures board from futuresyield's live `market.json`. It opens on the
last copy it saved, refreshes in the background (and on pull to refresh or return to the foreground),
works offline, and a banner says how old the data is: fresh, delayed (older than two refresh intervals
while futuresyield should be publishing, weekdays 09:20–23:20 Istanbul time) or market closed.

## Layout

- `src/app/`: Expo Router screens (`_layout.tsx` is the root Stack).
- `src/components/`: React Native components for the screens (`FreshnessBanner`, `SpotHeader`,
  `ContractRow`).
- `src/hooks/`: React hooks that wire the pure logic to the platform (`useMarket`: AsyncStorage,
  `fetch`, AppState).
- `src/data/market/`: futuresyield's `market.json`: the typed reader (`schema.ts`, schema version 4),
  the fetch with a 10 s timeout and typed errors (`fetch.ts`, which holds the URL), the offline cache
  (`cache.ts`, a versioned AsyncStorage key) and one refresh (`load.ts`). `fixtures/market.v4.json` is
  a copy of `https://omertekin2002.github.io/futuresyield/data/market.json` used by tests only; the
  app never shows it.
- `src/lib/`: pure TypeScript logic with no React Native imports (formatting, board text, freshness,
  and the board's loading/error/offline state in `market-state.ts`).

Everything except `src/app/`, `src/components/` and `src/hooks/` is pure TypeScript, tested with `node --test`.

## Checks on Linux

Needs Node 24 (the tests use Node's built-in TypeScript type stripping).

```bash
npm ci
npm run typecheck   # tsc --noEmit
npm test            # node --test on src/**/*.test.ts
npm run doctor      # npx expo-doctor
npm run export      # expo export -p ios -p web: iOS Hermes bundle and static web build in dist/
npm start           # dev server (expo start)
```

CI (`.github/workflows/ci.yml`) runs the same steps on every pull request and on pushes to `main` and
`agent/improvements`. The web build exists only for headless tests; it is not a release target.

## Building for iOS

The `ios/` folder is generated (Continuous Native Generation) and is not committed; configure native
behaviour in `app.json`.

- **Limrun, from Linux:** with your `LIM_API_KEY` set in the environment, run
  `npx -y lim xcode build . --configuration Release`.
- **On a Mac with Xcode:** `npx expo run:ios`.
