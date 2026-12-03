# Vade

Vade is a fast, offline-first iPhone app for public market data: first the TRY futures curve that
[futuresyield](https://github.com/omertekin2002/futuresyield) publishes (USD/TRY, EUR/TRY and XAU/TRY
spot and futures, with premiums and implied yields), later the TEFAS fund screener from fund-returns.
It reads only public GitHub Pages JSON, has no backend, accounts or keys, and shows published values
as they are. It is built with React Native, Expo (SDK 58) and Expo Router, from Linux, without a Mac.
Right now it shows the USD/TRY futures board from a bundled sample of futuresyield's `market.json`
(labelled as sample data in the app); live data comes next.

## Layout

- `src/app/`: Expo Router screens (`_layout.tsx` is the root Stack).
- `src/components/`: React Native components for the screens (`SpotHeader`, `ContractRow`).
- `src/data/market/`: the typed reader for futuresyield's `market.json` (`schema.ts`, schema version 4)
  and the bundled sample snapshot in `fixtures/market.v4.json`, a copy of
  `https://omertekin2002.github.io/futuresyield/data/market.json`.
- `src/lib/`: pure TypeScript logic with no React Native imports (formatting, board text).

Everything except `src/app/` and `src/components/` is pure TypeScript, tested with `node --test`.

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
