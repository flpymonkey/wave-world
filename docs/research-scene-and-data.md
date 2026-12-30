# WaveWorld Shipped Scene & Extracted Data Audit (`level1.json`, `meta.json`, `animations.json`, `gameV8_Data`)

Source artifacts audited:
- `/home/antigravity/sources/extracted/level1.json` (7.39 MB, produced by [`tools/extract.py`](file:///home/antigravity/flpymonkey/wave-world/tools/extract.py) from `gameV8_Data/level1`, Unity `5.5.0f3`)
- `/home/antigravity/sources/extracted/meta.json`
- `/home/antigravity/sources/extracted/animations.json`
- `/home/antigravity/sources/WaveWorld/gameV8_Data/` (`level0`, `level1`, `globalgamemanagers`, `sharedassets0.assets`, `sharedassets1.assets`, `*.resource`)
- Cross-checked defaults against [`docs/shipped-src/`](file:///home/antigravity/flpymonkey/wave-world/docs/shipped-src/) (commit `5cec35e44a6d361f852a6e801a437a45211158a2`)

> **Precedence rule:** Shipped serialized values in `level1.json` override C# script field defaults whenever they differ. All divergences are flagged below.

---

## 1. Global Scene Metadata & Physics2D Settings

| Field | Value | Source |
|---|---|---|
| Total GameObjects in `level1.json` | **1,622** | `level1.json` |
| Active GameObjects | **1,622** (`active: true`) | `level1.json` |
| Inactive GameObjects | **0** (hidden objects use `SpriteRenderer.m_Enabled = false`) | `level1.json` |
| Scenes in build (`BuildSettings.scenes`) | `0: Assets/menuScene.unity`, `1: Assets/main.unity` | `globalgamemanagers` |
| `gravity` | `{ x: 0.0, y: -9.8100004196167 }` | `meta.json` |
| Main Camera `orthographic` / `orthographicSize` | `true` / **`10.584189414978027`** | `meta.json`, `level1.json` |
| Main Camera world pos / scale | `(-15.415041, 6.830000, -10.0)` / `(2.5, 5.033112, 2.5)` | `level1.json` |
| Main Camera `m_BackGroundColor` | `(0.192, 0.302, 0.475, 0.0)` (`#314D79`) | `level1.json` |
| Main Camera clip planes / depth | near `0.3`, far `1000.0`, depth `-1.0` | `level1.json` |
| Custom tags (`meta.json` `tags`) | `["hazard"]` (maps to Unity tag id `20000`) | `meta.json`, `TagManager` |
| `m_SortingLayers` | `[{ name: "Default", uniqueID: 0 }]` (all 1,608 SpriteRenderers) | `TagManager` |

### Tags Used in `level1.json`

| `tag` ID | Unity Tag Name | Count | Notes |
|---:|---|---:|---|
| `0` | Untagged | 1,579 | Default |
| `5` | MainCamera | 1 | `Main Camera` (`id=1188`) |
| `6` | Player | 1 | `char` (`id=358`) |
| `20000` | `hazard` | **41** | **40 real hazards** + **1 mis-tagged `Canvas`** (`id=1434`, `layer=5`, UI only — must ignore in hazard checks!) |

### Named Layers (`TagManager.layers`) & Usage in `level1.json`

| Layer | Name | GameObject Count | Objects |
|---:|---|---:|---|
| `0` | `Default` | 1,615 | All gameplay, background, wave, prop, and shop objects |
| `1` | `TransparentFX` | 0 | — |
| `2` | `Ignore Raycast` | 0 | — |
| `4` | `Water` | 0 | — |
| `5` | `UI` | 3 | `Canvas` (`id=1434`), `Text` (`id=1377`), `healthBar` (`id=1392`) |
| `8` | `NearBG` | **0** | Unused in `level1` (matrix entry retained) |
| `9` | `Player` | 4 | `char` (`id=358`), `aura` (`id=740`), `aura (1)` (`id=552`), `aura (2)` (`id=1098`) |

### `layerCollisionMatrix` Decoded

All 32 entries are `0xFFFFFFFF` (`4294967295`, collide with everything) **except**:
- **Layer 8 (`NearBG`)**: `4294966783` (`0xFFFFFDFF`) — bit `9` cleared → ignores **Layer 9 (`Player`)**.
- **Layer 9 (`Player`)**: `4294966527` (`0xFFFFFCFF`) — bits `8` and `9` cleared → ignores **Layer 8 (`NearBG`)** and **Layer 9 (`Player`)** (no self-collision between player-layer objects).

---

## 2. Normalized `kind` Counts (All 53 Kinds, Total = 1,622)

Normalization rule: strip trailing ` (\d+)` from `name` (`re.sub(r' \(\d+\)$', '', name)`).

Explicit verification:
- **`wavebit`**: **960** ✓
- **`controller`** (wave controllers): **91** ✓
- **`coin`**: **69** ✓
- **Hazards (`tag === 20000`, excluding `Canvas`)**: **40** ✓ (`spike rock`: 14, `saw`: 12, `shark`: 9, `assasin rock`: 5)

| `kind` | Count | Tag(s) | Layer(s) | Components (excl. `Transform`/`RectTransform`) |
|---|---:|---|---|---|
| `wavebit` | 960 | 0 | 0 | `BoxCollider2D`, `Rigidbody2D`, `SpriteRenderer`, `WaveMotion`, `ignoreCol` |
| `clouds` | 108 | 0 | 0 | `SpriteRenderer` (107 children + 1 empty container `id=220`) |
| `controller` | 91 | 0 | 0 | `Rigidbody2D`, `SpriteRenderer`, `WaveControlScript`, `contMotion` |
| `chicken` | 72 | 0 | 0 | `Animator`, `BoxCollider2D`, `Rigidbody2D`, `SpriteRenderer` (+ 72 stripped scripts) |
| `coin` | 69 | 0 | 0 | `Animation`, `Animator`, `AudioSource`, `Coin`, `PolygonCollider2D`, `SpriteRenderer` |
| `middle mountains` | 56 | 0 | 0 | `SpriteRenderer` |
| `hill` | 54 | 0 | 0 | `SpriteRenderer` |
| `mountains back` | 50 | 0 | 0 | `SpriteRenderer` |
| `back` | 16 | 0 | 0 | `SpriteRenderer` |
| `spike rock` | 14 | 20000 | 0 | `CircleCollider2D`, `Rigidbody2D`, `SpriteRenderer` |
| `saw` | 12 | 20000 | 0 | `Animator`, `BoxCollider2D`, `Rigidbody2D`, `SpriteRenderer` |
| `cloud platform` | 10 | 0 | 0 | `BoxCollider2D`, `PlatformEffector2D`, `Rigidbody2D`, `SpriteRenderer` |
| `CRATE` | 9 | 0 | 0 | `BoxCollider2D`, `Rigidbody2D`, `SpriteRenderer` |
| `shark` | 9 | 20000 | 0 | `Animator`, `BoxCollider2D`, `Rigidbody2D`, `SpriteRenderer` |
| `HOUSE2` | 8 | 0 | 0 | `PolygonCollider2D`, `Rigidbody2D`, `SpriteRenderer`, `activateWhenRender` |
| `tree` | 7 | 0 | 0 | `CapsuleCollider2D`, `EdgeCollider2D`, `Rigidbody2D`, `SpriteRenderer` |
| `speed` | 6 | 0 | 0 | `Animation`, `Animator`, `AudioSource`, `PolygonCollider2D`, `SpeedPowerUp`, `SpriteRenderer` |
| `BARREL` | 5 | 0 | 0 | `BoxCollider2D`, `Rigidbody2D`, `SpriteRenderer` |
| `armAnimation` | 5 | 0 | 0 | `Animator`, `SpriteRenderer` |
| `assasin rock` | 5 | 20000 | 0 | `CircleCollider2D`, `Rigidbody2D`, `SpriteRenderer` |
| `house` | 5 | 0 | 0 | `EdgeCollider2D`, `PolygonCollider2D`, `Rigidbody2D`, `SpriteRenderer`, `activateWhenRender` |
| `shope` | 5 | 0 | 0 | `AudioSource` (×3 on root `shope`), `ShopOptionScript` (×4 children), `ShopScript` (×1 root), `SpriteRenderer` |
| `shield` | 4 | 0 | 0 | `Animation`, `Animator`, `AudioSource`, `PolygonCollider2D`, `ShieldPowerUp`, `SpriteRenderer` |
| `aura` | 3 | 0 | 9 | `SpriteRenderer` |
| `jump` | 3 | 0 | 0 | `Animation`, `Animator`, `AudioSource`, `JumpPowerUp`, `PolygonCollider2D`, `SpriteRenderer` |
| `killcollider` | 3 | 0 | 0 | `CircleCollider2D`, `SpriteRenderer`, `killCol` |
| `toxic cloud` | 3 | 0 | 0 | `SpriteRenderer` |
| `wave large basic 3` | 3 | 0 | 0 | `Animator`, `EdgeCollider2D`, `GameOver`, `Rigidbody2D`, `SpriteRenderer`, `waveXmotion` |
| `joel` | 2 | 0 | 0 | `BoxCollider2D`, `Rigidbody2D`, `SpriteRenderer` |
| `orangePerson` | 2 | 0 | 0 | `BoxCollider2D`, `Rigidbody2D`, `SpriteRenderer` |
| `Canvas` | 1 | **20000** | 5 | `Canvas`, `CanvasScaler`, `GraphicRaycaster` |
| `GroundWaves` | 1 | 0 | 0 | *(container)* |
| `Main Camera` | 1 | 5 | 0 | `AudioListener`, `Camera`, `FlareLayer`, `GUILayer` |
| `MidMounts` | 1 | 0 | 0 | *(container)* |
| `Mountains` | 1 | 0 | 0 | *(container)* |
| `Text` | 1 | 0 | 5 | `CanvasRenderer`, `Text` (initial text `"      - 0"`) |
| `anvil` | 1 | 0 | 0 | `BoxCollider2D`, `Rigidbody2D`, `SpriteRenderer` |
| `background` | 1 | 0 | 0 | *(container)* |
| `barrel` | 1 | 0 | 0 | `BoxCollider2D`, `Rigidbody2D`, `SpriteRenderer` |
| `char` | 1 | 6 | 9 | `Animator`, `BoxCollider2D` (×2), `PhysicsTest`, `Player`, `Rigidbody2D`, `SpriteRenderer` |
| `coins` | 1 | 0 | 0 | *(empty container)* |
| `controllers` | 1 | 0 | 0 | *(container)* |
| `crate` | 1 | 0 | 0 | `BoxCollider2D`, `Rigidbody2D`, `SpriteRenderer` |
| `farback` | 1 | 0 | 0 | *(empty container, `localPos=(0,41,1000)`)* |
| `greenPerson` | 1 | 0 | 0 | `BoxCollider2D`, `Rigidbody2D`, `SpriteRenderer` |
| `greenPurplePerson` | 1 | 0 | 0 | `BoxCollider2D`, `Rigidbody2D`, `SpriteRenderer` |
| `healthBar` | 1 | 0 | 5 | `CanvasRenderer`, `Image` (`sizeDelta 500×20`, `rgba(1,0,0,0.667)`) |
| `hills` | 1 | 0 | 0 | *(container)* |
| `house 2` | 1 | 0 | 0 | `PolygonCollider2D`, `Rigidbody2D`, `SpriteRenderer`, `activateWhenRender` |
| `houseTall` | 1 | 0 | 0 | `EdgeCollider2D`, `PolygonCollider2D`, `Rigidbody2D`, `SpriteRenderer`, `activateWhenRender` |
| `purplePerson` | 1 | 0 | 0 | `BoxCollider2D`, `Rigidbody2D`, `SpriteRenderer` |
| `scripts` | 1 | 0 | 0 | `AudioSource`, `Parallaxing`, `cameraMotion` |
| `snorlax_asleep` | 1 | 0 | 0 | `CapsuleCollider2D`, `Rigidbody2D`, `SpriteRenderer`, `activateWhenRender` |

---

## 3. Player (`char`, `tag === 6`, `id=358`)

- **Parent:** none (`m_Father = 0`)
- **Layer / Tag / Active:** `9` (`Player`) / `6` (`Player`) / `true`
- **World / Local Transform:** `pos = (-15.008000, 2.818100, 0.0)`, `rot = 0°`, `scale = (0.2, 0.2, 0.2)` (exact float `0.20000000298023224`)
- **`Rigidbody2D` (`pathId=3511`):**
  - `m_BodyType = 0` (Dynamic), `m_Simulated = true`, `m_UseAutoMass = false`
  - `m_Mass = 1.0`, `m_GravityScale = 1.0`, `m_LinearDrag = 0.0`, **`m_AngularDrag = 50.0`**
  - `m_Constraints = 0` (rotation **not** frozen!), `m_Material = null`, `m_Interpolate = 0`, `m_SleepingMode = 1`, `m_CollisionDetection = 0`
- **BOTH `BoxCollider2D` components** (density `1.0`, enabled `1`, `m_UsedByEffector = false`, `m_Material = null`):

| Index | `pathId` | `m_IsTrigger` | Role | Local Offset `(x, y)` | Local Size `(w, h)` | World Offset `(x, y)` | World Size `(w, h)` |
|---:|---:|---|---|---|---|---|---|
| `0` | `4827` | `false` | Solid body | `(0.784681, 0.000001)` | `(9.527230, 13.561278)` | **`(0.156936, 0.000000)`** | **`(1.905446, 2.712256)`** |
| `1` | `4828` | `true` | Foot sensor | `(-1.080303, -6.618986)` | `(5.100880, 1.669436)` | **`(-0.216061, -1.323797)`** | **`(1.020176, 0.333887)`** |

- **`SpriteRenderer` (`pathId=6412`):** `m_Enabled = true`, `spriteName = "run_000"`, `spriteSize = [15.02, 16.7]` → **world sprite size `3.004 × 3.340`**, pivot `(0.5, 0.5)`, `m_SortingOrder = 1`, `m_Color = white`, `m_FlipX/Y = false`.
- **`Animator` (`pathId=5826`):** `m_Enabled = true`, `m_Controller = {fileID: 3, pathId: 37}` (`humanAnim` in `sharedassets0.assets`), `m_CullingMode = 0`.
- **`PhysicsTest` (`pathId=9973`):** `ridged -> Rigidbody2D (3511)`.
- **`Player` (`pathId=8186`):**
  - Keys: `up=119 (W)`, `down=115 (S)`, `left=97 (A)`, `right=100 (D)`
  - UI refs: `coinMsg -> Text (8834)`, `healthBar -> Image (8793)`
  - Resolved external sprite/audio refs (`sharedassets1.assets`, `fileID=2`):
    - `jumpSprite` (`163`): `jump_stationary_008`
    - `fallingSprite` (`213`): `jump_stationary_009`
    - `returnSprite` (`214`): `jump_stationary_000`
    - `hurtSound` (`122`): `AudioClip: grunt`

### Child GameObjects of `char` (`m_Children` order `[2357, 2180, 2741]`)

All three start with `active = true`, `layer = 9`, `tag = 0`, `SpriteRenderer.m_Enabled = false`, `m_Color = {r:1, g:1, b:1, a:1}`, `spriteName = "aura"`, `spriteSize = [8.0, 8.0]`, pivot `(0.5, 0.5)`, `m_SortingOrder = 1`. Local offset `(0.6, 0.6, 0)` and local scale `(3, 3, 3)` yield world offset `(+0.12, +0.12)` from `char`, world scale `(0.6, 0.6)`, and **world size `4.8 × 4.8`**.

| Child Index | ID / Name | Transform `pathId` | Power-Up Script Mapping | Runtime Color Set | Initial `m_Enabled` |
|---:|---|---:|---|---|---|
| `0` | `740` / `aura` | `2357` | `ShieldPowerUp.cs` | `Color.cyan` | `false` |
| `1` | `552` / `aura (1)` | `2180` | `JumpPowerUp.cs` | `Color.magenta` | `false` |
| `2` | `1098` / `aura (2)` | `2741` | `SpeedPowerUp.cs` | `Color.yellow` | `false` |

---

## 4. Wave System (`controller`, `wavebit`, `wave large basic 3`)

### Wave Controllers (`controller`, 91 objects, parent `controllers` `id=188`)

**All 91 controllers have identical serialized `WaveControlScript`, `contMotion`, `Rigidbody2D`, and `SpriteRenderer` values:**

| Component / Field | Serialized Value (×91) | C# Script Default | Diff? |
|---|---|---|---|
| `WaveControlScript.waveHeight` | `5` | `5` | — |
| `WaveControlScript.waveWidth` | `5` | `5` | — |
| `WaveControlScript.velocity` | **`10`** | **`3`** | **YES (serialized wins!)** |
| `WaveControlScript.baseHeight` | **`-4.519999980926514`** (`-4.52`) | **`0`** | **YES (serialized wins!)** |
| `contMotion.levelLength` | **`1500`** | **`0`** | **YES (serialized wins!)** |
| `Rigidbody2D` | `m_BodyType=0` (Dynamic), `m_GravityScale=0.0`, `m_Constraints=4` (freezeRotation), `m_Mass=1.0`, `m_LinearDrag=0.0`, `m_AngularDrag=0.05` | — | — |
| `SpriteRenderer` | `m_Enabled=true`, `spriteName="UISprite"`, `spriteSize=[0.16, 0.16]`, `m_SortingOrder=0`, white | — | — |

- World **Y**: `-8.470001220703125` (identical across all 91).
- World **Z**: `0.0` (parent `controllers` at `(24.541, 12.686, 0.0)`).
- World **Scale**: `(5.0, 5.0)`.
- World **X range**: `-3287.4586` (`controller (60)`) to `-34.7000` (spacing varies irregularly; most common gaps: `20` ×15, `7` ×13, `30` ×12, `42` ×8, `62` ×7, `81` ×6).

### Wavebits (`wavebit`, 960 objects, parent `GroundWaves` `id=1025`)

- **`WaveMotion.controls[]`**: **Length 91 on ALL 960 wavebits.** There is only **1 unique set**, referencing **ALL 91 controller GameObject IDs** (0 missing, 0 duplicates).
- **`Rigidbody2D`**: `m_BodyType = 1` (Kinematic), `m_Mass = 1.0`, `m_GravityScale = 1.0`, `m_Constraints = 0`.
- **`BoxCollider2D`**: `m_IsTrigger = false`, `m_Offset = (-0.000015, 0.0)`, `m_Size = (5.0, 15.000002)` (matches `ground 1` sprite size `[5.0, 15.0]`).
- **`SpriteRenderer`**: `m_Enabled = true`, `spriteName = "ground 1"`, `spriteSize = [5.0, 15.0]`, `m_SortingOrder = 0`, white.
- **World X range**: `-43.3800` to `1228.2900` (960 unique X coords; most common step `1.3` ×446, `1.4` ×355, `1.2` ×104, `1.36` ×21).
- **World Y**: `-4.4056` (identical across all 960; parent `GroundWaves` at `(-33.710, 0.114, 0.0)`).
- **World Rotation**: `0.0°` on all 960.
- **World Scale**:
  - `954` wavebits: `(0.2783, 0.6826)` → world size `1.392 × 10.239`
  - `4` wavebits (`id=312, 1245, 1481, 1503`, x=`194.19..200.69`): `(0.2783, 0.8106)`
  - `2` wavebits (`id=1219, 1497`, x=`196.69, 197.89`): `(0.2783, 0.9119)`
- **`ignoreCol` (all 960 wavebits)**: every single wavebit sets `wave = { m_FileID: 0, m_PathID: 876 }`, which is the **lead chasing wave `'wave large basic 3'`** only (NOT `419` or `1112`).

### Chasing Waves (`waveXmotion` + `GameOver`, 3 objects)

All 3 have: `Rigidbody2D` `m_BodyType=1` (Kinematic), `m_Constraints=4` (freezeRotation), `m_GravityScale=1.0`; `EdgeCollider2D` `m_IsTrigger=true`, `m_Offset=(0,0)`, 2 points; `SpriteRenderer` `spriteName="wave large basic 3"`, `spriteSize=[10.0, 10.0]`, `m_SortingOrder=-10`; `GameOver` (`m_Enabled=1`); `waveXmotion.player -> char (358)`; `Animator` (`wave` clip); **1 child `killcollider` each**.

| ID | Name | World Pos `(x, y)` | World Scale `(sx, sy)` | World Sprite Size | `animSpeed` | World Edge Rel `(p0, p1)` | Child `killcollider` ID |
|---:|---|---|---|---:|---:|---|---:|
| `876` | `wave large basic 3` | `(-30.441, 14.900)` | `(4.722, 3.820)` | `47.22 × 38.20` | **`0.10`** | `(-44.08, 165.16)` → `(-1.43, -18.97)` | `715` |
| `419` | `wave large basic 3 (2)` | `(-51.600, 21.800)` | `(6.503, 5.261)` | `65.03 × 52.61` | **`0.00`** | `(-60.71, 227.46)` → `(5.76, -23.42)` | `282` |
| `1112` | `wave large basic 3 (1)` | `(-51.800, 14.900)` | `(4.722, 3.820)` | `47.22 × 38.20` | **`0.09`** | `(-44.08, 165.16)` → `(4.18, -17.01)` | `1405` |

Lead wave (`876`) sits `15.433` units behind `char` (`-15.008`). Its `EdgeCollider2D` extends up to world `y = +180.06` (`+249.26` on `419`), preventing jumping over the wave.

---

## 5. `activateWhenRender` Falling Houses & Snorlax (16 objects)

C# default `eventualMass = 1`. Serialized values range from **`100` to `99,999,999`**. All have `m_Mass = 1.0`, `m_GravityScale = 1.0`, `m_Constraints = 0`, `m_IsTrigger = false`, `rot = 0°`.

> **Gotcha:** `HOUSE2 (5)`, `HOUSE2 (6)`, and `HOUSE2 (7)` have initial **`m_BodyType = 0` (Dynamic)**, NOT `2` (Static)! They fall from frame 0 even before entering camera view. The other 13 start Static (`m_BodyType = 2`).

| ID | Name | Pos `(x, y)` | Scale `(sx, sy)` | `eventualMass` | Initial `rbType` | Sprite (`size`) | Colliders |
|---:|---|---|---|---:|---:|---|---|
| `1298` | `houseTall` | `(16.80, 8.26)` | `(1.0, 1.0)` | `1000` | `2` (Static) | `houseTall` (`13.25×22.33`) | `Polygon` (23v) + `Edge` (2p) |
| `396` | `house 2` | `(51.08, 3.39)` | `(1.0, 1.0)` | `200` | `2` (Static) | `house 2` (`18.82×10.86`) | `Polygon` (24v) |
| `954` | `house (1)` | `(66.76, 8.15)` | `(1.0, 1.0)` | `1000` | `2` (Static) | `houseTall` (`13.25×22.33`) | `Polygon` (23v) + `Edge` (2p) |
| `539` | `house (2)` | `(85.00, 8.38)` | `(1.0, 1.0)` | `100` | `2` (Static) | `houseTall` (`13.25×22.33`) | `Polygon` (23v) + `Edge` (2p) |
| `929` | `HOUSE2` | `(105.10, 3.60)` | `(1.0, 1.0)` | `200` | `2` (Static) | `house 2` (`18.82×10.86`) | `Polygon` (24v) |
| `1534` | `snorlax_asleep` | `(115.31, 19.70)` | `(0.623, 0.623)` | **`99999999`** | `2` (Static) | `snorlax_asleep` (`23.41×22.24`) | `Capsule` (`dir=0`, `16.69×17.63`) |
| `644` | `HOUSE2 (1)` | `(123.95, 3.23)` | `(1.0, 1.0)` | `200` | `2` (Static) | `house 2` (`18.82×10.86`) | `Polygon` (24v) |
| `930` | `house` | `(210.60, 10.46)` | `(1.337, 1.300)` | `100` | `2` (Static) | `houseTall` (`13.25×22.33`) | `Polygon` (23v) + `Edge` (2p) |
| `308` | `HOUSE2 (2)` | `(233.20, 23.40)` | `(1.0, 1.0)` | `200` | `2` (Static) | `house 2` (`18.82×10.86`) | `Polygon` (24v) |
| `699` | `house (3)` | `(276.62, 8.20)` | `(1.0, 1.0)` | `100` | `2` (Static) | `houseTall` (`13.25×22.33`) | `Polygon` (23v) + `Edge` (2p) |
| `1190` | `HOUSE2 (3)` | `(298.80, 3.68)` | `(1.0, 1.0)` | `200` | `2` (Static) | `house 2` (`18.82×10.86`) | `Polygon` (24v) |
| `1529` | `house (4)` | `(345.05, 8.20)` | `(1.0, 1.0)` | `100` | `2` (Static) | `houseTall` (`13.25×22.33`) | `Polygon` (23v) + `Edge` (2p) |
| `1372` | `HOUSE2 (4)` | `(448.90, 23.40)` | `(1.0, 1.0)` | `200` | `2` (Static) | `house 2` (`18.82×10.86`) | `Polygon` (24v) |
| `1403` | `HOUSE2 (6)` | `(496.20, 12.30)` | `(1.0, 1.0)` | `200` | **`0` (Dynamic!)** | `house 2` (`18.82×10.86`) | `Polygon` (24v) |
| `143` | `HOUSE2 (7)` | `(516.40, 21.60)` | `(1.0, 1.0)` | `200` | **`0` (Dynamic!)** | `house 2` (`18.82×10.86`) | `Polygon` (24v) |
| `1589` | `HOUSE2 (5)` | `(534.00, 12.30)` | `(1.0, 1.0)` | `200` | **`0` (Dynamic!)** | `house 2` (`18.82×10.86`) | `Polygon` (24v) |

Breakdown by kind: `HOUSE2` (8), `house` (5), `house 2` (1), `houseTall` (1), `snorlax_asleep` (1).

---

## 6. Hazards (`tag === 20000`, 40 real hazards)

All 40 have `m_BodyType = 0` (Dynamic), `m_GravityScale = 1.0`, `m_Constraints = 0`, `m_IsTrigger = false`, `rot = 0°`.

| Kind | Count | X Range | Y Range | Scale(s) | Mass | Collider (local) | Sprite (`size`) |
|---|---:|---|---|---|---|---|---|
| `spike rock` | 14 | `21.07..461.90` | `2.29..29.30` | `(0.1, 0.1)` ×12, `(0.326, 0.326)` ×2 | `1.0` | `CircleCollider2D` `r=9.075` `off=(0,0)` | `rock 1 spikes` (`18.15×13.03`) |
| `saw` | 12 | `38.68..570.00` | `1.68..4.68` | `(0.5, 0.5)` ×12 | `1.0` | `BoxCollider2D` `3.34×3.45` `off=(0,0)` | `saw_1` (`3.34×3.45`) |
| `shark` | 9 | `29.86..665.90` | `2.05..20.34` | `(0.1,0.1)` ×3, `(0.337,0.337)` ×2, `(0.334,0.334)` ×2, `(0.132,0.132)` ×1, **`(-0.152,0.128)`** ×1 (`id=620`) | `1.0` | `BoxCollider2D` `28.40×15.36` **`off=(1.8005, 0)`** | `shark_0` (`32.0×24.0`) |
| `assasin rock` | 5 | `26.48..567.90` | `2.13..18.02` | `(0.1, 0.1)` ×3, `(0.21, 0.21)` ×2 | `1.0` ×3, **`25.0` ×2** (`id=665, 819`) | `CircleCollider2D` `r=9.075` `off=(0,0)` | `assasin rockrock2rock 1` (`18.98×13.98`) |

Note: `shark (4)` (`id=620`, `x=337.23, y=2.05`) is the **only** negative-scale object with a non-zero collider offset (`m_Offset.x = 1.800470` must mirror to `-1.800470 * 0.1523` in world space).

---

## 7. `killCol`, Cloud Platforms, Power-Ups, Props & Parallax

### `killcollider` (`killCol`, 3 objects, duplicate exact name!)

All 3 are invisible (`spriteName = null`, `m_Enabled = true`), have **no `Rigidbody2D`**, non-trigger `CircleCollider2D` (`m_Radius = 0.6173`, `m_Offset = (0,0)`), and are children of the 3 chasing waves (`localPos = (-5.74, -1.12, 0)`).

| ID | Parent Chasing Wave | World Pos `(x, y)` | World Scale | World Radius |
|---:|---|---|---:|---:|
| `715` | `wave large basic 3` (`876`) | `(-57.544, 10.621)` | `22.7901` | `14.0678` |
| `282` | `wave large basic 3 (2)` (`419`) | `(-88.927, 15.907)` | `31.3875` | `19.3748` |
| `1405` | `wave large basic 3 (1)` (`1112`) | `(-78.903, 10.621)` | `22.7901` | `14.0678` |

### Cloud Platforms (`cloud platform`, 10 objects)

All 10 identical except `(x, y)` (`x=2.96..476.50`, `y=9.17..19.68`):
- `Rigidbody2D`: `m_BodyType = 1` (Kinematic), `m_Constraints = 0`, `m_GravityScale = 1.0`.
- `BoxCollider2D`: `m_UsedByEffector = true`, `m_IsTrigger = false`, local `off=(-0.0993, -0.4965)`, `size=(18.6970, 7.0470)` → **world `off=(-0.0155, -0.0777)`, `size=(2.9272, 1.1033)`**.
- `PlatformEffector2D`: `m_UseOneWay = true`, `m_UseOneWayGrouping = false`, `m_SurfaceArc = 180.0`, `m_RotationalOffset = 0.0`, `m_UseSideFriction = false`, `m_UseSideBounce = false`, `m_SideArc = 1.0`, `m_ColliderMask = 0xFFFFFFFF`.
- `SpriteRenderer`: `spriteName = "rock 1 spikescloud platform"`, `spriteSize = [21.08, 9.43]`, scale `(0.1566, 0.1566)` → world sprite size `3.300 × 1.476`.

### `PowerUp` Subclasses (82 total; all `m_IsTrigger = true`, no `Rigidbody2D`, `player`/`playerObj` unbound = `0`)

| Subclass | Count | X Range | Y Range | Scale | `PolygonCollider2D` paths (verts) | `AudioSource` clip | Sprite (`size`) |
|---|---:|---|---|---|---|---|---|
| `Coin` | 69 | `2.33..691.30` | `1.95..29.89` | `0.25` | 1 path (`53`) | `coinpickup` | `coin_0003_Layer-2` (`3.76×6.88`) |
| `JumpPowerUp` | 3 | `24.01..556.30` | `2.49..2.76` | `0.30` | **2 paths (`24, 100`)** | `Powerup` | `jump_0001_Layer-2` (`6.64×8.09`) |
| `SpeedPowerUp` | 6 | `-9.59..651.60` | `2.26..30.57` | `0.20` | **3 paths (`15, 16, 14`)** | `Powerup` | `speed 1` (`9.73×5.01`) |
| `ShieldPowerUp` | 4 | `16.22..601.00` | `16.80..21.50` | `0.341` | 1 path (**`140`**) | `Powerup` | `shield 1` (`8.89×8.89`) |

*(All 82 also carry an enabled legacy `Animation` component referencing pathId `110`/`114`/`115`/`116` with `m_Animations: []` alongside their modern `Animator`.)*

Exact non-coin placements:
- `jump`: `(24.01, 2.76)`, `(340.53, 2.49)`, `(556.30, 2.49)`
- `speed`: `(-9.59, 2.26)`, `(84.72, 20.77)`, `(176.10, 2.30)`, `(233.44, 30.57)`, `(449.20, 30.57)`, `(651.60, 20.77)`
- `shield`: `(16.22, 21.50)`, `(161.55, 18.96)`, `(385.24, 16.80)`, `(601.00, 16.80)`

### Notable Dynamic/Static Props

| Kind | Count | `rbType` | Mass | Scale(s) | Colliders & Notes |
|---|---:|---|---:|---|---|
| `chicken` | 72 | `0` (Dyn) | `1.0` | `0.1` ×40, **`-0.065,0.1` ×10, `-0.0825,0.1` ×10, `-0.1025,0.1` ×9**, `0.183` ×2, `0.172` ×1 | `BoxCollider2D` (offset 0,0); 72 stripped MonoBehaviours |
| `CRATE` / `crate` | 9 + 1 | `0` (Dyn) | `15.0` | `0.364` | `BoxCollider2D` |
| `BARREL` / `barrel` | 5 + 1 | `0` (Dyn) | `5.0` | `0.27` | `BoxCollider2D` |
| `anvil` | 1 | `0` (Dyn) | **`1000000.0`** | `0.316` | `BoxCollider2D`, at `(142.0, 2.4)` |
| `tree` | 7 | `0` (Dyn) | `1.0` | `0.843` | `CapsuleCollider2D` (`dir=1`, `16.95×10.90`, `off=(-0.42,5.78)`) + `EdgeCollider2D` (2p), `sortOrder=-1` |
| `joel` | 2 | **`2` (Static)** | `1.0` | `0.24` (`x=4.13`), `1.243` (`x=741.0`) | `BoxCollider2D` (`off=(-2.49,-0.09)`, `sz=(7.06,21.60)`); `joel (1)` is the only non-`activateWhenRender` static body |
| `*Person` (`orange`, `green`, `greenPurple`, `purple`) | 5 | `0` (Dyn) | `1.0` | `0.235..0.267` | Each has 1 child `armAnimation` (`localPos=(0, 5.75, 0)`, `sortOrder=1`, `armAnim`) |
| `toxic cloud` | 3 | — | — | `0.149..0.157` | Decorative sprite only (`x=-20.90..263.05, y=1.52, sortOrder=-1`) |

### `Parallaxing` (`scripts`, `id=1037`, `smoothing = 0.5` vs C# default `0.1`)

All 4 `backgrounds[]` containers are children of `background` (`id=238`, `localPos=(38.458, 10.385, 0.0)`). `Parallaxing.cs` reads **`backgrounds[i].position.z * -1f`** (the **parent's** world Z, NOT the children's!).

| Index | Container GO (trId / id) | Parent World Z | Child Local Z | Child World Z | Children | Sprite (`spriteSize`) | Child Scale | `sortOrder` | X Range |
|---:|---|---:|---:|---|---:|---|---|---:|---|
| `0` | `Mountains` (`3054` / `1420`) | **`30.0`** | `30.0` | `60.0` | 50 | `mountains back` (`32×24`) | `(1, 1, 0)` | `-99` | `-367.44..1199.46` |
| `1` | `MidMounts` (`2628` / `998`) | **`25.0`** | `25.0` | `50.0` | 56 | `middle mountains` (`32×24`) | `(1, 1, 1)` | `-98` | `-276.82..1477.58` |
| `2` | `hills` (`3154` / `1523`) | **`20.0`** | `20.0` | `40.0` | 54 | `hill` (`32×24`) | `(1, 1, 1)` | `-95` | `-270.82..1473.98` |
| `3` | `clouds` (`1853` / `220`) | **`0.0`** | `10, 20, 30, 45` | `10, 20, 30, 45` | 107 | `clouds` (`32×24`) | `(0.5, 0.5, 1)` | `-95` | `-91.00..1171.50` |

Also unparented sky backdrop: **`back`** ×16 (`spriteName = "back (2)"`, `spriteSize = [96, 72]`, `scale ≈ 1.698`, `sortOrder = -1000`, `x = 1..1801`, `y = 47.0`, `z = 100.0`).

`cameraMotion` (also on `scripts` `id=1037`): `player -> char (358)`, `origY = 0.0`.

---

## 8. Shop (`ShopScript` & `ShopOptionScript`)

Root `shope` (`id=57`) is parented to **`Main Camera`** (`id=1188`, `localPos=(0.48, 0.05, 4.0)`, `localScale=(46.223, 24.845, 46.223)` → world scale `(115.558, 125.048)`). All 4 children have `localScale ≈ (0.0017024, 0.0017024)` which **cancels** the parent scale down to world scale `(0.1967, 0.2129)` and **world sprite size `3.759 × 4.920`** (`spriteSize = [19.11, 23.11]`).

- **`ShopScript` (`id=57`, `pathId=7766`):**
  - `SpriteRenderer`: `m_Enabled = false`, `spriteName = "InputFieldBackground"`, `sortOrder = 4`
  - `player -> char (358)`
  - `exitOption -> shope (1) (232)`
  - `shopOptions -> [shope (3) (1230), shope (2) (211), shope (4) (436)]`
  - **`wiggleHeight = 0.01`** (C# default is `5f`! In world units: `0.01 * 125.048 = 1.25`)
  - `wiggleSpeed = 3.0` (matches C# default)
  - `AudioSource` refs: `scream -> 5702` (`wilhelm-scream`), `noBuy -> 5703` (`nobuy`), `buy -> 5704` (`buy`)

- **`ShopOptionScript` children** (all `m_Enabled = false` initially, `sortOrder = 5`, `timesBought = 0`, **`maxPurchases = 5`** vs C# default `4`!):

| ID | Name | `type` | World Pos `(x, y)` | `maxPurchases` | `stateImages` Resolved Sprite Names (`sharedassets1.assets`) |
|---:|---|---:|---|---:|---|
| `232` | `shope (1)` | `0` (EXIT) | `(-14.041, 3.054)` | `5` | `['shop exit']` (1) |
| `1230` | `shope (3)` | `1` (JUMPS) | `(-18.907, 9.658)` | `5` | `['shop jump level 1', 'shop jump level 2', 'shop jump level 3', 'shop jump level 4', 'shop jump level 5']` (5) |
| `211` | `shope (2)` | `2` (HEALTH) | `(-14.157, 9.683)` | `5` | `['shop health lvl 1', 'shop health lvl 2', 'shop health lvl 3', 'shop health lvl 4', 'shop health lvl 5']` (5) |
| `436` | `shope (4)` | `3` (SPEED) | `(-9.362, 9.808)` | `5` | `['shop speed lvl 1', 'shop speed lvl 2', 'shop speed lvl 3', 'shop speed lvl 4', 'shop speed lvl 5']` (5) |

---

## 9. `AudioSource` Components (86 Total)

All 86 are `m_Enabled = 1`, `m_Volume = 1.0`, `m_Pitch = 1.0`, `Mute = false`.

| `clipName` | Count | Owner Kind(s) / ID | `pathId` | `m_PlayOnAwake` | `Loop` |
|---|---:|---|---|---|---|
| `coinpickup` | 69 | `coin` | various | `false` | `false` |
| `Powerup` | 13 | `jump` (3), `shield` (4), `speed` (6) | various | `false` | `false` |
| `Wave song` | 1 | `scripts` (`1037`) | `5752` | **`true`** | **`true`** |
| `buy` | 1 | `shope` (`57`) | `5704` | `false` | `false` |
| `nobuy` | 1 | `shope` (`57`) | `5703` | `false` | `false` |
| `wilhelm-scream` | 1 | `shope` (`57`) | `5702` | `false` | `false` |

Two extracted audio files in `/home/antigravity/sources/extracted/audio/` have **no** `AudioSource` in `level1.json`:
- `grunt.wav` — referenced directly as `AudioClip` by `Player.hurtSound` (`sharedassets1.assets`, `pathId=122`).
- `Wave happy song.wav` — attached to `musicController` in `level0` (`sharedassets0.assets`, `playOnAwake=true`, `loop=true`).

---

## 10. `animations.json` Summary (10 Clips, All `sampleRate = 12.0`, `loop = true`)

Unity 5.5 stores sprite frame bindings in `m_ClipBindingConstant.pptrCurveMapping` (`m_PPtrCurves` is empty in extracted JSON).

| Clip | Asset File | Frames | Stop Time (s) | Resolved Sprites |
|---|---|---:|---:|---|
| `humanAnim` | `sharedassets0.assets` | 18 | `1.5000` | `run_000`..`run_017` |
| `wave` | `sharedassets1.assets` | 3 | `0.2500` | `wave-2_0000_Layer-6`, `wave-2_0001_Layer-4`, `wave-2_0002_Layer-2` |
| `chickenAnim` | `sharedassets1.assets` | 11 | `0.9167` | `chicken-1`, `chicken-2 - Copy`, `.. (2)`..`.. (10)` |
| `coinAnim` | `sharedassets1.assets` | 4 | `0.3333` | `coin_0000_Layer-5`, `coin_0001_Layer-3`, `coin_0002_Layer-4`, `coin_0003_Layer-2` |
| `armAnim` | `sharedassets1.assets` | 18 | `1.5000` | `animation_000`..`animation_017` |
| `sawAnim` | `sharedassets1.assets` | 8 | `0.6667` | `saw_1`..`saw_8` |
| `sharkAnim` | `sharedassets1.assets` | 6 | `0.5000` | `shark_0`, `shark_1`, `shark_2`, `shark_4`, `shark_6`, `shark_7` *(skips 3, 5)* |
| `shieldAnim` | `sharedassets1.assets` | 7 | `0.5833` | `shield 1`..`shield 7` |
| `jumpAnim` | `sharedassets1.assets` | 2 | `0.1667` | `jump_0000_Layer-2-copy`, `jump_0001_Layer-2` |
| `speedAnim` | `sharedassets1.assets` | 3 | `0.2500` | `speed 1`, `speed 2`, `speed 3` |

`Animator` component count in `level1.json`: **184** (`chicken`: 72, `coin`: 69, `saw`: 12, `shark`: 9, `speed`: 6, `armAnimation`: 5, `shield`: 4, `jump`: 3, `wave large basic 3`: 3, `char`: 1).

---

## 11. `level0` & Texture Pixel Data Availability

### `level0` (`Assets/menuScene.unity`)

Yes — `level0` is a **title/menu scene** (76 Unity objects, **21 GameObjects**, all active).
- Camera: `ortho = true`, `orthographicSize = 11.412345`, same bg color `#314D79`.
- `Canvas` (`ButtonController`) with `StartButton` and `Text = "click here to RUN"`.
- `musicController`: `AudioSource` playing `Wave happy song` (`playOnAwake = true`, `loop = true`).
- `New Sprite`: animated player (`run_000`, `humanAnim`) at `(24.26, -3.6, -5.0)`.
- `BlueBackground` at `(7.4, 1.4, 0.0)`, plus 13 scattered word sprites spelling `"the eternal sadness of wavepocalypse will inevitably consume us all"` (`the`, `eternal`, `sadness`, `of`, `wave`, `inevetably`, `will`, `THAT`, `wavepocalypse`, `____`, `all`, `us`, `consume`).
- Note: `EventSystem` / `StandaloneInputModule` exist as unattached typetree-error MonoBehaviours in `level0`.

### Texture Pixel Data (`sharedassets0.assets` / `sharedassets1.assets`)

**Confirmed: zero texture pixel data exists in the shipped `gameV8_Data/*.assets` files.**
- `sharedassets0.assets`: **33 / 33** `Texture2D` entries have empty inline `image data` and reference `sharedassets0.assets.resS` (**missing**, `exists=False`).
- `sharedassets1.assets`: **106 / 106** `Texture2D` entries have empty inline `image data` and reference `sharedassets1.assets.resS` (**missing**, `exists=False`).
- Audio streams (`sharedassets0.resource`, `sharedassets1.resource`) **are** present and already extracted to `/home/antigravity/sources/extracted/audio/`.
- Context: the source repo `/home/antigravity/sources/WaveWorld/` contains **118** raw art/audio files under `Assets/` (98 PNG/art + 20 sound files), though the compiled `.resS` bundles were not committed.

---

## 12. Gotchas for `tools/convert.ts`

1. **Duplicate exact names (15 names):** `armAnimation` (×5), `killcollider` (×3), and 13 duplicated cloud names (`clouds (15)`..`(20)`, `(22)`, `(24)`..`(27)`, `(35)`, `(38)`). **Always key objects by numeric `id` (`pathId`), never by `name`.**
2. **Negative scales (30 objects):** 29 `chicken`s (`scaleX ∈ {-0.065, -0.0825, -0.1025}`) and `shark (4)` (`id=620`, `scaleX = -0.1523, scaleY = 0.1283`). `shark (4)` is the only one with a non-zero collider offset (`m_Offset.x = +1.8005` → mirror sign!). Keep polygon windings CCW after negative-scale mirroring (though none of the 30 use polygons).
3. **Non-zero rotations:** **0** objects in `level1.json` have `abs(rotationDeg) > 0.01`.
4. **All 5 Unity Collider2D types appear:**
   - `BoxCollider2D`: 1,089 (incl. 2 on `char`!)
   - `PolygonCollider2D`: 97 — **every single polygon exceeds Box2D's 8-vertex limit** (`house`/`houseTall`: 23v, `HOUSE2`/`house 2`: 24v, `coin`: 53v, `jump`: 2 paths `[24, 100]`, `speed`: 3 paths `[15, 16, 14]`, `shield`: 140v)! Must simplify/decompose (or replace pickup triggers with simple bounding shapes / circles).
   - `CircleCollider2D`: 22 (`spike rock` ×14, `assasin rock` ×5, `killcollider` ×3; all uniform scale).
   - `EdgeCollider2D`: 16 (`house`/`houseTall` ×6, `tree` ×7, `wave large basic 3` ×3; all 2-point segments).
   - `CapsuleCollider2D`: **8** (`tree` ×7 with `m_Direction=1`, `snorlax_asleep` ×1 with `m_Direction=0`; all uniform scale).
5. **Multi-collider GameObjects:** `char` (2× `BoxCollider2D`: solid + foot sensor trigger), `house`/`houseTall` (`Polygon` + `Edge`), `tree` (`Capsule` + `Edge`). Emit fixtures as an array, not a single object.
6. **`Canvas` mis-tagged `hazard` (`tag=20000`):** Filter out `layer === 5` (UI) or require a collider/Rigidbody2D when classifying hazards so only the **40** real hazards hurt the player.
7. **Stripped Z coordinates in `obj.world`:** [`tools/extract.py`](file:///home/antigravity/flpymonkey/wave-world/tools/extract.py) omits `z` from `world`. Read `Transform.m_LocalPosition.z` (walking `m_Father`) for `Parallaxing` container Zs (`30, 25, 20, 0`), cloud child Zs (`10, 20, 30, 45`), and `back` (`100`).
8. **Parented transforms & scale cancellation:** `shope` (`scale ≈ 115.6 × 125.0`) sits under `Main Camera`, and its 4 `ShopOptionScript` children use `localScale ≈ 0.001702` to cancel back to `0.197 × 0.213`. `extract.py` already composes `obj.world`, so use `world` (and **exclude `shope` / `Canvas` from world physics**).
9. **3 `HOUSE2` objects start Dynamic (`m_BodyType = 0`):** `HOUSE2 (5/6/7)` (`id=1589, 1403, 143`), unlike the other 13 `activateWhenRender` objects (`m_BodyType = 2`). Decide explicitly whether to preserve or normalize.
10. **Disabled vs inactive:** 0 inactive GameObjects; 8 objects have `SpriteRenderer.m_Enabled = false` (3 `aura`s + 5 `shope*`s), and 3 `killcollider`s have `spriteName = null`.
11. **`wavebit` non-uniform heights & `ignoreCol`:** 6 `wavebit`s around `x=194..201` have taller `scaleY` (`0.8106`/`0.9119` vs `0.6826`). All 960 `ignoreCol` point only to lead wave `id=876` (ignoring all chasing waves for wavebits is equivalent visually, or keep exact `876`).
12. **Zero `PhysicsMaterial2D` overrides, zero `m_FlipX/Y`, zero non-white tints, zero disabled colliders, zero `m_Density != 1.0`.**
13. **72 missing-script MonoBehaviours:** All 72 are on the 72 `chicken` GameObjects (silently skipped by `extract.py`).
14. **82 legacy `Animation` components** on pickups are empty/redundant alongside `Animator`.
15. **Component key quirks:** `components` is a dict of `typeName -> array`, `Camera` uses `"orthographic size"` (with space), `WaveMotion.controls` & `ignoreCol.wave` & `ShopScript.player/exitOption/shopOptions` reference **GameObject IDs**, whereas `ShopScript.buy/noBuy/scream`, `Player.coinMsg/healthBar`, `PhysicsTest.ridged`, and `Transform.m_Father/m_Children` reference **component `pathId`s**.
