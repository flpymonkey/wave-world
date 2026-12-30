# WaveWorld

WaveWorld (2017 Unity 5.5) rebuilt as a mobile-first landscape web game using **TypeScript**, **Phaser 3**, and **planck.js** (Box2D), packaged as an offline-capable **PWA** for iOS Safari and desktop browsers.

Outrun the towering tsunami across 960 dynamic wave segments, dodge saws, spikes, sharks, falling houses, and toxic clouds, grab coins and 5-second power-ups (Speed, Jump, Shield), and invest your coins in permanent upgrades at the Wave Shop between runs.

## Controls

### Mobile / iOS Touch (Landscape)
- **Move Left / Right**: Bottom-left D-pad buttons (supports smooth thumb sliding across Left/Right and simultaneous multi-touch with Jump).
- **Jump**: Bottom-right Jump button.
- **Wave Shop**: Tap any upgrade card (`Jump`, `Health`, `Speed`) to purchase, then tap `Exit` / `Run!` to start the next run.
- **Audio Mute**: Top-right mute button (audio unlocks automatically on the first tap/gesture).
- **Portrait Pause**: Rotating to portrait pauses the simulation and displays a landscape rotation prompt.

### Keyboard (Desktop)
| Action | Keys |
| --- | --- |
| Move Left / Right | `A` / `D` or `←` / `→` |
| Jump | `W`, `↑`, or `Space` |
| Mute / Unmute | `M` |
| Shop Navigation | `A`/`D` or `←`/`→` to cycle cards, `S`/`↓` to select `Exit`, `W`/`↑`/`Enter`/`Space` to buy or exit |

## Architecture

```mermaid
flowchart LR
  subgraph Pipeline["Build-time Asset Pipeline"]
    SRC["Unity Extracted Data + Source Art/Audio"] --> CONV["tools/convert.ts (npm run convert)"]
    ART["tools/generate-art.py -> tools/custom-art/"] --> CONV
    CONV --> DATA["public/data/level.json"]
    CONV --> PNG["public/art/*.png + manifest.json"]
    CONV --> AUD["public/audio/*.{m4a,ogg}"]
  end

  subgraph Runtime["Browser Runtime (Vite + PWA)"]
    MAIN["src/main.ts"] --> PWA["src/pwa.ts -> public/sw.js"]
    MAIN --> SCENE["src/view/GameScene.ts (Phaser 3)"]
    MAIN --> HUD["src/view/Hud.ts"]
    MAIN --> AUDIO["src/view/audio.ts"]
    SCENE --> SIM["src/sim/ (headless 60 Hz planck.js)"]
    DATA --> SIM
    PNG --> SCENE
    AUD --> AUDIO
  end
```

- **`tools/convert.ts`**: Converts extracted Unity `level1.json`, `meta.json`, and `animations.json` into a compact `public/data/level.json` (`1,514` entities, `91` wave controllers, `10` animation clips, colliders, parallax, shop config), optimizes sprites (≤ 512 px long side) into `public/art/`, overlays custom replacements from `tools/custom-art/`, and encodes all 8 audio clips to dual `.m4a` + `.ogg`.
- **`src/sim/`**: Pure headless 60 Hz fixed-timestep simulation (`planck.js` / Box2D) with zero Phaser, DOM, or `localStorage` dependencies (`world.ts`, `waves.ts`, `player.ts`, `entities.ts`, `shop.ts`, `index.ts`).
- **`src/view/`**: Phaser 3 renderer (`GameScene.ts`), responsive touch/keyboard overlay + Wave Shop modal (`Hud.ts`), and dual-format Web Audio / HTML5 audio manager (`audio.ts`).
- **`src/pwa.ts` + `public/sw.js` + `public/manifest.webmanifest` + `public/icons/`**: Offline-capable Service Worker (`waveworld-v1`), landscape fullscreen install manifest, and opaque `#0b192c`-backed app icons (`180×180`, `192×192`, `512×512`).

## Local Development

```bash
npm install
npm run dev
```

| Script | Purpose |
| --- | --- |
| `npm run convert` | Regenerate `public/data/level.json`, `public/art/`, and `public/audio/` (requires the local extracted Unity sources) |
| `npm run dev` | Start Vite dev server (accessible on LAN via `host: true`) |
| `npm run build` | Build production bundle into `dist/` |
| `npm run preview` | Preview `dist/` locally on `http://127.0.0.1:4173` |
| `npm run typecheck` | Run TypeScript type checking (`tsc --noEmit`) |
| `npm test` | Run Vitest unit & conversion suites |
| `npm run test:e2e` | Run Playwright end-to-end tests |

## Deploying to Vercel

`vercel.json` is pre-configured for static Vite hosting (`framework: "vite"`, `buildCommand: "npm run build"`, `outputDirectory: "dist"`) with tailored headers:

- `/sw.js`: `Cache-Control: no-cache, no-store, must-revalidate` and `Service-Worker-Allowed: /`
- `/manifest.webmanifest`: `Content-Type: application/manifest+json`
- `/art/*` and `/audio/*`: `Cache-Control: public, max-age=86400`
- `/assets/*`: `Cache-Control: public, max-age=31536000, immutable`

Deploy either by importing the repository in the Vercel dashboard (zero extra settings required) or with the CLI:

```bash
npx vercel --prod
```

## PWA & Offline Support

- **iOS Home Screen**: Open the deployed HTTPS URL in Safari → **Share → Add to Home Screen**. Uses `apple-touch-icon.png` (`180×180` opaque `#0b192c`) and launches fullscreen in landscape.
- **Offline Play**: `src/pwa.ts` registers `/sw.js` (`scope: '/'`) after `window` `load` (quietly skipping `file://` URLs and swallowing restricted-context registration errors).
  - Pre-caches core shell files (`/`, `/index.html`, `/manifest.webmanifest`, `/data/level.json`, and app icons) on install with tolerant per-asset caching (`Promise.allSettled`).
  - Uses **network-first** with `/index.html` fallback for navigation requests.
  - Uses **cache-first** for `/assets/*`, `/art/*`, `/audio/*`, `/data/*`, `/icons/*`, and `/manifest.webmanifest` so reloading offline works cleanly after one online load.
  - Safely handles HTTP `Range` requests on audio (synthesizes `206 Partial Content` from cached `200 OK` responses and never passes `206` responses into `cache.put()`).
- **Save Data**: Upgrades and coins persist locally under `localStorage` key `waveworld_save_v1` with safe fallback defaults.

## Source & IP-Safe Art Notes

- Original gameplay data, physics constants, and animation timings are migrated faithfully from the 2017 Unity 5.5 WaveWorld project (`level1.json`, `meta.json`, `animations.json`, and decompiled scripts in `docs/shipped-src/`).
- Because the original Unity `.resS` texture archives were absent, only **44** sprites existed in the source `Assets/` tree (including the canonical aspect-matched `run_000` and `run_011` frames from `Assets/MyAssets/Assets/sprites/player/`).
- All **79** missing or replaced sprites were regenerated deterministically with `tools/generate-art.py` (supersampled Pillow cel-shaded cartoon art, ≤ 512 px long side) matching the game's bold-ink aesthetic—including an original sleeping mossy capybara-golem replacing `snorlax_asleep` so **no Pokémon or third-party IP** is included.
- The **1** remaining sprite (`inputfieldbackground.png`) is a minimal built-in UI panel placeholder (`124` total PNGs in `public/art/`).
- All **8** shipped audio clips (`wave-song`, `wave-happy-song`, `buy`, `nobuy`, `coinpickup`, `powerup`, `grunt`, `wilhelm-scream`) are transcoded into both `.m4a` (AAC) and `.ogg` (Vorbis) for cross-browser playback.
- App icons in `public/icons/` (`icon-192.png`, `icon-512.png`, `apple-touch-icon.png`) use original slate-blue wave / bright sky / cream foam artwork matching the game's tsunami style.
