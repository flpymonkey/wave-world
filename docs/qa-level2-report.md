# WaveWorld — Level 2 (Volcanic Lagoon) QA Verification Report

Date: 2026-12-30  
Branch: `main`  
Verifier: `l2-qa-verifier`  
Verdict: **PASS — READY TO DEPLOY** (0 functional/runtime/test/offline blockers; 1 pre-existing medium visual bug + 2 low polish items documented below)

---

## 1. Test Suite Summary

| Check | Command | Result |
| --- | --- | --- |
| TypeScript check | `npm run typecheck` | **PASS** (exit 0) |
| Unit + integration tests | `npx vitest run` | **PASS** (`7/7` files, **`54/54` tests**, incl. 4 new Level 2 integration tests) |
| Production build | `npm run build` | **PASS** (exit 0; `dist/assets/index-QVsh1sg0.js` 1,770.12 kB) |
| Headless playtest (L1) | `npx tsx tools/qa-playtest.ts --level public/data/level.json` | **PASS** (`4/4` profiles + `4/4` probes) |
| Headless playtest (L2) | `npx tsx tools/qa-playtest.ts --level public/data/level2.json` | **PASS** (`4/4` profiles + `4/4` probes) |
| Playwright E2E (`mobile-chromium` + `mobile-webkit-ios`) | `PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright npx playwright test` + targeted re-run | **PASS** (`43/43` runnable tests green, `1` intentional Chromium-only skip on WebKit) |

### Note on Playwright First Run → Re-Run
The initial full 44-test run reported `39 passed, 1 skipped, 4 failed`:
1. `[mobile-chromium] gameplay.spec.ts:41` (`chasing wave advances toward idle player`): timed out waiting 20s for shop open because `qa-playtest.ts` (`task-41`) was saturating the CPU concurrently while SwiftShader rendered. Re-ran without contention → **PASS (21.8s Chromium, 10.1s WebKit)**.
2. `[mobile-chromium] level2.spec.ts:149` (`Run 1 is escapable on Level 2`): initial test pulsed jump with `waitForTimeout(250)` after hitting `greenPurplePerson` and measured `gapAfter` *after* `page.screenshot()`. Updated to mirror `gameplay.spec.ts` (wait for `grounded`, jump at `sim.time + 0.5s`, measure `gapAfter` at `sim.time + 2.2s` *before* screenshot). Re-ran → **PASS** on both engines:
   - `mobile-chromium`: `dt=2.27s`, `gapStart=12.60 → gapAfter=16.25`, `dx=19.27`
   - `mobile-webkit-ios`: `dt=2.25s`, `gapStart=12.60 → gapAfter=16.23`, `dx=19.13`
3. `[mobile-chromium & mobile-webkit-ios] level2.spec.ts:205` (`persists selected level...`): initial test asserted `speed > baseSpeed`, but Speed Lv1 raises *both* `speed` and `baseSpeed` from `8.5` to `10.625` (`+25%`, matching `gameplay.spec.ts:101-102`). Updated to `toBeCloseTo(10.625, 2)` on both fields. Re-ran → **PASS (33.8s Chromium, 17.7s WebKit)**.

---

## 2. Level 1 vs Level 2 Headless Playtest Bot Comparison

### Main Profiles (4/4 PASS on both levels)

| Profile | Level | Verdict | Survival | Distance | Coins | Power-Ups | Hurts | Knocks | NaNs / Tunnel / Softlock |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Idle (Run 1) | L1 | PASS | 2.85s (wave) | 0.02 u | 0 | 0 | 0 | 0 | 0 / 0 / false |
| Idle (Run 1) | L2 | PASS | 2.85s (wave) | 0.02 u | 0 | 0 | 0 | 0 | 0 / 0 / false |
| Beginner (Run 1) | L1 | PASS | 53.57s (wave) | 423.27 u | 7 | 4 (spd:1, jmp:1, shd:2) | 5 | 7 | 0 / 0 / false |
| Beginner (Run 1) | L2 | PASS | 54.55s (wave) | 434.18 u | 18 | 0 | 3 | 17 | 0 / 0 / false |
| Average (Run 1) | L1 | PASS | 45.20s (wave) | 346.94 u | 11 | 3 (spd:2, shd:1) | 5 | 6 | 0 / 0 / false |
| Average (Run 1) | L2 | PASS | 60.00s (cap) | 497.75 u | 18 | 2 (spd:1, shd:1) | 1 | 31 | 0 / 0 / false |
| Skilled (Run 2) | L1 | PASS | 60.00s (cap) | 643.97 u | 22 | 1 (spd:1) | 7 | 3 | 0 / 0 / false |
| Skilled (Run 2) | L2 | PASS | 60.00s (cap) | 590.26 u | 15 | 0 | 4 | 3 | 0 / 0 / false |

### Diagnostic Probes (4/4 PASS on both levels)

| Probe | L1 Survival / Dist / Coins | L2 Survival / Dist / Coins | NaNs / Tunnel / Softlock |
| --- | --- | --- | --- |
| No jump | 16.03s / 98.34 u / 8 | 14.82s / 89.86 u / 4 | 0 / 0 / false |
| Jump `i % 60 === 20` | 20.00s / 160.41 u / 2 | 20.00s / 161.97 u / 13 | 0 / 0 / false |
| Jump `i % 90 === 20` | 20.00s / 150.59 u / 0 | 20.00s / 159.21 u / 20 | 0 / 0 / false |
| Jump `i % 75 === 15` | 20.00s / 161.12 u / 4 | 20.00s / 164.46 u / 13 | 0 / 0 / false |

---

## 3. Level 2 Integration & Data Checks (`test/integration.test.ts`)

- Metadata verified: `id === 'level2'`, `artBasePath === './art/level2'`.
- Counts verified: `960` wavebits, `91` waveControllers, `69` coins, `40` hazards, `10` cloud platforms, `15` houses (`house` + `house 2` + `HOUSE2` + `houseTall`).
- Asset completeness: `107 / 107` non-shop sprite keys, `playerSprites`, `auraSprites`, and animation frames exist under `public/art/level2/<key>.png`; shared `isShopUi` sprites (`inputfieldbackground`, `shop_health_lvl_1`, `shop_exit`, `shop_speed_lvl_1`, `shop_jump_level_1`) exist under `public/art/<key>.png`.
- Coordinate divergence vs Level 1 (`public/data/level.json`):
  - `hazards`: `40/40` moved (`avgDelta = 198.48 u`)
  - `houses`: `15/15` moved (`avgDelta = 208.74 u`)
  - `coins`: `69/69` moved (`avgDelta = 216.41 u`)
  - `clouds`: `10/10` moved (`avgDelta = 168.68 u`)
- 600-step (10s) Run-1 simulation on `level2.json`: `0` NaNs, active wave oscillation, survived ahead of the chasing wave (`isShopOpen === false`).

---

## 4. Playwright E2E Breakdown (`mobile-chromium` + `mobile-webkit-ios`)

| Spec | `mobile-chromium` | `mobile-webkit-ios` | Notes |
| --- | --- | --- | --- |
| `gameplay.spec.ts` (4 tests) | 4/4 PASS | 4/4 PASS | Idle wave test verified clean on re-run without CPU contention |
| `ios-controls.spec.ts` (6 tests) | 6/6 PASS | 6/6 PASS | Viewport tags, `>=64px` buttons, TouchEvent multi-touch, thumb slide, touchcancel, zero zoom |
| `level2.spec.ts` (3 tests) | 3/3 PASS | 3/3 PASS | Zero console/page/HTTP>=400 errors; 844×390 HUD zero overlap; Run-1 escape widens gap; reload persistence + shop cross-level coin/upgrade sharing |
| `offline.spec.ts` (1 test) | 1/1 PASS | 1/1 PASS | `waveworld-v3` cache verified + offline reload playable |
| `play.spec.ts` (8 tests) | 8/8 PASS | 7/7 PASS, 1 skipped | Chromium-only shop screenshot skipped on WebKit by design |

### Offline Service Worker Cache (`waveworld-v3`)

| Engine | `hasCache` | Total Keys | `level2.json` | `art/level2/manifest.json` | `/art/level2/*` Keys | `js` / `css` | Offline Reload |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `mobile-chromium` | `true` | **257** | `true` | `true` | **108** | `true` / `true` | Playable, 0 errors |
| `mobile-webkit-ios` | `true` | **257** | `true` | `true` | **108** | `true` / `true` | Playable, 0 errors |

*(108 = `manifest.json` + 107 Level 2 PNGs.)*

---

## 5. Visual QA (2× Retina `844×390` Screenshots)

Inspected via `view_file`:
- `/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/d058cdbd-10db-41cb-8fc0-fdd598d4d427/scratch/qa-level2-chromium.png`
- `/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/d058cdbd-10db-41cb-8fc0-fdd598d4d427/scratch/qa-level2-ios.png`
- `/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/d058cdbd-10db-41cb-8fc0-fdd598d4d427/scratch/qa-level2-shop.png`

### Strengths
- **Theme cohesion:** Rich sunset plum/coral/amber sky, smoking volcanic calderas, hibiscus-dotted dunes, turquoise-foam wave wall, leaping island explorer, golden sun-idol coins, molten speed chevrons, scarlet-gold parrots, and sulfur fumarole cloud read cohesively and vividly on both engines.
- **Transparency & halos:** Zero magenta or neon-green chroma halos observed on any character, pickup, critter, or cloud sprite.
- **HUD & touch controls (`844×390`):** Top HUD (`100/100`, wave distance `16m`/`17m`, `L2 · Volcanic` warm-amber toggle pill, coins `0`, mute) and bottom touch controls (`<`, `>`, `JUMP`) render razor-sharp at 2× Retina with generous spacing and zero pairwise overlap.
- **Wave Shop selector (`qa-level2-shop.png`):** Crystal-clear segmented level bar (`L1 · Coastal Escape` / `L2 · Volcanic Lagoon` with active amber border/dot), crisp upgrade cards, coin balance (`25`), and `RUN AGAIN` button with zero overlap or clipping.

### Issues / Polish Observations (Non-Blocking for Deploy, Flagged for Follow-Up)
1. **Medium — Detached `armAnimation` child sprites (`src/sim/world.ts:302`, pre-existing in both L1 & L2):**  
   `world.ts` only syncs `parentId` transform updates for `rt.isKillZone` children (`if (rt.isKillZone && rt.def.parentId !== undefined)`). Non-kill-zone `body: 'none'` children like `armAnimation` stay frozen at their spawn `(x, y)` once the player bumps/knocks a dynamic villager (`greenPerson`, `greenPurplePerson`, etc.), visibly detaching the waving arms from the villager's shoulders (seen clearly in `qa-level2-chromium.png` on the knocked `greenPerson` at left and slight shoulder gap on `greenPurplePerson`, as well as in `qa-level2-ios.png`).  
   *Suggested fix (out of QA scope):* Sync non-killZone `parentId` children (or `armAnimation` specifically) to parent position + rotation offset in `src/sim/world.ts` or `GameScene.ts`.
2. **Low — Thin 1px vertical hairline seams on `ground_1` tiles (Chromium):**  
   Verified `public/art/level2/ground_1.png` edges are fully opaque (`alpha min = 255`, left-right mean RGB diff `4.4`), so the subtle vertical hairlines in `qa-level2-chromium.png` stem from sub-pixel tile rasterization (`roundPixels: false` with exact edge-to-edge wavebit widths). Also noticed a faint vertical seam near the left dune slope (`hill.png` / parallax wrap).
3. **Low — Synchronized coin spin phase:**  
   All coins share one Phaser animation clock phase, so a screenshot taken during the `90°` reeded-edge frame (`coin_0001_layer_3`) temporarily displays every coin on edge (seen in the initial Chromium capture; refreshed captures show gleaming face-on sun idols).
