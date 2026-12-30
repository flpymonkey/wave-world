# WaveWorld Playtest Fairness & Physics QA Report

**Level tested:** `public/data/level.json`  
**Harness:** `tools/qa-playtest.ts` (60 Hz headless `createSim(level, save)` with desktop `16:9` `viewBounds` matching `GameScene.getSimViewBounds()`)  
**Reproduce:**
```bash
npx tsx tools/qa-playtest.ts
npx tsx tools/qa-playtest.ts --level public/data/level.json --json
```

**Overall Verdict: `PASS`** (**4/4 player profiles PASS**, **4/4 diagnostic probes PASS**, **0 NaNs**, **0 ground tunneling events**, **0 softlocks**).

---

## 1. Before vs. After P0 / P1 / P2 Fixes

Three surgical fixes were applied to `src/sim/player.ts` and `src/sim/world.ts` after the initial QA sweep caught persistent Box2D recoil, low-altitude coin scarcity, and knockable-tree spam:

- **[P0] Horizontal Recoil Clamp & Decay (`src/sim/player.ts` / `src/sim/world.ts`):** Added `PlayerController.dampHorizontalVelocity()` (`PLAYER_VX_DAMPING = 0.72`, `PLAYER_MAX_RECOIL_VX = 4.5`) right before `syncFromBody()`, leaving `vel.y` untouched so jump arcs and gravity stay crisp.
- **[P1] Smooth Coin Magnet (`src/sim/world.ts`):** Added `COIN_MAGNET_RADIUS = 4.2`, `COIN_MAGNET_PULL_SPEED = 22`, `COIN_MAGNET_COLLECT_RADIUS = 1.6` so nearby coins swoop smoothly into the runner (without grounding a mid-air player), making Run-1 upgrades naturally achievable.
- **[P2] Exclude Trees from Chaotic Knocks (`src/sim/world.ts`):** Added `NON_KNOCKABLE_PROP_KINDS = new Set(['tree'])` so trees stay anchored instead of tumbling into houses and amplifying recoil sandwiches.

| Profile | Metric | Before Fix (`FAIL`) | After Fix (`PASS`) |
| :--- | :--- | :---: | :---: |
| **Idle Bot** | Wave catch | `2.90s` (`PASS`) | `2.85s` (`edgeGap=0.97 u`, **PASS**) |
| **Beginner Bot** | Survival / Dist / Coins / `maxNegVx` / `vx<-1` | `43.65s` / `366.72 u` / `4` / `-9.28` / `14.08s (32.3%)` / `tree:20` | `53.57s` / `423.27 u` / `7` / **`-4.5`** / **`2.05s (3.8%)`** / `0` trees |
| **Average Bot** | Survival / Dist / Coins / `maxNegVx` / `vx<-1` | `40.45s` / `330.34 u` / **`6` (`FAIL`)** / **`-35.18`** / `10.43s (25.8%)` / `tree:15` | `45.20s` / `346.94 u` / **`11` (`PASS`)** / **`-4.5`** / **`1.25s (2.8%)`** / `0` trees |
| **Skilled Bot (Run 2)** | Survival / Dist / Coins / `maxNegVx` / `vx<-1` | **`14.63s` / `87.73 u` (`FAIL`)** / `2` / **`-20.39`** / `8.53s (58.3%)` | **`60.00s (timecap)` / `643.97 u` (`PASS`)** / **`22`** / **`-4.5`** / **`0.63s (1.1%)`** |
| **Probe `i % 75 === 15`** | Softlock / `maxNegVx` | **`softlock=true`** (`dx=0.69 u` over `8.13s`), `-11.26` | **`softlock=false`**, `161.12 u`, `hp=80`, `-4.5` |

---

## 2. Refreshed Profile Summary Table (Post-Fix)

| Profile | Save / Upgrades | Verdict | Survival | End Reason | Start X -> End X (Max X) | Dist (Max) | Wave Gap (body: init / max / final) | Wave Gap (edge: init / max / final) | Coins | Power-ups | Jumps (Coyote) | Hurts | Knocks | Max Neg `vx` | Time `vx < -1` | NaNs / Tunnel / Softlock | `sim.step` mean / p95 (ms) |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Idle Bot** | Run 1 (0/0/0) | **PASS** | `2.85s` (171f) | `wave` (`shop=true`) | `-15.01 -> -14.99` (`-14.99`) | `0.02 u` (`0.02`) | `15.43 / 15.43 / -4.16 u` | `18.45 / 18.45 / 0.97 u` | `0` | `0` | `0 (0)` | `0` | `0` | none (`max+vx=0`) | `0.00s` (`0.0%`) | `0 / 0 / false` | `5.49 / 10.31`* |
| **Beginner Bot** | Run 1 (0/0/0) | **PASS** | `53.57s` (3214f) | `wave` (`shop=true`) | `-15.01 -> 408.26` (`408.26`) | `423.27 u` (`423.27`) | `15.43 / 44.95 / -6.30 u` | `18.45 / 50.58 / 0.95 u` | `7` | `4` (`spd:1, jmp:1, shd:2`) | `29 (2)` | `5` | `7` (`chicken:1, crate:4, orangePerson:1, BARREL:1`) | `-4.50 u/s` @ `26.28s` | `2.05s` (`3.8%`) | `0 / 0 / false` | `2.31 / 3.83` |
| **Average Bot** | Run 1 (0/0/0) | **PASS** | `45.20s` (2712f) | `wave` (`shop=true`) | `-15.01 -> 331.93` (`333.13`) | `346.94 u` (`348.14`) | `15.43 / 38.95 / -3.98 u` | `18.45 / 42.73 / 0.74 u` | **`11`** | `3` (`spd:2, shd:1`) | `26 (0)` | `5` | `6` (`greenPerson:1, BARREL:1, CRATE:2, chicken:2`) | `-4.50 u/s` @ `13.92s` | `1.25s` (`2.8%`) | `0 / 0 / false` | `2.25 / 3.51` |
| **Skilled Bot** | Run 2 (`jmp:1, hp:0, spd:1`) | **PASS** | `60.00s` (3600f) | `timecap` (`shop=false`) | `-15.01 -> 628.96` (`628.96`) | **`643.97 u`** (`643.97`) | `15.43 / 82.02 / 69.76 u` | `18.45 / 87.37 / 73.84 u` | **`22`** | `1` (`spd:1`) | `24 (2)` | `7` | `3` (`greenPerson:1, orangePerson:1, chicken:1`) | `-4.50 u/s` @ `6.53s` | `0.63s` (`1.1%`) | `0 / 0 / false` | `2.94 / 6.23` |

\* `Idle Bot` includes cold V8/JIT startup; warm runs averaged **`2.25–2.94 ms/step`** (`p95: 3.51–6.23 ms/step`).

---

## 3. Diagnostic Probes (Post-Fix)

| Probe (`Run 1`, hold right) | Verdict | Survival | End Reason | Dist | Wave Gap (body max / final) | Coins | Knocks | `maxNegVx` | Time `vx < -1` | NaNs / Tunnel / Softlock | `sim.step` mean / p95 (ms) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `no jump` | **PASS** | `16.03s` | `wave` | `98.34 u` | `19.08 / -2.68 u` | `8` | `8` (`greenPerson:2, CRATE:1, crate:5`) | `-4.50 u/s` | `0.65s` | `0 / 0 / false` | `2.66 / 4.44` |
| `i % 60 === 20` | **PASS** | `20.00s` | `timecap` | `160.41 u` | `31.46 / 28.29 u` | `2` | `4` (`chicken:2, BARREL:2`) | `-4.50 u/s` | `0.10s` | `0 / 0 / false` | `2.25 / 3.79` |
| `i % 90 === 20` | **PASS** | `20.00s` | `timecap` | `150.59 u` | `30.01 / 18.47 u` | `0` | `3` (`chicken:3`) | `-3.23 u/s` | `0.37s` | `0 / 0 / false` | `2.30 / 4.21` |
| `i % 75 === 15` | **PASS** | `20.00s` | `timecap` | `161.12 u` | `42.28 / 29.01 u` | `4` | `6` (`chicken:1, crate:3, orangePerson:2`) | `-4.50 u/s` | `1.77s` | `0 / 0 / false` | `2.52 / 3.89` |

---

## 4. Per-Profile Criteria Breakdown

- **Idle Bot — `PASS`:** Caught cleanly at `2.85s` (`1.8–4.5s`), `shop=true`, `0` NaNs, `0` tunneling.
- **Beginner Bot — `PASS`:** `53.57s` (`>=12s`), `423.27 u` (`>=80 u`), max wave gap `44.95 u` (`>15.43 u`), `2` coyote jumps, `7` chaotic knocks (no trees!), `0` NaNs, `0` tunneling.
- **Average Bot — `PASS`:** `45.20s` (`>=22s`), `346.94 u` (`>=160 u`), **`11` coins** (`>=10` for first Run-1 upgrade!), `6` chaotic knocks, `0` NaNs, `0` tunneling.
- **Skilled Bot (Run 2) — `PASS`:** Survived full `60.00s` cap (`>=35s`), `643.97 u` (`>=320 u`), `22` coins, `2` coyote jumps, `3` chaotic knocks, `0` NaNs, `0` tunneling, `0` softlocks.

## 5. Future Notes (for Midnight Polish & Level 2)
- In Level 2 (`public/data/level2.json`), place `>= 50%` of coins along low ground/cloud-hop arcs (`y <= 9 u`) so players enjoy exciting risk/reward coin trails directly without relying solely on the `4.2 u` magnet.
- Midnight polish pass can add particle bursts on `knock`, dust/splash bursts + micro-shake on house impacts, and optional brief knock-immunity flashes.
