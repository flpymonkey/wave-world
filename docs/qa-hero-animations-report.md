# QA Audit: WaveWorld 9-State Hero Animation Overhaul

**Auditor:** `anim-critic-v3` (Round 3 final independent read-only re-audit; Round 2 by `anim-critic-v2`; Round 1 by `anim-critic`)  
**Repo:** `/home/antigravity/flpymonkey/wave-world` (`main`)  
**Round 3 Verdict:** **`PASS`** *(requires `>= 4/5` across all 4 pillars — **4 of 4 pass**; all Round 1 & Round 2 blockers resolved)*

| Pillar | R1 | R2 | R3 | Status | Round 3 Summary |
| --- | :---: | :---: | :---: | :---: | --- |
| (a) Run Cycle Smoothness & 2-Step Alternation | 3 / 5 | 3 / 5 | **4 / 5** | **Pass** | Hardened cyclic validator (`for i in range(12)` + `(i+1)%12`) passes **both** L1 & L2 with `0` warnings / `0` errors. L2 `r05` & `r08` 3-leg artifacts replaced with clean 2-leg poses; L2 `r11 → r00` duplicate wrap eliminated (`0.057 → 0.319`); zero duplicate pairs anywhere across L2 `r00..r11`. Minor non-blocking polish: L2 `r03..07` collar-tucked lei / unshaded front leg vs `r08..02` chest lei / dark far-leg shading, and faint mottled patch on `r07`. |
| (b) Jump → Apex → Fall → Land Continuity | 3 / 5 | 4 / 5 | **4 / 5** | **Pass** | Verified unchanged from R2 (`hero_fall` `repeat: 0`, `fall` lean `0°`, `landOffsetY` ground-pinned squash, smooth L2 `top_y` cascade `35→58→84→109→128px`, no ribbon tails), plus `hero_land_1.png` stray green collar speck cleaned. |
| (c) Bump / Hurt / Tumble Expressiveness | 3 / 5 | 4 / 5 | **4 / 5** | **Pass** | Verified unchanged from R2 (`alpha: 0.95` hurt visibility + `#ffb4a2` flash, L1 `tumble_1` splayed hands, L2 `bump_0→1` `2px` & `tumble_0→1` `5px` head pops, all tiles green on `sheet-hero-l2-final.png`). Optional polish: post-hurt immunity alpha blinking. |
| (d) L1 & L2 Character Model Consistency | 4 / 5 | 4 / 5 | **4 / 5** | **Pass** | All 32/32 dedicated frames per level + `21/21` SHA-256 byte-exact legacy sync (`53/53 ok`), `0` neon rims/clipping, **strictly 2 legs / 2 sandals / 2 arms** & left-wrist-only watch across all 12 L2 run frames, `hero_land_1.png` green speck cleaned. Minor non-blocking notes: `r03..07` tucked lei vs `r08..02` chest lei, `r07` forearm/calf smudge, `land_1` single 1px `a=22` dust pixel. |

---

## Round 3 Final Audit

### 1. Hardened Cyclic Validator (`tools/verify_hero_anim.py`)

Confirmed blind spot closed at `tools/verify_hero_anim.py:271-273,298,341`:
- `adj_raw_iou_diffs` now loops `for i in range(12):` with `fb = frames[(i + 1) % 12]`, checking and reporting the wrap seam `run_11 -> run_00` alongside `00->01` .. `10->11`.

Executed with `/home/antigravity/sources/.venv/bin/python`:
- `tools/verify_hero_anim.py public/art` → exit **`0` (`PASS`)**, `0` warnings, `0` errors
- `tools/verify_hero_anim.py public/art/level2` → exit **`0` (`PASS`)**, `0` warnings, `0` errors

| Metric | Limit / Gate | L1 (`public/art`) | L2 (`public/art/level2`) |
| --- | --- | --- | --- |
| Dedicated `hero_*` / Legacy synced / Total | `32 / 21 / 53` | `32/32` \| `21/21` \| **`53/53 ok`** | `32/32` \| `21/21` \| **`53/53 ok`** |
| `LEGACY_SYNC_MAP` SHA-256 byte-exact | `21 / 21` | **`21/21`** | **`21/21`** *(incl. `run_005==run_017==c9a90bb947e6`, `run_008==7cb6cffb2648`, `run_011==50ab9b1a2d01`)* |
| `head_w` (top 30%) | ratio `<= 1.12` | `181..199px` (**`1.099`**) | `177..193px` (**`1.090`**) |
| Centroid `cx` std / range / `bcx_range` / `max_adj` | `std <= 10.0`, `adj <= 22.0` | `0.21` / `0.6` / `19.5` / `0.5px` | `0.32` / `0.8` / `27.0` / `0.7px` |
| `bot_gap` bob / range / `max_adj` | `range <= 24`, `adj <= 14` | `14..28px` (`range=14`, `max_adj=6`) | `14..28px` (`range=14`, `max_adj=10`) |
| `top_y` bob range / `max_adj_dtop` | `range <= 36`, `adj <= 22` | `24px` / `13px` (`run_02 -> run_03`) | `18px` / `18px` (`run_02 -> run_03`) |
| `min_adj_raw_iou_diff` *(cyclic `00..11`)* | fail `< 0.15`, warn `< 0.20` | **`0.202`** (`run_08 -> run_09`) | **`0.265`** (`run_10 -> run_11`) |
| `10 -> 11` / `11 -> 00` raw IoU diff | fail `< 0.15`, warn `< 0.20` | `0.3347` / **`0.3746`** | **`0.2654`** *(aligned `0.2595`)* / **`0.3192`** *(aligned `dy=+2`: `0.3174`)* |
| Wrap `11 -> 00` `\|dcx\|` / `\|dgap\|` | `<= 10.0 / 12.0` (L1), `10.0 / 10.0` (L2) | `0.1px` / `4px` | `0.4px` / `4px` |
| L/R half-cycle mean lower IoU diff | `>= 0.10` | **`0.467`** (min `0.195` on `00 vs 06`) | **`0.428`** (min `0.333` on `05 vs 11`) |
| L/R half-cycle mean lower RGB diff | `>= 15.0` | **`82.4`** (min `63.9` on `00 vs 06`) | **`66.0`** (min `60.0` on `05 vs 11`) |
| Warnings / Errors | `0 / 0` | **`0 / 0`** | **`0 / 0`** |

**Validator L/R pair breakdown (Round 3):**
- **L1 (`public/art`):** `00v06` `0.142 / 0.195 / 63.9`, `01v07` `0.443 / 0.558 / 86.5`, `02v08` `0.440 / 0.516 / 88.1`, `03v09` `0.335 / 0.507 / 88.1`, `04v10` `0.401 / 0.561 / 88.1`, `05v11` `0.271 / 0.468 / 79.7` (all `OK`).
- **L2 (`public/art/level2`):** `00v06` `0.339 / 0.373 / 62.7`, `01v07` `0.321 / 0.398 / 63.9`, `02v08` `0.321 / 0.476 / 70.1`, `03v09` `0.418 / 0.496 / 70.2`, `04v10` `0.334 / 0.490 / 68.8`, `05v11` `0.260 / 0.333 / 60.0` (all `OK`).

**All-pairs L2 duplicate scan (`hero_run_00..11`, all 66 `i < j` pairs):** `0` pairs below `raw_iou_diff = 0.20` (no duplicate adjacent or non-adjacent frames).

*(Minor validator note: `adj_dtop` at line 266 still loops `range(11)` without explicitly gating `wrap_dtop`; actual wrap `|dtop|` is `4px` on L1 (`70->66`) and `2px` on L2 (`44->42`), both well under `22px`.)*

### 2. Full-Resolution Visual & Anatomy Audit (`public/art/level2/`)

Inspected **all 12 L2 run frames (`hero_run_00..11`)**, `hero_land_1.png`, final contact sheet `scratch/hero-art-l2-fix/sheet-hero-l2-final.png` (`15:17:50 UTC`, post-fix), and refreshed live strip `scratch/hero-anim-qa/live-l2-run-strip.png` (`15:25:52 UTC`, post-fix) at full resolution via `view_file`:

- **`hero_run_05.png` (regenerated, `top=42, gap=22, w=324, h=448, hw=193, cx=222.2`):** **Strictly 2 legs, 2 sandals, 2 arms.** Bare clenched near (R) fist forward, shaded far (L) arm bent back with **watch on left wrist only**, bent-knee L-lead descent bridging `r04 → r06`. Single alpha island (`[61576]`), zero ribbons, zero halos, zero smudges. *(Uses collar-tucked lei matching `r03/04/06/07`.)*
- **`hero_run_08.png` (regenerated, `top=42, gap=18, w=236, h=452, hw=183, cx=222.4`):** **Strictly 2 legs, 2 sandals, 2 arms.** Bare open near (R) hand swinging back (matching `r09`), clenched far (L) fist forward with **watch on left wrist only**, shaded dark-brown far (L) vertical support leg under body + bright near (R) knee tucked high forward. Single alpha island (`[47840]`), zero ribbons/halos/smudges, full chest lei.
- **`hero_run_11.png` (regenerated, `top=44, gap=22, w=316, h=446, hw=188, cx=221.7`):** **Strictly 2 legs, 2 sandals, 2 arms.** Bare closed near (R) fist back, clenched far (L) fist forward with **watch on left wrist only**, shaded dark-brown far (L) rear bent leg + bright near (R) **clearly bent descending knee** (~100°). Clearly distinct from `hero_run_00.png` (straight heel-strike front leg, open rear hand, extended rear leg; `raw_iou_diff=0.3192`, aligned `dy=+2`: `0.3174`). Single alpha island (`[58799]`), zero ribbons/halos/smudges, full chest lei.
- **`hero_land_1.png` (speck cleaned):** Stray bright-green collar/brim speck confirmed **removed** (`0` strongly green pixels with `g - max(r, b) > 25`; remaining muted sage pixels `(87,99,80)`/`(111,127,102)`/`(149,160,128)` at `y=235..251` belong to the floral shirt's painted palm leaves).
- **Full `hero_run_00..11` sweep:** Confirmed **0** remaining 3-limb / 3-sandal artifacts, **0** duplicate adjacent frames (`raw_iou_diff` spans `0.2654` to `0.5470` cyclically), watch consistently on **left (far) wrist only** (hidden behind torso on `r02`).
- **`sheet-hero-l2-final.png`:** All 32 L2 frames pass with green borders, clean cyan/orange head-top & foot-baseline alignment, clean `r10 → r11 → r00` progression, and intact `idle`/`jump`/`apex`/`fall`/`land`/`bump`/`hurt`/`tumble` rows.
- **`live-l2-run-strip.png`:** Confirms the refreshed **2-legged `hero_run_05.png`** rendering cleanly live in-game at `run 6` (`rot=+4.7°`, right after villager bump); `run 1..6` trace `r00→r01→r02→r03→r04→r05` smoothly across the wave crest (`run 7–8` cycle `r02→r03` due to capture timing after the bump). Note that `r08`/`r11` were not captured in this 8-frame live window and were verified via full-res PNGs, contact sheet, and validator metrics.

### 3. Remaining Minor Non-Blocking Notes (Optional Future Polish)

- **L2 `r03..r07` lei & far-leg shading style split:** `r03..r07` display the collar-tucked lei and an unshaded bright front leg, whereas `r00..r02` and `r08..r11` show the full drooping chest lei and dark-shaded far (L) leg. Clean in-game at sprite scale; harmonizing both into a single convention would push Pillars (a) and (d) toward `5/5`.
- **L2 `hero_run_07.png` faint repaint patch:** Slight pale/mottled smudge remains on the front forearm and inner rear calf at full resolution (unobtrusive in-game).
- **L2 `hero_land_1.png` stray dust pixel:** Single isolated 1px low-alpha pixel at `(335, 153)` (`rgba=(24,19,11,22)`), invisible in gameplay.
- **L1 minor notes (carried from R2):** `r08→r09` sits just above the warn floor (`0.202`); `00 vs 06` shares a close leg silhouette (`full_iou_diff=0.142`, cleanly separated by shading/arms, RGB diff `63.9`); `fall_1` grin/belly flash reads fine under `repeat: 0`; `tumble_0/1` share static head/legs while rotating; propeller stays static.
- **Post-hurt immunity alpha / validator / wave seam (carried from R2):** Post-hurt cooldown returns to static `alpha=0.3` after `0.34s` (blinking `0.45 ↔ 0.85` would read better); `verify_hero_anim.py` `adj_dtop` checks `range(11)` (actual wrap `|dtop|` is `4px` L1 / `2px` L2); L2 `wave_2_*` background strip shows a subtle vertical seam (out of scope).

---

## Round 2 Re-Audit (History)


### 1. Automated Verification (`tools/verify_hero_anim.py`)

Executed with `/home/antigravity/sources/.venv/bin/python`:
- `tools/verify_hero_anim.py public/art` → exit **`0` (`PASS`)**, `0` warnings, `0` errors
- `tools/verify_hero_anim.py public/art/level2` → exit **`0` (`PASS`)**, `0` warnings, `0` errors *(note wrap blind spot below)*

| Metric | Limit / Gate | L1 (`public/art`) | L2 (`public/art/level2`) |
| --- | --- | --- | --- |
| Dedicated `hero_*` / Legacy synced / Total | `32 / 21 / 53` | `32/32` \| `21/21` \| **`53/53 ok`** | `32/32` \| `21/21` \| **`53/53 ok`** |
| `head_w` (top 30%) | ratio `<= 1.12` | `181..199px` (**`1.099`**) | `177..192px` (**`1.085`**) |
| Centroid `cx` std / range / `bcx_range` / `max_adj` | `std <= 10.0`, `adj <= 22.0` | `0.21` / `0.6` / `19.5` / `0.5px` | `0.29` / `0.9` / `27.0` / `0.7px` |
| `bot_gap` bob / range / `max_adj` | `range <= 24`, `adj <= 14` | `14..28px` (`range=14`, `max_adj=6`) | `14..28px` (`range=14`, `max_adj=10`) |
| `top_y` bob range / `max_adj_dtop` | `range <= 36`, `adj <= 22` | `24px` / `13px` (`run_02 → run_03`) | `18px` / `18px` (`run_02 → run_03`) |
| `min_adj_raw_iou_diff` *(script checks `00..10` only!)* | fail `< 0.15`, warn `< 0.20` | **`0.202`** (`run_08 → run_09`) | **`0.239`** (`run_07 → run_08`) |
| Wrap `11 → 00` `\|dcx\|` / `\|dgap\|` | `<= 10.0 / 12.0` (L1), `10.0 / 10.0` (L2) | `0.1px` / `4px` | `0.5px` / `4px` |
| **Wrap `11 → 00` raw IoU diff *(manual audit)*** | *(not gated in script!)* | **`0.375`** *(OK)* | **`0.0571`** *(**FAIL** — `0.0348` at `dy=+2px`!)* |
| L/R half-cycle mean lower IoU diff | `>= 0.10` | **`0.467`** (min `0.195` on `00 vs 06`) | **`0.488`** (min `0.373` on `00 vs 06`) |
| L/R half-cycle mean lower RGB diff | `>= 15.0` | **`82.4`** (min `63.9` on `00 vs 06`) | **`70.5`** (min `62.7` on `00 vs 06`) |
| Warnings / Errors | `0 / 0` | `0 / 0` | `0 / 0` *(masks `11→00` duplicate)* |

**Validator L/R pair breakdown:**
- **L1 (`public/art`):** `00v06` `0.142 / 0.195 / 63.9`, `01v07` `0.443 / 0.558 / 86.5`, `02v08` `0.440 / 0.516 / 88.1`, `03v09` `0.335 / 0.507 / 88.1`, `04v10` `0.401 / 0.561 / 88.1`, `05v11` `0.271 / 0.468 / 79.7` (all `OK`).
- **L2 (`public/art/level2`):** `00v06` `0.339 / 0.373 / 62.7`, `01v07` `0.321 / 0.398 / 63.9`, `02v08` `0.408 / 0.620 / 81.6`, `03v09` `0.418 / 0.496 / 70.2`, `04v10` `0.334 / 0.490 / 68.8`, `05v11` `0.397 / 0.550 / 75.5` (all `OK`).

> **Hardened validator blind spot (`tools/verify_hero_anim.py:271`):** `adj_raw_iou_diffs` loops `for i in range(11):`, checking `00→01` through `10→11` and **skipping the wrap edge `11→00`**. Had it used `range(12)` with `(i + 1) % 12`, L2 would have failed with `MIN_ADJ_RAW_IOU_DIFF=0.057 < 0.15 (run_11 -> run_00)`.

### 2. Code Fixes Verified

| File | Check | Result |
| --- | --- | --- |
| `src/view/heroAnims.ts:82-86` | `hero_fall` `repeat: 0` | **Verified** — `['hero_fall_0', 'hero_fall_1', 'hero_fall_2']`, `frameRate: 10`, `repeat: 0` (holds `fall_2` brace into touchdown). |
| `src/view/PlayerAnimator.ts:229-230` | `fall` lean `0°` | **Verified** — `else if (nextState === 'fall') { targetLeanDeg = 0; }` (removes backward tilt opposing `fall_2`). |
| `src/view/PlayerAnimator.ts:270` | Hurt visibility | **Verified** — `alpha: player.hurtAnimTimer > 0 ? 0.95 : player.alpha`. Crisp hero + coral `#ffb4a2` flash on both live strips; drops back to static `player.alpha` (`0.3`) after `0.34s` immunity clip ends. |
| `src/view/GameScene.ts:1307-1311` | `landOffsetY` ground-compensated squash | **Verified** — `out.state === 'land' && p.grounded && out.scaleY < 1 ? 0.5 * this.playerBaseH * (1 - out.scaleY) : 0`, applied as `sprite.setPosition(p.x, -p.y + landOffsetY)` (correct Phaser +Y-down sign, pins sprite bottom during landing compression). |

### 3. Visual & Quantitative Evidence Reviewed

- **Final contact sheets:** `hero-art-l1-fix/sheet-hero-l1-final.png`, `hero-art-l2-fix/sheet-hero-l2-final.png`
- **All 6 refreshed live strips (`hero-anim-qa/`):** `live-l1-run-strip.png`, `live-l1-jump-arc-strip.png`, `live-l1-reactions-strip.png`, `live-l2-run-strip.png`, `live-l2-jump-arc-strip.png`, `live-l2-reactions-strip.png`
- **Full-res PNGs inspected:**
  - L1: `hero_run_00..11` (all 12), `hero_fall_0..2`, `hero_bump_0..1`, `hero_hurt_0..1`, `hero_tumble_0..1`
  - L2: `hero_run_00..11` (all 12), `hero_fall_0..2`, `hero_land_0..1`, `hero_bump_0..1`, `hero_hurt_0..1`, `hero_tumble_0..1`

### 4. Round 2 Pillar-by-Pillar Findings

#### (a) Run Cycle Smoothness & 2-Step Alternation — **3 / 5 (`Needs Fix`)**

**L1 (`public/art`) — Improved to strong pass-level quality:**
- **96px head-pop completely resolved:** `top_y` spans `58..82px` (`top_range=24px`, `max_adj_dtop=13px`), `centroid cx` locked (`std=0.21px`), and `bot_gap` traces an exact double sinusoidal arc (`22, 28, 22, 16, 14, 18 | 22, 28, 22, 16, 14, 18`).
- **True 6/6 half-cycle alternation:** `00..05` are all R-lead (near/R leg bright forward, far/L leg shaded back; L arm forward, R arm back); `06..11` are all L-lead (far/L leg shaded forward, near/R leg bright back; R arm forward, L arm back, with `11` smoothly crossing back into `00`). Confirmed clean in `live-l1-run-strip.png` (`00→01→02→03→05→06→07→08` at `ts=1.22` speed boost).
- *Minor L1 notes:* `08→09` sits right above the warn floor (`min_adj_raw_iou_diff=0.202`, `0.164` shifted `-4y`), `03 vs 05` raw diff is `0.189`, and `00 vs 06` shares a close leg silhouette (`full_iou_diff=0.142`, differentiated cleanly by limb shading/arms, RGB diff `63.9`).

**L2 (`public/art/level2`) — Vertical pops fixed, blocked by wrap duplicate & shading mismatch:**
- **Resolved from R1:** `r04`/`r10` vertical drops eliminated (`top_range=18px`, `max_adj_dtop=18px`), `bot_gap` narrowed to `14..28px` (`max_adj=10px`), and `r09`'s open waving palm is now a closed fist.
- **[HIGH / BLOCKER] `hero_run_11 → hero_run_00` near-exact duplicate frame:**
  - `public/art/level2/hero_run_11.png` (`top=42, gap=22, h=448, w=298`) and `hero_run_00.png` (`top=42, gap=18, h=452, w=299`) depict the **exact same pose, face, hat, shirt petals, watch, hands, and stride**, separated only by a ~2px vertical offset (`raw_iou_diff = 0.0571`, `rgb_diff = 22.12`; shifted `dy=+2px`: **`iou_diff = 0.0348`, `rgb_diff = 16.90`**).
  - At 16 fps, this produces a visible **2-frame freeze/stutter** on every loop wrap.
- **[MEDIUM] Far-leg depth shading inconsistency across `r03..07` vs `r08` + `r07` repaint smudges:**
  - Full-res sleeve check confirms `r03..07` have the near (R) floral sleeve going forward into the bright foreground fist and the far (L) arm shaded dark going back (with watch), which corresponds to an L-lead stride — yet **the forward leg on `r03..07` stays bright/unshaded** (visually blending into R-lead strides `r00..01`). By contrast, `r08` suddenly shades the forward leg dark (with arms already flipped back to R-back/L-fwd), and `r09..11` shade the rear leg dark.
  - `hero_run_07.png` also displays visible **grainy/smudged repaint patches** on the front forearm and inner rear calf.
- *(Harness note: in `live-l2-run-strip.png`, `run 4 (03) → run 5 (07)` and `run 7 (09) → run 8 (05)` reflect capture timing around the villager bump rather than a `PlayerAnimator` jump — note the villager launched mid-air in `run 6–7`.)*

#### (b) Jump → Apex → Fall → Land Continuity — **4 / 5 (`Pass`)**

- `hero_fall` is now `repeat: 0`, holding `fall_2`'s forward brace cleanly into `land_0` on both levels instead of looping through conflicting poses every `0.3s`.
- `PlayerAnimator.ts:229-230` zeros `fall` lean (`0°`), so backward tilt no longer fights `fall_2`.
- `GameScene.ts:1307-1311` compensates `land` squash with `landOffsetY` so feet stay pinned on impact.
- L2 `hero_fall_0.png` upgraded from `w=211` (arms pinned down) to `w=314` (arms raised smiling), `fall_1` drops phantom hat ribbon tails, and `top_y` descends smoothly across `apex_1 (35) → fall_0 (58) → fall_1 (84) → fall_2 (109) → land_0 (128)` (`+23, +26, +25, +19px`).
- *Minor low notes:* L1 `fall_1` still jumps briefly to a wide grin with exposed belly between `fall_0` and `fall_2` (reads acceptably as one-shot *whee! → brace!* now that `repeat: 0` is set); live jump-arc strips still capture entry frame `0` (`idx=1`) of each air state (`jump_0`, `apex_0`, `fall_0`, `land_0`).

#### (c) Bump / Hurt / Tumble Expressiveness — **4 / 5 (`Pass`)**

- **Hurt visibility fixed in live gameplay:** Both `live-l1-reactions-strip.png` (`hurt` over stone house/spiked boulder) and `live-l2-reactions-strip.png` (`hurt` over palm fronds/rocks/spikes) render clearly at `alpha = 0.95` with unmistakable `#ffb4a2` coral flash tint and expressive `> <` grimace.
- **L1 `hero_tumble_1.png` fixed:** Both hands cleanly redrawn as open splayed panic hands matching `tumble_0` (zero pointing index fingers).
- **L2 head pops fixed:** `bump_0 → 1` dropped from `27px → 2px` (`top=70 → 68`); `tumble_0 → 1` dropped from `30px → 5px` (`top=86 → 81`).
- *Minor low notes:* After `hurtAnimTimer` (`0.34s`) finishes, `alpha` returns to static `0.3` for the rest of the `3.0s` immunity cooldown (blinking `0.45 ↔ 0.85` would read better); L1 `tumble_0` and `tumble_1` share identical `top=63, gap=26, h=423` with near-static head/legs (only left arm swings downward, still lively while rotating at `+34.6°`).

#### (d) L1 & L2 Character Model Consistency — **4 / 5 (`Pass`)**

- Both levels maintain cohesive outlines, outfits, proportions, `460×512` RGBA sizing, `0` neon rims/clipping, and `21/21` legacy sync parity (`53/53` total).
- **L2 wristwatch correction vs R1:** Closer sleeve-origin inspection confirms the wristwatch sits on the **left (far) wrist** on every L2 frame where that wrist is visible (`run_00, 01, 03–11`, `bump_0/1`, `hurt_0/1`, `tumble_0/1`, `fall_0/1`, `land_0/1`; hidden behind torso on `run_02` and behind knee on `fall_2`).
- **L2 `fall_1` phantom hat ribbon tails:** Confirmed removed.
- *Minor polish notes:* Faint grainy smudges on L2 `hero_run_07.png` (front forearm/rear calf); tiny stray green speck behind neck/left ear on L2 `hero_land_1.png`; L2 `idle/jump/apex` vertical fill (`top=21..44`) slightly taller than L1 (`top=31..90`); L1 propeller stays static.
- *Incidental (out of scope):* L2 foreground sand/foam wave strip (`wave_2_*`) still shows a subtle vertical tiling seam near the left edge of `live-l2-reactions-strip.png` (`idle`, `tumble`) and `live-l2-run-strip.png`.

### 5. Minimal Fix List to Reach `PASS`

- **P0 — Replace L2 `hero_run_11.png` (`public/art/level2/hero_run_11.png` + sync legacy):** Draw a true passing/recovery transition between `run_10` (extended R-lead flight, `top=46, gap=26`) and `run_00` (R-lead contact/stride, `top=42, gap=18`) so `run_11 → run_00` achieves `raw_iou_diff >= 0.22` (currently `0.0571` / `0.0348` aligned).
- **P0 — Close validator wrap blind spot (`tools/verify_hero_anim.py:271`):** Change `for i in range(11):` to `for i in range(12):` with `fb = frames[(i + 1) % 12]` and report `run_11 -> run_00` in `min_adj_raw_iou_diff` so future runs cannot silently pass a duplicate loop seam.
- **P1/P2 — Optional L2 polish (recommended while touching L2 `run`):** Clean the grainy repaint smudges on `hero_run_07.png` (front forearm/rear calf) and stray green collar speck on `hero_land_1.png`; consider adding consistent dark far-leg shading across L2 `run_03..07` to match `run_08` (and L1 `06..11`). Post-hurt immunity alpha blinking (`0.45 ↔ 0.85` after `hurtAnimTimer`) remains nice-to-have polish.

---

## Round 1 History (Brief Summary)

**Auditor:** `anim-critic` | **Round 1 Verdict:** `NEEDS FIX` (`(a) 3/5`, `(b) 3/5`, `(c) 3/5`, `(d) 4/5`)

| Round 1 Blocker / Item | Round 2 Status |
| --- | --- |
| `[HIGH]` L1 `hero_run_07→08` 96px head pop & 7/5 asymmetric triple flight (`r04/05/06`) | **Resolved** (`top_range=24px`, `max_adj_dtop=13px`, clean 6/6 R/L split) |
| `[MEDIUM]` L2 `r04`/`r10` `±40–43px` drops & `r09` open waving palm | **Resolved** (`top_range=18px`, `gap=14..28px`, closed fist on `r09`) — *new regression/miss found on `r11 → r00` duplicate* |
| `[HIGH]` `hero_fall` `repeat: -1` whip-saw; L2 `fall_0` narrow (`w=211`) & `fall_1` ribbon tails | **Resolved** (`repeat: 0`, `fall_0` `w=314`, ribbon tails removed) |
| `[MEDIUM]` Center-origin squash lifting feet on `land` | **Resolved** (`landOffsetY` in `GameScene.ts:1307-1311`) |
| `[LOW]` Backward lean during `fall` fighting `fall_2` | **Resolved** (`targetLeanDeg = 0` in `PlayerAnimator.ts:229-230`) |
| `[HIGH]` `alpha = 0.3` hiding hero during `hurt` clip & `#ffb4a2` flash | **Resolved** (`alpha: 0.95` while `hurtAnimTimer > 0` in `PlayerAnimator.ts:270`) |
| `[MEDIUM]` L1 `hero_tumble_1.png` pointing-index-finger hands | **Resolved** (both hands splayed open) |
| `[LOW]` L2 `bump_0→1` (`27px`) & `tumble_0→1` (`30px`) head pops | **Resolved** (`2px` and `5px` respectively) |
| `[P2]` Harden `tools/verify_hero_anim.py` for `top_y` & `adj_raw_iou_diff` | **Partially resolved** (`top_y` & `00..10` added; **`11→00` wrap still skipped at line 271**) |
