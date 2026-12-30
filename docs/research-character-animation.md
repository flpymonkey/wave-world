# WaveWorld Character Animation Blueprint & Technical Spec

This specification defines WaveWorld's upgraded **9-state, 32-frame** hero animation system, natural cadence scaling, procedural secondary motion, multi-pose sprite-sheet craft rules, and automated QA tolerances enforced by [`tools/verify_hero_anim.py`](file:///home/antigravity/flpymonkey/wave-world/tools/verify_hero_anim.py).

> **Frame-count note:** The 9 enumerated states contain **32 dedicated `hero_*` PNGs** (`4 + 12 + 3 + 2 + 3 + 2 + 2 + 2 + 2 = 32`), not 28, plus **21 synced legacy PNGs** (`run_000..017` + `jump_stationary_000/008/009`) = **53 validated PNGs per level**.

---

## 1. Diagnosed Root Causes (Current Baseline)

Direct inspection of `public/art/`, `public/art/level2/`, [`player.ts`](file:///home/antigravity/flpymonkey/wave-world/src/sim/player.ts), [`shop.ts`](file:///home/antigravity/flpymonkey/wave-world/src/sim/shop.ts), and [`GameScene.ts`](file:///home/antigravity/flpymonkey/wave-world/src/view/GameScene.ts) confirms four root causes behind the stiff, vibrating hero animation:

### 1.1 Fake 18-Frame Run Loop & Geometric Jitter

Both levels repeat a single 6-frame, one-legged pose three times across `run_000..017`:

| Metric (measured across `run_000..005` / `000..011`) | Level 1 (`public/art`) | Level 2 (`public/art/level2`) | Target |
| --- | --- | --- | --- |
| `run_i` vs `run_{i+6}` full-silhouette IoU diff | `0.0598–0.0661` (2–3px re-registration shift) | `0.0000` (byte-identical clones) | Distinct L/R stride |
| Head-top `y` range (`top_range`) | `36 px` (`y=36 → 72`) | **`64 px`** (`y=32 → 96`) | Smooth `±8–10 px` bob |
| Top-30% head/hat width ratio (`max / min`) | `1.087` (`183 → 199 px`) | **`1.284`** (`190 → 244 px`, stray lei ribbon on `run_005`) | `≤ 1.12` |
| Horizontal bbox-center range (`bcx_range`) | `29.5 px` (`200.5 → 230.0`) | **`35.0 px`** (`197.0 → 232.0`) | Locked torso centroid |
| Horizontal mass-centroid `cx` std / range | `5.65 px` / `17.4 px` | `5.16 px` / `16.5 px` | `std ≤ 10.0 px`, adj `≤ 22.0 px` |
| Foot-baseline gap range (`bot_gap = 511 - y1`) | `18 px` (`13 → 31`) | `16 px` (`14 → 30`) | `≤ 24 px`, adj `≤ 14 px` |
| Prop continuity defect | Minor stride shift | Stray trailing plumeria lei loop on `run_005`; wristwatch swaps wrists between `run_000` (right) and `run_005` (left) | Zero stray/swapping props |

### 1.2 Strobe Cadence Multiplier

[`GameScene.ts`](file:///home/antigravity/flpymonkey/wave-world/src/view/GameScene.ts#L1274) currently sets:

```ts
sprite.anims.timeScale = Math.max(0.5, (0.8 * p.speed) / 2);
```

Because `humanAnim` is authored at `12 fps` (`public/data/level.json`, `level2.json`), at base run speed (`BASE_RUN_SPEED = 8.5 u/s`) `timeScale = 3.4×` → **`40.8 fps` (`6.8` 6-frame cycles/s)**. With a `1.5×` speed boost (`12.75 u/s`), it jumps to **`61.2 fps`**; maxed at shop level 5 boosted (`38.91 u/s`), it hits **`186.8 fps`**, creating strobe vibration and aliasing on 60 Hz mobile displays.

### 1.3 Frozen Non-Run States

`idle` (`jump_stationary_000`), `jump` (`jump_stationary_008`), and `fall` (`jump_stationary_009`) are single static PNGs with zero breathing, blinking, takeoff coil, apex hang-time bridge (`player.ts:428` snaps straight from `jump` to `fall` at `vy < -1.0`), landing crouch/recovery, comic bump shove, hurt flinch, or tilt tumble.

### 1.4 Single-Frame Wavebit Jitter & Mid-Stride Reset

[`player.ts`](file:///home/antigravity/flpymonkey/wave-world/src/sim/player.ts#L427-L433) checks `!this.state.grounded` with zero hysteresis. Brief 1-frame contact drops over undulating Lorentzian wavebits flip `run ↔ jump/fall` constantly, calling `sprite.anims.stop()` and restarting `humanAnim` at frame 0 mid-stride.

---

## 2. 2D Side-Scroller Craft Principles for WaveWorld

WaveWorld runs on bright, chaotic, fast-scrolling coastal and volcanic wave terrain viewed at `844×390` landscape on mobile. Priority rules adapted from classical 2D platformer animation:

1. **Unmistakable Silhouette & Near/Far Limb Contrast:** On a busy moving wave with flying chickens and coins, the *near* (viewer-side, **right** in frames `0..5`) arm and leg render at full brightness/saturation; the *far* (background-side, **left** in frames `6..11`) arm and leg darken **12–20%** and drop slightly in contrast behind the torso. That instantly sells a real two-legged run even in silhouette.
2. **Locked Core Mass, Expressive Extremities:** Keep head/hat scale, eye line, and torso centroid tightly locked across frames so the eye reads forward momentum rather than sprite wobble. Let limbs, propeller blades, straw-hat brim, shirt hem, and lei bounce freely as *secondary motion*.
3. **Snappy Input Response (No Sluggish Wind-Ups):** Start `hero_jump_0` already pushing upward/releasing coil rather than delaying takeoff frames, and make `hero_land_0..1` immediately cancelable by a buffered jump. Gameplay responsiveness always beats cinematic anticipation.
4. **Sinusoidal Arcs Over Jerkiness:** Feet trace crisp teardrop arcs; head bob follows a smooth sinusoid (`±8–10 px`) peaking at Flight and dipping at Down.
5. **Visual Cohesion with World Art:** Every frame retains thick dark espresso-black ink outlines (`~3–5 px` on `460×512`), facing **right** (horizontal flip handled by `setFlipX(!p.facingRight)` in `GameScene.ts`), centered horizontally around `x = 230` with `pivot = [0.5, 0.4063]`.

---

## 3. Exact 32-Frame Pose-by-Pose Sprite Blueprint

All frames share these hard canvas invariants:
- **Canvas:** exact `460×512` PNG (`RGBA` or indexed palette `P` with alpha transparency).
- **Border padding:** `border_max_a == 0` on all 4 edges (target `≥ 12 px` clear margin on every side so WebGL bilinear filtering never clips outlines).
- **Shared scale:** `heroBaseW = 3.004u`, `heroBaseH = 3.34u` in world space (`460 / 512 = 0.8984` matches `3.004 / 3.34 = 0.8994`).
- **Facing:** right-facing 3/4 side profile (`+X`).
- **Foot baseline:** `bot_gap = 511 - y_bottom_opaque`. Nominal standing baseline ≈ `20 px` (`y_bottom ≈ 491`).

### 3.1 `hero_idle_0..3` (4f, `4.5–5 fps`, looping)

Calm, springy standby pose before input or between brief stops. Subtle 2-phase breathing + tiny secondary settle.

| Frame | Role | Pose & Torso | Limbs | Head / Face / Secondary | Target `bot_gap` |
| --- | --- | --- | --- | --- | --- |
| `hero_idle_0` | Neutral (Synced → `jump_stationary_000`) | Upright relaxed 3/4 stance, chest neutral | Feet shoulder-width planted; arms softly bent at sides | Wide friendly smile, eyes open; propeller flat/resting or straw hat level | `20 px` |
| `hero_idle_1` | Inhale Rise | Chest lifts `+3–4 px`, shoulders slightly up | Knees unlock slightly straighter; hands drift `+2 px` outward | Happy eyes open; propeller angled slightly / hat tips `-1°` | `20 px` |
| `hero_idle_2` | Peak / Blink | Chest full `+4 px` (near `idle_1`) | Weight subtly centered | **Soft closed blink** (`u` eyelids), gentle grin; shirt hem lifts faintly | `20 px` |
| `hero_idle_3` | Exhale Settle | Chest relaxes back toward neutral (`+1 px`) | Knees micro-bend anticipating action | Eyes reopen crisp & bright; propeller spins back / hat settles | `20 px` |

### 3.2 `hero_run_00..11` (12f, `16 fps` base, looping — True Alternating 2-Step Cycle)

Forward torso lean **`8–12°`** across all 12 frames. Near-side (**viewer-side**) limb is full brightness; far-side limb is **12–20% darker**. Note sinusoidal vertical bob: **range `16 px` (`bot_gap 14 → 30`), max adjacent jump `6 px`**.

| Frame | Half-Cycle & Key | Lead Leg (extended / forward) | Trail Leg (back / pushing) | Arms (opposing leg!) | Vertical Bob (`bot_gap` / head offset) |
| --- | --- | --- | --- | --- | --- |
| `hero_run_00` | **R-Contact** (near) | **Right** (near, bright) heel strikes forward | **Left** (far, shaded) extended back, toe leaving | L-arm forward, R-arm back | `18 px` (low, `0 px`) |
| `hero_run_01` | **R-Down** (near) | **Right** flat, knee bends absorbing impact | **Left** lifts behind hip, calf bent | L-arm forward-down, R-arm swinging past hip | `14 px` (lowest, `-4 px` dip) |
| `hero_run_02` | **R-Passing** (near) | **Right** upright planted directly under torso | **Left** knee drives **forward past Right** | Both forearms tucked close passing torso | `20 px` (mid-rise, `+2 px`) |
| `hero_run_03` | **R-Push-off** (near) | **Right** straightens pushing hard off ball/toe | **Left** knee lifts high forward | R-arm pumping forward, L-arm pumping back | `24 px` (rising, `+6 px`) |
| `hero_run_04` | **R-Flight** (near) | **Left** (far) opens forward mid-air; **Right** trails straight back | **Zero feet on baseline** (airborne split) | Wide open counter-swing (R-arm high front, L-arm back) | **`30 px`** (peak float, `+10 px`) |
| `hero_run_05` | **R-Reach** (near) | **Left** (far) reaches down-forward preparing strike | **Right** (near) folds up under glutes | R-arm leads slightly, L-arm tucked back | `23 px` (descending, `+3 px`) |
| `hero_run_06` | **L-Contact** (far) | **Left** (far, shaded) heel strikes forward | **Right** (near, bright) extended back, toe leaving | **R-arm forward (bright)**, L-arm back (shaded) | `18 px` (low, `0 px`) |
| `hero_run_07` | **L-Down** (far) | **Left** flat, knee bends absorbing impact | **Right** lifts behind hip, calf bent | R-arm forward-down, L-arm swinging past hip | `14 px` (lowest, `-4 px` dip) |
| `hero_run_08` | **L-Passing** (far) | **Left** upright planted under torso | **Right** knee drives **forward past Left** (bright foreground!) | Both forearms tucked close passing torso | `20 px` (mid-rise, `+2 px`) |
| `hero_run_09` | **L-Push-off** (far) | **Left** straightens pushing hard off ball/toe | **Right** (near, bright) knee drives high forward | L-arm pumping forward, R-arm pumping back | `24 px` (rising, `+6 px`) |
| `hero_run_10` | **L-Flight** (far) | **Right** (near) opens forward mid-air; **Left** trails back | **Zero feet on baseline** (airborne split) | Wide open counter-swing (L-arm high front, R-arm back) | **`30 px`** (peak float, `+10 px`) |
| `hero_run_11` | **L-Reach** (far) | **Right** (near) reaches down-forward preparing `00` strike | **Left** (far) folds up under glutes | L-arm leads slightly, R-arm tucked back | `23 px` (descending → wraps cleanly to `00`!) |

> **Why frames `0..5` and `6..11` pass silhouette AND visual inspection:** Even in 3/4 side profile, swapping which leg is near (bright, larger overlap) vs far (shaded, recessed) creates unmistakable alternating knees, opposite arm swings across the chest, and flipped shoe depth on every half-stride—eliminating the "one-legged hopping" defect.

### 3.3 `hero_jump_0..2` (3f, `14 fps`, non-looping, hold frame `2`)

| Frame | Role | Pose Summary | Target `bot_gap` |
| --- | --- | --- | --- |
| `hero_jump_0` | Takeoff Push | Compressed explosive release off toes, torso pitched upward `15°`, elbows tucked ready to launch | `18 px` |
| `hero_jump_1` | Rising Surge (Synced → `jump_stationary_008`) | Classic Mario-esque front knee driven high, trail leg extended straight down-back, front fist punched skyward, excited grin | `26 px` |
| `hero_jump_2` | Upward Glide | Momentum easing; legs relax slightly closer together, arms spread slightly wide preparing for crest | `28 px` |

### 3.4 `hero_apex_0..1` (2f, `8 fps`, looping hang-time bridge)

Eliminates the jarring `jump → fall` snap during `-2.8 ≤ vy ≤ 2.8`.

| Frame | Role | Pose Summary | Target `bot_gap` |
| --- | --- | --- | --- |
| `hero_apex_0` | Crest Suspension | Weightless poised tuck, shoulders lightly raised, propeller blades flat/spinning wide or straw hat hovering `+2 px` above hair, alert eyes | `30 px` |
| `hero_apex_1` | Tip-Over Float | Subtle forward nose-tip, toes angling downward, arms drifting up/out gently to catch air | `28 px` |

### 3.5 `hero_fall_0..2` (3f, `10 fps`, play `0→1→2` then loop `1..2`)

| Frame | Role | Pose Summary | Target `bot_gap` |
| --- | --- | --- | --- |
| `hero_fall_0` | Early Drop | Shoulders lift toward ears, legs lengthen slightly searching downward, open shirt hem begins lifting | `26 px` |
| `hero_fall_1` | Expressive Descent (Synced → `jump_stationary_009`) | Arms splayed high/wide fluttering for balance, knees slightly bent asymmetric, wind-blown clothes/lei/hair lifted upward, wide excited eyes | `24 px` |
| `hero_fall_2` | Braced Descent | Faster drop anticipation: feet angled ready to land, arms tucked slightly lower, intense downward gaze | `22 px` |

### 3.6 `hero_land_0..1` (2f, `18 fps`, `~0.11s` total, cancelable immediately)

| Frame | Role | Pose Summary | Target `bot_gap` |
| --- | --- | --- | --- |
| `hero_land_0` | Cushioned Crouch | Deep knee bend, hips low, torso pitched forward absorbing wave impact, arms flared low out to sides | `16 px` |
| `hero_land_1` | Explosive Stride-Out | Rising briskly out of squat into forward stride lean, front knee pushing off into `run` | `20 px` |

### 3.7 `hero_bump_0..1` (2f, `14 fps`, `~0.18s` comic shove/brace)

Triggered when bowling lightweight props (`knock`) or brushing a nearby heavy obstacle impact (`impact`).

| Frame | Role | Pose Summary | Target `bot_gap` |
| --- | --- | --- | --- |
| `hero_bump_0` | Comic Shoulder-Shove | Lean strongly into `+X`, near elbow/shoulder tucked leading the bump, puffed cheek/determined grin | `18 px` |
| `hero_bump_1` | Impact Brace | Chest pops upright recoiling lightly from bump, rear foot braced firm on ground, arms stabilizing | `18 px` |

### 3.8 `hero_hurt_0..1` (2f, `10 fps`, `0.34s` flinch recoil)

Distinct from the `3.0s` `hurtCooldownRemaining` invulnerability blink (`alpha = 0.3`).

| Frame | Role | Pose Summary | Target `bot_gap` |
| --- | --- | --- | --- |
| `hero_hurt_0` | Wince Recoil | Head snapped back, squeezed `> <` eyes, gritted teeth, arms splayed backward, torso arched away from hit | `22 px` |
| `hero_hurt_1` | Staggered Recovery | Hunched slightly guarding chest/ribs, furrowed brow, feet planted awkwardly stabilizing balance | `18 px` |

### 3.9 `hero_tumble_0..1` (2f, `12 fps`, looping while tilted)

Playful panic windmill whenever wave launches or tipped hazards spin the player past `|rotDeg| > 24°`.

| Frame | Role | Pose Summary | Target `bot_gap` |
| --- | --- | --- | --- |
| `hero_tumble_0` | Windmill A | Wide panicked O-mouth, left/far arm straight up, right/near arm straight down-back, legs bicycling split A | `26 px` |
| `hero_tumble_1` | Windmill B | Swapped arms (near arm high up, far arm down-back), bicycling legs inverted B, flying hair/hat fluttering | `26 px` |

---

## 4. Complete 9-State Priority & Transition Graph

Strict evaluation priority (highest wins every tick):

> **`hurt` > `tumble` > `bump` > airborne (`jump` / `apex` / `fall`) > `land` > `run` > `idle`**

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> run: "grounded & moveDir != 0"
    run --> idle: "grounded & moveDir == 0"

    idle --> jump: "jumpedThisStep or (airTime >= 0.085s & vy > 2.8)"
    run --> jump: "jumpedThisStep or (airTime >= 0.085s & vy > 2.8)"
    run --> apex: "airTime >= 0.085s & -2.8 <= vy <= 2.8"
    run --> fall: "vy < -2.6 or (airTime >= 0.085s & vy < -2.8)"

    jump --> apex: "vy <= 2.8"
    apex --> jump: "vy > 2.8"
    apex --> fall: "vy < -2.8"
    fall --> apex: "vy >= -2.8"

    jump --> land: "grounded & airTime >= 0.085s"
    apex --> land: "grounded & airTime >= 0.085s"
    fall --> land: "grounded & (airTime >= 0.085s or airPeakFallVy < -3.5)"

    land --> jump: "jumpedThisStep (immediate cancel)"
    land --> run: "landTimer <= 0 & moveDir != 0"
    land --> idle: "landTimer <= 0 & moveDir == 0"

    bump --> run: "bumpTimer <= 0 & grounded & moveDir != 0"
    bump --> idle: "bumpTimer <= 0 & grounded & moveDir == 0"
    bump --> apex: "bumpTimer <= 0 & !grounded"

    tumble --> run: "|rotDeg| < 16 deg & grounded & moveDir != 0"
    tumble --> apex: "|rotDeg| < 16 deg & !grounded"
    tumble --> idle: "|rotDeg| < 16 deg & grounded & moveDir == 0"

    hurt --> tumble: "hurtTimer <= 0 & |rotDeg| > 24 deg"
    hurt --> run: "hurtTimer <= 0 & grounded & moveDir != 0"
    hurt --> idle: "hurtTimer <= 0 & grounded & moveDir == 0"
    hurt --> fall: "hurtTimer <= 0 & !grounded"
```

### Hysteresis & Timer Parameters

| Rule | Enter Threshold | Exit / Duration | Purpose |
| --- | --- | --- | --- |
| **`hurt`** | `'hurt'` sim event | `0.34 s` fixed timer (does **not** wait for `3.0 s` invuln blink) | Crisp pain recoil without locking input |
| **`tumble`** | `Math.abs(rotDeg) > 24°` | `Math.abs(rotDeg) < 16°` (`8°` deadband) | Prevents flickering around `SELF_RIGHT_DEG_PER_STEP = 4°/step` |
| **`bump`** | `'knock'` (player direct prop shove, `0.28 s` re-trigger cooldown) or close `'impact'` | `0.18 s` (2f @ `14 fps` / clamped) | Stops piles of knocked chickens from locking player in `bump` forever |
| **Leave `run`/`idle` → airborne** | `jumpedThisStep` OR `airTime >= 0.085 s` (~5 fixed steps) OR `vy < -2.6` | `grounded === true` | Eliminates single-frame wavebit bump snaps and mid-stride resets |
| **Airborne sub-states** | `jump`: `vy > 2.8`; `apex`: `-2.8 ≤ vy ≤ 2.8`; `fall`: `vy < -2.8` | Continuous on `vy` (optional `±0.25` deadband around `±2.8` if needed) | Smooth hang-time arc instead of `vy = -1.0` cliff snap |
| **`land`** | Landing after `airTime >= 0.085 s` (or `airPeakFallVy < -3.5`) | `0.11 s` (immediately cancelable by buffered jump, `hurt`, `tumble`, or `bump`) | Tactile wave landing punch with zero jump delay |
| **`run` ↔ `idle`** | `grounded && moveDir !== 0` vs `grounded && moveDir === 0` | Immediate | Zero drift when releasing controls |

**Pure-sim architecture boundary:** Track `PlayerAnimState` (`'idle' | 'run' | 'jump' | 'apex' | 'fall' | 'land' | 'bump' | 'hurt' | 'tumble'`) plus numeric timers (`airTime`, `hurtAnimTimer`, `bumpAnimTimer`, `landAnimTimer`, `bumpCooldown`, `inTumble`) inside `src/sim/` with zero Phaser/DOM imports. `src/view/GameScene.ts` consumes `p.state` and maps each state to its dedicated Phaser clip (falling back gracefully to legacy textures if a clip isn't loaded).

---

## 5. Natural Cadence Scaling & Stride-Phase Continuity

### 5.1 Square-Root Cadence Formula

In bipedal running, speed increases via *both* stride length and stride frequency (`f ∝ √v`). Author `hero_run` at **`16 fps` base** (12 frames = `0.75 s` per full L+R cycle = `1.33` cycles/s = `2.67` footfalls/s at `8.5 u/s`) and scale dynamically:

```ts
const RUN_BASE_FPS = 16;
const RUN_REF_SPEED = 8.5; // BASE_RUN_SPEED in src/sim/shop.ts
const timeScale = Math.min(1.75, Math.max(0.78, Math.sqrt(p.speed / RUN_REF_SPEED)));
```

### 5.2 Speed-Tier Comparison (Old Broken Formula vs New Spec)

Speed tiers derive directly from [`shop.ts`](file:///home/antigravity/flpymonkey/wave-world/src/sim/shop.ts#L118-L122): `baseSpeed = 8.5 * 1.25^bought.speed`, boosted `× 1.5`.

| Shop Speed Tier | Speed (`u/s`) | Old `timeScale` / `fps` (6f pose!) | Old Cycles/s | New `timeScale` | New `fps` (12f L+R) | New Full L+R Cycles/s (Footfalls/s) |
| --- | --- | --- | --- | --- | --- | --- |
| L0 base | `8.50` | `3.40×` / `40.8 fps` | `6.8` | **`1.00×`** | `16.0 fps` | `1.33` (`2.67`/s) |
| L0 boosted | `12.75` | `5.10×` / `61.2 fps` | `10.2` | **`1.22×`** | `19.6 fps` | `1.63` (`3.27`/s) |
| L1 base | `10.63` | `4.25×` / `51.0 fps` | `8.5` | **`1.12×`** | `17.9 fps` | `1.49` (`2.98`/s) |
| L2 base | `13.28` | `5.31×` / `63.8 fps` | `10.6` | **`1.25×`** | `20.0 fps` | `1.67` (`3.33`/s) |
| L3 base | `16.60` | `6.64×` / `79.7 fps` | `13.3` | **`1.40×`** | `22.4 fps` | `1.86` (`3.73`/s) |
| L4 base | `20.75` | `8.30×` / `99.6 fps` | `16.6` | **`1.56×`** | `25.0 fps` | `2.08` (`4.17`/s) |
| L5 base | `25.94` | `10.38×` / `124.5 fps` | `20.8` | **`1.75×`** (cap) | `28.0 fps` | `2.33` (`4.67`/s) |
| L5 boosted | `38.91` | `15.56×` / **`186.8 fps`** | **`31.1`** | **`1.75×`** (cap) | `28.0 fps` | `2.33` (`4.67`/s) |

At `28.0 fps` maximum (`1.75×`), every second frame stays cleanly distinct on a `60 Hz` mobile panel — zero strobing, zero motion mush, yet visibly brisker under boosts and upgrades.

### 5.3 Stride-Phase Continuity (`savedRunPhase`)

Never reset `hero_run` to frame `0` on transient interruptions:
1. While playing `hero_run`, store `this.savedRunPhase = sprite.anims.getProgress()` (`[0, 1)`) every frame.
2. When leaving `run` for `bump`, `land`, or short airborne hops (`< 0.6 s`), preserve `savedRunPhase`.
3. On re-entering `run`, call `sprite.play(runAnimKey, true)` and immediately restore `sprite.anims.setProgress(this.savedRunPhase)`.
   - Bonus polish: after `land`, optionally snap forward slightly to the nearest stride `Contact/Passing` phase (`0.0` or `0.5` if within `0.15`) so legs launch cleanly out of the crouch!
4. Reset `savedRunPhase = 0` only on level restart/respawn or after sitting in `idle` for `> 0.6 s`.

---

## 6. Secondary Motion & Procedural Squash/Stretch

All procedural transforms in `GameScene.ts` are **100% cosmetic** — physics hitboxes and simulation state are never mutated:

| Effect | Trigger / Formula | Target & Damping |
| --- | --- | --- |
| **Forward run lean** | `p.running ? (p.facingRight ? -1 : 1) * clamp(3.5 * Math.sqrt(p.speed / 8.5), 3.5, 6.0) : 0` deg | Added onto `p.rotationDeg` (`sprite.setRotation(...)`); smoothly damped with `1 - Math.exp(-16 * rawDt)` |
| **Airborne velocity pitch** | When `jump` or `fall` (NOT `tumble`): `(p.facingRight ? -1 : 1) * clamp(p.vy / 16, -1, 1) * 5.0` deg | Zeroed softly in `apex` for weightless hang-time |
| **Turn-around pop** | When `p.facingRight` changes while grounded running | One-shot scale impulse `(playerScaleX = 0.84, playerScaleY = 1.08)` |
| **Jump / Superhop stretch** | `'jump'` → `(0.86, 1.16)`; `'superhop'` → `(0.80, 1.24)` | Existing `GameScene` damping `1 - Math.exp(-14 * rawDt)` toward `(1, 1)` |
| **Landing squash** | `'land'` → `(1 + 0.18 * intensity, 1 - 0.16 * intensity)` | Decays smoothly over `~0.14 s` |
| **Bump impulse** | `'bump'` / direct `'knock'` → `(1.08, 0.94)` | Crisp subtle punch matching shoulder-shove sprite |
| **Hurt recoil squash** | `'hurt'` → `(1.12, 0.90)` | Paired with micro-camera-shake (`≤ 0.10u`) and `0.34 s` wince pose |

Keep aura overlays (`shield`, `jump`, `speed`) anchored to `(p.x + AURA_OFFSET_X, -(p.y + AURA_OFFSET_Y))` and **un-squashed** so circular glows never warp during jumps.

---

## 7. Sprite-Sheet Generation Craft Notes (`hero-art-l1` & `hero-art-l2`)

### 7.1 Canonical Character & Style Anchors

Always pass **both** the canonical character image and the level style anchor as references on every generation call:
- **Level 1 (`hero-art-l1`, output `public/art/`):**
  - Character ref: `public/art/run_000.png` + `public/art/jump_stationary_000.png` (boy with tousled brown hair, red/cream/teal propeller beanie with yellow blades, teal-and-white striped tee, olive-green cuffed shorts, white crew socks, coral-red lace-up sneakers with white rubber toe caps).
  - Style anchor: `tools/art-style-anchor.png`.
- **Level 2 (`hero-art-l2`, output `public/art/level2/`):**
  - Character ref: `public/art/level2/run_000.png` (boy with tousled brown hair, woven straw hat with coral-red ribbon band, cream/pale-yellow open Aloha shirt with coral hibiscus & muted sage palm motifs, pink/white/yellow plumeria flower lei, khaki cargo shorts with brown leather belt, **brown wristwatch locked ONLY on the RIGHT wrist** — never jumping wrists!, brown leather gladiator sandals).
  - Style anchor: `tools/art-style-anchor-level2.png`.
  - **Explicit negative prompt constraint:** *No extra trailing flower garlands, no floating detached lei ribbons behind the back (defect observed on old `run_005`), no second wristwatch, no neon lime leaves.*

### 7.2 Uniform Multi-Pose Chroma Grids (6 Calls per Hero)

Generating standalone frames one-by-one causes head-size drift, line-weight jitter, and costume drift (exactly what broke L2 `run_000..005`). Instead, generate clean **uniform grids** with generous flat-chroma gutters between cells so one diffusion pass locks proportions and style:

1. **Grid 1 (`3×2`) — Run Half-Cycle A:** `hero_run_00..05` (Right-leg near/bright lead: Contact → Down → Passing → Push-off → Flight → Reach).
2. **Grid 2 (`3×2`) — Run Half-Cycle B:** `hero_run_06..11` (pass **Grid 1** as reference! Explicitly swap foreground/background leg brightness & arm sides: Left-leg far/shaded lead: Contact → Down → Passing → Push-off → Flight → Reach).
3. **Grid 3 (`2×2`) — Idle:** `hero_idle_0..3` (neutral, inhale, blink, exhale).
4. **Grid 4 (`3×2`) — Jump + Apex:** `hero_jump_0..2` + `hero_apex_0..1` (leave cell 6 blank solid chroma).
5. **Grid 5 (`3×2`) — Fall + Land:** `hero_fall_0..2` + `hero_land_0..1` (leave cell 6 blank solid chroma).
6. **Grid 6 (`3×2`) — Reactions:** `hero_bump_0..1` + `hero_hurt_0..1` + `hero_tumble_0..1`.

### 7.3 Chroma-Key Choice (Protecting Outfit Hues)

| Level | Hero Palette Risk Areas | Recommended Flat Chroma BG | `art_utils.py` Args |
| --- | --- | --- | --- |
| **Level 1** | Red/coral sneakers & cap, cream/yellow propeller, teal shirt & brim, **olive-green shorts** | **Pure Neon Magenta `#FF00FF`** | `key_color="magenta", interior_holes=True` (zero magenta/pink on L1 hero; olive shorts stay untouched) |
| **Level 2** | **Pink/magenta plumeria lei**, coral hibiscus, yellow shirt/hat, khaki shorts, **muted sage-green palm leaves** | **Pure Neon Green `#00FF00`** | `key_color="green", interior_holes=True` (protects pink plumeria flowers completely; muted sage leaves fall well below `g - max(r, b) > 45` & `g > 115`!) |

Use `interior_holes=True` in [`remove_chroma_bg`](file:///home/antigravity/flpymonkey/wave-world/tools/art_utils.py#L133-L241) so enclosed background triangles between swinging arms, legs, and straps key cleanly, and visually inspect zoomed rims for zero neon green/magenta spill.

### 7.4 Exact Cell Normalization & Baseline Registration

1. Slice the grid into equal cells with a conservative inset margin (`2–4%`) so neighboring outstretched hands/feet never bleed across cell boundaries.
2. Run `remove_chroma_bg(...)` and drop any tiny disconnected stray debris specks (`area < 0.5%` of main silhouette, unless intentional detached prop).
3. Compute a **single shared scale factor `s`** per hero across all 32 poses using the **median torso-to-head vertical height** (never normalize each pose independently to its own full bounding box — that shrinks flight/jump arms and enlarges crouches!).
4. Align horizontally by **head/upper-torso centroid** (`top 45%` of opaque mask) onto `x = 230` (never full-body bbox center, which shifts whenever a leg swings wide!).
5. Place vertically so `bot_gap = 511 - y_bottom` matches the blueprint table (`14–30 px` smooth sinusoidal bob across `hero_run_00..11`; `20 px` for `idle`/`land_1`; `16 px` crouch `land_0`; `22–30 px` airborne/tumble).
6. Paste onto exact `460×512` transparent canvas (`border_max_a == 0`), optimize palette/compression preserving crisp alpha (`RGBA` or `P` with transparency), and **immediately run `tools/verify_hero_anim.py <art_dir> --sheet <debug.png>`** before finalizing!

### 7.5 Legacy Fallback Sync Mapping (21 Files)

Copy the exact finalized PNG bytes (via `shutil.copy2` so RGBA parity is `max_abs_diff == 0`) so existing `level.json`/`level2.json` fallback clips stay valid throughout staged rollouts:

| Legacy File | Exact Source Frame |
| --- | --- |
| `jump_stationary_000.png` | `hero_idle_0.png` |
| `jump_stationary_008.png` | `hero_jump_1.png` |
| `jump_stationary_009.png` | `hero_fall_1.png` |
| `run_000.png .. run_011.png` | `hero_run_00.png .. hero_run_11.png` |
| `run_012.png .. run_017.png` | `hero_run_00.png .. hero_run_05.png` |

---

## 8. Quantitative QA Tolerances (`tools/verify_hero_anim.py`)

Run after exporting sprites for each level:

```bash
/home/antigravity/sources/.venv/bin/python tools/verify_hero_anim.py public/art --sheet scratch/hero_l1_sheet.png
/home/antigravity/sources/.venv/bin/python tools/verify_hero_anim.py public/art/level2 --sheet scratch/hero_l2_sheet.png
```

| Check | Scope | Pass Tolerance | Failure Caught |
| --- | --- | --- | --- |
| **Presence & format** | All **53 files** (`32` `hero_*` + `21` legacy) | Exists, readable PNG, mode `RGBA` or `P` with transparency, `0.01 ≤ opaque_frac ≤ 0.995` | Missing/corrupt/opaque-BG sprites |
| **Canvas size** | All 53 files | Exact `460×512` px | Mis-cropped/scaled frames |
| **Edge clipping** | All 53 files | `border_max_a == 0` on all 4 edges | Cropped hats, shoes, or hands |
| **Chroma rim halos** | All 53 files | `0` semi-transparent/2px-rim pixels with neon green (`g - max(r,b) > 95 & g > 170`) or neon magenta (`min(r,b) - g > 95 & r > 170 & b > 170`) | Keying fringe (protects teal/coral/olive art interiors) |
| **Head/hat width consistency** | `hero_run_00..11` | Top-30% opaque-height horizontal span `max / min ≤ 1.12` | Scale drift & stray billowing props (catches L2 `run_005` `1.284`!) |
| **Horizontal centroid stability** | `hero_run_00..11` | `std(cx) ≤ 10.0 px`, max adjacent `|Δcx| ≤ 22.0 px` | Left/right body teleporting |
| **Smooth vertical bob** | `hero_run_00..11` | `bot_gap` range `≤ 24 px`, max adjacent `|Δbot_gap| ≤ 14 px` | Vertical pop/drop frames |
| **Cyclic wrap continuity** | `hero_run_11 → hero_run_00` | `|Δcx| ≤ max(2.0 × median_adj_Δcx, 10.0 px)` AND `|Δbot_gap| ≤ max(2.0 × median_adj_Δgap, 10.0 px)` | Loop hitch/snap between stride end & start |
| **Distinct L vs R half-cycles** | `hero_run_i` vs `hero_run_{i+6}` (`i=0..5`, centroid+bottom aligned) | Mean lower-body (bottom 45%) silhouette IoU diff `≥ 0.10` **AND** mean lower-body RGB diff `≥ 15.0`, with zero pairs having both `lower_iou_diff < 0.02` & `lower_rgb_diff < 8.0` | Byte-identical clones (L2 `0.000`) & slightly shifted clones (L1 `~0.02` aligned) |
| **Legacy sync parity** | 21 legacy files | Exact RGBA pixel match (`max_abs_diff == 0`) vs mapped `hero_*` source | Stale/unsynced fallback assets |

When `--sheet <out.png>` is supplied, the validator writes a two-section **dark-checkerboard** contact sheet (top: 12-frame `hero_run_00..11` with horizontal head-top & foot-baseline guides and centerlines; bottom: all 8 other states grouped & labeled) **even when checks fail**, so visual debugging works immediately.
