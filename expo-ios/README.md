# WaveWorld — Expo iOS Wrapper

Native iOS shell (Expo SDK 52, React Native + TypeScript) wrapping the hosted [WaveWorld](https://wave-world-two.vercel.app) web app with:

- Forced landscape orientation (`expo-screen-orientation` + iOS `Info.plist`)
- Full-bleed `WKWebView` with hidden status bar, disabled rubber-band scrolling, and safe-area aware native overlays
- Native Taptic Engine feedback (`expo-haptics`) driven by the game bridge
- Persistent `AsyncStorage` save hydration (`waveworld_save_v1`) injected via `window.__WAVEWORLD_INITIAL_SAVE__` before content loads
- Offline asset caching via the game's PWA Service Worker (`cacheEnabled` + `domStorageEnabled`)
- Branded coastal loading overlay and offline/network error screen with **Retry**

## Setup

```bash
cd expo-ios
npm install
npm run typecheck
```

## Run with Expo Go

```bash
npm start
```

Scan the QR code in the iOS Camera app to open in Expo Go (SDK 52). All native dependencies used by this wrapper are bundled in Expo Go.

## Run a Local Native iOS Build (Xcode required)

```bash
npm run ios
```

This runs `expo run:ios` to generate the native iOS project, compile it, and launch on the iOS Simulator or connected device.

## Test Against a Local LAN Dev Server

Start the root Vite dev server bound to your LAN interface (`npm run dev -- --host` in the repo root), then point the wrapper at your machine's IP:

```bash
EXPO_PUBLIC_GAME_URL=http://192.168.1.42:5173 npx expo start
```

`NSAllowsLocalNetworking` is enabled in `app.json` so iOS allows HTTP traffic to local LAN dev servers without relaxing HTTPS enforcement for public hosts.

## Export iOS Bundle

```bash
npm run export:ios
```

## Cloud Builds with EAS

Install/login to EAS CLI (`npm install -g eas-cli && eas login`), then build with one of the configured profiles in `eas.json`:

- **Development client (internal):**
  ```bash
  eas build --platform ios --profile development
  ```
- **Preview (iOS Simulator, internal):**
  ```bash
  eas build --platform ios --profile preview
  ```
- **Production (App Store / TestFlight):**
  ```bash
  eas build --platform ios --profile production
  ```

## WebView Bridge Protocol

The web app communicates with the native wrapper through `window.ReactNativeWebView.postMessage(JSON.stringify(msg))`:

- `{ type: 'ready', save?: Save }` — Dismisses loading overlay and reconciles save state.
- `{ type: 'save', save: Save }` — Validates and persists `{ coins, bought: { jump, health, speed } }` to `AsyncStorage` (`waveworld_save_v1`).
- `{ type: 'haptic', style: 'light' | 'medium' | 'heavy' | 'success' | 'warning' | 'error' }` — Fires `expo-haptics` safely (no-op on simulators).

Before page scripts execute, the wrapper injects `window.__WAVEWORLD_INITIAL_SAVE__` with the hydrated `AsyncStorage` save (or `undefined` if none exists).
