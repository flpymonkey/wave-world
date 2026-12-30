# Physics & Gameplay Simulation Migration Spec (Unity `Physics2D` → `planck.js`)

Authoritative engineering specification for porting WaveWorld's shipped Unity 5.5 (`5.5.0f3`) physics and gameplay scripts to a pure, fixed-timestep (60 Hz) `planck.js` simulation with zero Phaser/DOM dependencies.

Sources verified against:
- All 24 decompiled C# scripts in `docs/shipped-src/`
- `/home/antigravity/sources/extracted/level1.json` (1,622 GameObjects, all active)
- `/home/antigravity/sources/extracted/meta.json` and `Physics2DSettings` in `/home/antigravity/sources/WaveWorld/gameV8_Data`

> **Precedence rule:** Serialized values in `level1.json` and `meta.json` come from the shipped Inspector scene and **override C# field defaults** wherever they differ. Every discrepancy is called out explicitly below.

---

## 1. World Settings & `Physics2D` → `planck.js` Mapping

### 1.1 Global `Physics2DSettings`

From `meta.json` and `gameV8_Data` (`Physics2DSettings`):

| Unity Setting | Shipped Value | `planck.js` Mapping |
| :--- | :--- | :--- |
| `m_Gravity` | `(0, -9.8100004196167)` | `new planck.World({ gravity: planck.Vec2(0, -9.81) })` (Y-up; matches Unity!) |
| `m_DefaultMaterial` | `{fileID: 0, pathID: 0}` (0 `PhysicsMaterial2D` assets in build) | Explicit `{ friction: 0.4, restitution: 0.0 }` on every solid fixture |
| `m_VelocityIterations` | `8` | `world.step(1 / 60, 8, 3)` |
| `m_PositionIterations` | `3` | `world.step(1 / 60, 8, 3)` |
| `m_TimeToSleep` | `0.5` s | Default Box2D (`0.5` s) |
| `m_LinearSleepTolerance` | `0.01` u/s | Default Box2D (`0.01`) |
| `m_AngularSleepTolerance` | `2.0` deg/s | Default Box2D (`2°/s`) |
| `m_MaxTranslationSpeed` | `100.0` u/s | Box2D `b2_maxTranslation = 2.0` u/step (`120` u/s at 60 Hz) |
| `m_MaxRotationSpeed` | `360.0` deg/s | Box2D `b2_maxRotation = π/2` rad/step |
| `m_QueriesHitTriggers` | `true` | N/A (no raycasts in shipped scripts) |
| Camera `orthographicSize` | `10.584189414978027` | World height `= 2 * 10.584189 = 21.1684` u; width `= height * aspect` |

**Critical default difference:** Unity 5.5 assigns `friction = 0.4` and `restitution = 0.0` when `PhysicsMaterial2D` is unassigned (`m_Material` is `{0, 0}` on all 1,224 `Rigidbody2D`s and all 1,232 colliders). `planck.js` defaults `friction` to `0.2`, so pass `friction: 0.4, restitution: 0.0` explicitly on solid fixtures.

**Coordinate system:** Keep the entire simulation in Unity **Y-up** world units (meters) and radians (CCW positive). Convert to screen pixels (`y` flipped, angle negated) solely in the renderer.

### 1.2 Scene Body Counts

- `1,224` GameObjects with `Rigidbody2D`:
  - `m_BodyType = 0` (`dynamic`): `237` (`char` ×1, `controller` ×91, `chicken` ×72, hazards ×40, `CRATE` ×9, `crate` ×1, `BARREL` ×5, `barrel` ×1, `anvil` ×1, `tree` ×7, people ×6 [`greenPerson`, `purplePerson`, `greenPurplePerson`, `orangePerson` ×2, `joel` ×1], `HOUSE2 (5/6/7)` ×3)
  - `m_BodyType = 1` (`kinematic`): `973` (`wavebit` ×960, `cloud platform` ×10, `wave large basic 3` ×3)
  - `m_BodyType = 2` (`static`): `14` (`activateWhenRender` houses/snorlax ×13, `joel (1)` ×1)
- `85` collider-bearing GameObjects with **no** `Rigidbody2D` (implicit `static` bodies in Unity):
  - `coin` ×69, `speed` ×6, `shield` ×4, `jump` ×3, `killcollider` ×3
- Total: `1,309` physical entities (`1,218` Box2D bodies if the 91 collider-less `controller`s are kept as pure JS structs — recommended).

### 1.3 `m_BodyType`, Drag, Gravity, Mass, Constraints

| Unity Field | Value(s) in `level1.json` | `planck.js` Mapping |
| :--- | :--- | :--- |
| `m_BodyType = 0` | `237` objects | `type: 'dynamic'` |
| `m_BodyType = 1` | `973` objects | `type: 'kinematic'` |
| `m_BodyType = 2` (or no `Rigidbody2D`) | `14` + `85` objects | `type: 'static'` (**default** in `planck.createBody`) |
| `m_GravityScale` | `1.0` (`1,133`), `0.0` (`91` controllers) | `gravityScale: rb.m_GravityScale` (note: `WaveMotion.Start()` overrides `wavebit` to `0.0`) |
| `m_LinearDrag` | `0.0` on all `1,224` | `linearDamping: rb.m_LinearDrag` |
| `m_AngularDrag` | `50.0` on `char`, `0.05` on all other `1,223` | `angularDamping: rb.m_AngularDrag` (Box2D uses `ω *= 1 / (1 + dt * c)`, stable for `50.0`) |
| `m_SleepingMode` | `1` (`StartAwake`) on all `1,224` | `awake: true`; set `allowSleep: false` on `char` |
| `m_CollisionDetection` | `0` (`Discrete`) on all `1,224` | `bullet: false` (consider `bullet: true` on `char` to prevent high-speed upgrade tunneling) |
| `m_UseAutoMass` | `false` on all `1,224` | Ignore; apply `m_Mass` explicitly (see §1.6!) |
| `m_UseFullKinematicContacts` | `false` on all `1,224` | Default Box2D (kinematic collides with dynamic only) |
| `m_Simulated` | `true` on all `1,224` | `active: true` |

**`m_Constraints` bitmask (`RigidbodyConstraints2D`):**

- `0` = `None` (`1,130` objects, including `char`)
- `1 << 0` (`1`) = `FreezePositionX` (none serialized; `WaveMotion.Start()` sets this at runtime on all 960 `wavebit`s)
- `1 << 1` (`2`) = `FreezePositionY` (none)
- `1 << 2` (`4`) = `FreezeRotation` (`94` objects: `91` `controller`s + `3` `wave large basic 3`)
- Mapping:
  - `fixedRotation: (rb.m_Constraints & 4) !== 0`
  - Box2D has no native position-axis freeze flags. Enforce `(constraints & 1)` / `(constraints & 2)` by zeroing that velocity component before `world.step()` (and restoring initial `x`/`y` if a kinematic/dynamic constraint is needed).

### 1.4 Collider Local-to-World Scaling & Negative Scale Handling

All collider-bearing GameObjects in `level1.json` have `rotationDeg === 0`. Use the pre-composed `obj.world` (`x, y, rotationDeg, scaleX, scaleY`) as the body transform, and bake `(scaleX, scaleY)` into fixture local coordinates (since Box2D shapes are immutable and unscaled). Note `parent_of` includes `1,054` parented physics objects (`GroundWaves`, `controllers`, etc.), so always use `obj.world`, never `m_LocalPosition`.

| Unity Collider | Count in `level1.json` | Local → World Fixture Formula |
| :--- | :--- | :--- |
| `BoxCollider2D` | `1,089` (`1` trigger, `10` effector, `m_EdgeRadius = 0` on all) | `hx = size.x * \|sx\| / 2`, `hy = size.y * \|sy\| / 2`, `cx = offset.x * sx`, `cy = offset.y * sy` → `planck.Box(hx, hy, Vec2(cx, cy), 0)` (**half-extents!**) |
| `CircleCollider2D` | `22` (`0` triggers; all uniform `\|sx\| === \|sy\|`) | `r = radius * \|sx\|`, `cx = offset.x * sx`, `cy = offset.y * sy` → `planck.Circle(Vec2(cx, cy), r)` |
| `PolygonCollider2D` | `97` (`82` triggers = PowerUps, `15` solid = houses; all concave, 14–140 verts, all CCW!) | Multiply each point by **signed** `(sx, sy)` with `(offset.x * sx, offset.y * sy)`. If `sx * sy < 0`, **reverse vertex order** to keep CCW winding! Then simplify/decompose (see below). |
| `EdgeCollider2D` | `16` (`3` triggers = `wave large basic 3`, `13` solid = `house`/`houseTall`/`tree`; all 2-pt, `m_EdgeRadius = 0`) | `v_i = Vec2((p_i.x + offset.x) * sx, (p_i.y + offset.y) * sy)` → `planck.Edge(v0, v1)` (if ever `> 2` pts, use `planck.Chain(pts, false)`). |
| `CapsuleCollider2D` | `8` (`7` `tree` `dir=1`, `1` `snorlax_asleep` `dir=0`; `0` triggers) | No native Capsule in `planck.js`. Decompose into **1 `Box` + 2 `Circle` fixtures** on the same body (see below). |

**Negative scale objects (`30` total with colliders):**
- `29` `chicken`s (`sx ∈ {-0.065, -0.0825, -0.1025}`, `sy = 0.1`, offset `(0, 0)`)
- `1` `shark (4)` (`id=620`, `sx = -0.152338`, `sy = 0.128285`, local offset `(1.8005, 0)`, local size `(28.3991, 15.3577)` → **world offset `(-0.2743, 0)`**, world size `(4.3263, 1.9702)`). Mirroring `offset.x` by signed `sx` is required so the shark hitbox aligns with its flipped sprite!

**`PolygonCollider2D` constraint (ALL 97 violate Box2D limits):**

| Kind | Count | Trigger? | Paths & Vertex Counts | Convex? | Min World Edge | Migration Strategy |
| :--- | :---: | :---: | :--- | :---: | :---: | :--- |
| `coin` | `69` | Yes | `[53]` | No (CCW) | `0.0125` | Single `Box` sensor from world AABB (`0.940 × 1.720`) |
| `speed` | `6` | Yes | `[15, 16, 14]` | No (CCW) | `0.00447` (**< slop!**) | Single `Box` sensor from world AABB (`1.946 × 1.002`) |
| `jump` | `3` | Yes | `[24, 100]` | No (CCW) | `0.00300` (**< slop!**) | Single `Box` sensor from world AABB (`1.992 × 2.427`) |
| `shield` | `4` | Yes | `[140]` | No (CCW) | `0.00341` (**< slop!**) | Single `Box` sensor from world AABB (`2.412 × 2.572`, off `(0.007, 0.039)`) |
| `house` / `houseTall` | `6` | No | `[23]` | No (CCW) | `0.02439` | Convex decomposition (`earcut` / `poly-decomp` + merge to `≤ 8` verts/piece, CCW, drop area `< 1e-4`) |
| `HOUSE2` / `house 2` | `9` | No | `[24]` | No (CCW) | `0.03162` | Same convex decomposition (`≤ 8` verts/piece, CCW) |

*(Note: `house (id=930)` has `sx=1.3375, sy=1.3000`; all other houses have `sx=1.0, sy=1.0`.)*

**`CapsuleCollider2D` decomposition:**
Let `w = size.x * |sx|`, `h = size.y * |sy|`, `(cx, cy) = (offset.x * sx, offset.y * sy)`:
- `direction === 0` (`Vertical`, e.g. `snorlax_asleep` `size = (16.693, 17.634)`, `scale = 0.623`):
  - `r = w / 2`, `cylH = Math.max(0, h - w)` (if `cylH === 0`, emit a single `Circle` of radius `Math.max(w, h) / 2`).
  - Fixtures: `Circle(cx, cy + cylH/2, r)`, `Circle(cx, cy - cylH/2, r)`, `Box(r, cylH/2, Vec2(cx, cy), 0)`.
- `direction === 1` (`Horizontal`, e.g. `tree` ×7 `size = (16.951, 10.902)`, `scale = 0.843`):
  - `r = h / 2`, `cylW = Math.max(0, w - h)`.
  - Fixtures: `Circle(cx - cylW/2, cy, r)`, `Circle(cx + cylW/2, cy, r)`, `Box(cylW/2, r, Vec2(cx, cy), 0)`.

### 1.5 Explicit Mass Assignment (`m_Mass` vs Box2D Density)

**Do not** assign a default `density: 1` when creating fixtures with `m_UseAutoMass = false`. On `char`, solid box area is `1.9054 * 2.7123 = 5.168` u² — `density = 1` makes the player `5.17×` too heavy and breaks jumping!

Instead, for every dynamic body with `m_Mass = targetMass`:
- Sensors (`isTrigger: true`): always `density: 0`.
- Single solid fixture: `density: targetMass / shapeArea`, **or** (recommended for all single- or multi-fixture bodies) create solid fixtures with `density: 1` first, call `body.resetMassData()`, read `old = { mass: body.getMass(), center: body.getLocalCenter().clone(), I: body.getInertia() }`, then scale inertia proportionally:
  ```ts
  const safeMass = Math.min(targetMass, MAX_DYNAMIC_MASS); // see note below
  const scale = safeMass / Math.max(old.mass, 1e-6);
  body.setMassData({ mass: safeMass, center: old.center, I: old.I * scale });
  ```
- **Extreme mass caveat:** `anvil` has `m_Mass = 1,000,000` (`1e6`) and `snorlax_asleep` has `eventualMass = 99,999,999` (`1e8`). Kinematic `wavebit`s have infinite effective mass (`invMass = 0`), so they support both; however, interactions with `char` (`mass = 1`) produce mass ratios `> 10^6:1`. If testing reveals jitter or solver drift, clamp `MAX_DYNAMIC_MASS = 1000` (which is still functionally immovable relative to `char`).

### 1.6 Layer Collision Matrix & `ignoreCol` Filtering

From `meta.json` `layerCollisionMatrix`:
- Only layers `0` (`1,615` objects), `5` (UI Canvas/Text/healthBar, no colliders), and `9` (`char` + 3 collider-less `aura` children) exist in `level1.json`.
- Disabled bits (all other entries are `0xFFFFFFFF`):
  - Layer `8` (`0xFFFFFDFF`): disabled with `[9]`
  - Layer `9` (`0xFFFFFCFF`): disabled with `[8, 9]`
- Box2D `filterCategoryBits` / `filterMaskBits` are **16-bit** (layers `0..15`), so all used layers fit cleanly:
  ```ts
  filterCategoryBits: 1 << obj.layer,
  filterMaskBits: meta.layerCollisionMatrix[obj.layer] & 0xffff,
  ```
- **`ignoreCol`:** All `960` `wavebit`s have `ignoreCol.wave` pointing to `wave large basic 3` (`id=876`, leading chasing wave). Even though `wave large basic 3` is already a kinematic trigger (so no physical impulse ever happens against kinematic `wavebit`s anyway, and kinematic-kinematic pairs never collide in Box2D), maintain an optional `ignoredPairs` set and filter in `shouldCollide` / `contactFilter` for exact fidelity.

### 1.7 `PlatformEffector2D` One-Way Platform Math

All `10` `cloud platform`s share identical parameters:
- `m_BodyType = 1` (Kinematic), `rotationDeg = 0`, `scale = (0.15656, 0.15656)` (world Box size `2.9272 × 1.1033`, world offset `(-0.0155, -0.0777)`, top surface `platformTopY = cloud.y + 0.4739`).
- `m_UseOneWay = true`, `m_UseOneWayGrouping = false`, `m_SurfaceArc = 180.0`, `m_SideArc = 1.0`, `m_RotationalOffset = 0.0`, `m_UseColliderMask = true`, `m_ColliderMask = 0xFFFFFFFF`, `m_UseSideFriction = false`, `m_UseSideBounce = false`.

Because `planck.js` has no built-in effector, implement one-way pass-through in `pre-solve`:

```ts
world.on('pre-solve', (contact) => {
  const fA = contact.getFixtureA();
  const fB = contact.getFixtureB();
  const mA = getMeta(fA);
  const mB = getMeta(fB);
  if (!mA.isOneWay && !mB.isOneWay) return;
  if (mA.isOneWay && mB.isOneWay) { contact.setEnabled(false); return; }

  const platFixture = mA.isOneWay ? fA : fB;
  const otherFixture = mA.isOneWay ? fB : fA;
  const platMeta = mA.isOneWay ? mA : mB;
  const otherMeta = mA.isOneWay ? mB : mA;
  const platBody = platFixture.getBody();
  const otherBody = otherFixture.getBody();

  // Platform outward normal rotated by (bodyAngle + rotationalOffset).
  const angle = platBody.getAngle() + platMeta.rotOffsetRad; // 0 for all 10 clouds
  const upX = -Math.sin(angle);
  const upY = Math.cos(angle);

  // World manifold normal points from fixtureA -> fixtureB.
  const wm = contact.getWorldManifold(null);
  if (!wm) return;
  const sign = mA.isOneWay ? 1 : -1;
  const dotUp = sign * (wm.normal.x * upX + wm.normal.y * upY);
  const cosHalfArc = Math.cos((platMeta.surfaceArcDeg * Math.PI) / 360); // 0 for 180°

  // Combine normal test with previous-step bottom check to prevent corner snags
  // and allow jumping cleanly up through the platform from below.
  const platTopY = platBody.getPosition().y + platMeta.topRelY; // +0.4739 for clouds
  const otherPrevBottomY = otherMeta.prevBottomY;
  const eps = 0.08; // absorbs minor float penetration at 60 Hz

  const movingUp = otherBody.getLinearVelocity().y > 0.05;
  const cameFromAbove = otherPrevBottomY >= platTopY - eps;

  if (dotUp <= cosHalfArc || movingUp || !cameFromAbove) {
    contact.setEnabled(false);
  }
});
```

**Important details:**
- Record `prevBottomY` for dynamic bodies (especially `char`: `body.getPosition().y + 0 - 1.3561`) right **before** each `world.step()`.
- `contact.setEnabled(false)` only lasts for the current step — Box2D re-fires `pre-solve` every step while overlapping, which is exactly what we want.
- **Foot sensor trap:** Sensors skip `pre-solve`. When `char` jumps **up** through a cloud from underneath, the foot sensor overlaps the cloud — ignore a cloud in `isGrounded` whenever `char.vy > 0.05` or `charPrevBottomY < cloudTopY - 0.08` so rising through a cloud does not prematurely clear `jumping`.

---

## 2. Fixed-Timestep Simulation Architecture (60 Hz, Pure TS)

Zero Phaser, DOM, Canvas, `window`, or `localStorage` imports inside `src/sim/`.

```ts
export const FIXED_DT = 1 / 60;
export const MAX_STEPS_PER_FRAME = 5;
```

### 2.1 Host Loop, Catch-Up Cap, and Pause Rules

- Accumulate `rawDt = Math.min(Math.max(0, (now - last) / 1000), MAX_STEPS_PER_FRAME * FIXED_DT)`.
- Run `while (accumulator >= FIXED_DT && steps < MAX_STEPS_PER_FRAME) { sim.step(input, cameraBounds); accumulator -= FIXED_DT; steps++; }`.
- If `steps === MAX_STEPS_PER_FRAME` and `accumulator >= FIXED_DT`, clamp/discard excess accumulator (`accumulator = 0`) to prevent spiral-of-death lag after tab stalls.
- **Pause** the simulation (`rAF` does not advance `sim.step()` and resets `last` / `accumulator = 0` on resume) whenever:
  - `document.hidden === true` (`visibilitychange`)
  - Device is in **portrait** orientation (`innerHeight > innerWidth`)
- **When `isShopOpen === true`:** Stop advancing gameplay physics/wave timers (`waveXmotion` also explicitly zeroes velocity), and route input only to shop navigation (`left`, `right`, `down`, `up`/confirm).
- **Events queue:** `sim.step()` returns (or drains) pure typed events for the Phaser/Audio/UI shell: `{ type: 'sfx', clip: string }`, `{ type: 'shop' }`, `{ type: 'state', snapshot }`.

### 2.2 Per-Step Execution Order

1. **If `isShopOpen`:** skip physics step; return empty/shop events.
2. **Pre-step state snapshot:** save `prevBottomY` for dynamic bodies (for one-way clouds).
3. **Update `activateWhenRender` bodies:** promote any unactivated object whose sprite world AABB intersects `cameraBounds` from `static` → `dynamic` with `eventualMass` (safe — outside `world.step()`).
4. **Update `waveControllers` (91 pure JS structs):** advance `x` by `10 * FIXED_DT`, wrap if `x > levelLength`.
5. **Update `wavebit` kinematic velocities (960 bodies):** Lorentzian sum over all 91 controllers → `setLinearVelocity(0, vy)`.
6. **Update `waveXmotion` kinematic velocities (3 bodies):** `vx = 8`, `vy = 0.5 * Math.sin(totTime)`.
7. **Update player timers & input:** damage cooldown, independent buff timers, opposing-key horizontal run (`pos.x` + `setAwake(true)`), edge-triggered jump (`impulse` + `pos.y += 1`), self-righting & crush damage (`PhysicsTest`).
8. **Run `world.step(FIXED_DT, 8, 3)`:** contacts queue pickups, hazard hits, `GameOver`, and `killCol` destructions — **zero mutations inside callbacks**.
9. **Drain post-step queues:**
   - Apply `killCol` destructions (if player → open shop instead of destroying!).
   - Consume queued `PowerUp` pickups (single-consume guard, destroy sensor body, reset buff timer, emit SFX).
   - Process queued `GameOver` triggers → `openShop()`.
   - Process queued hazard hits → `takeDamage()` (respecting cooldown & `invulnerable`).
   - Update `char` `jumping` state from active `footContacts` (filtering out PowerUps, `GameOver`, `killCol`, and rising-through one-way clouds).
   - Check `player.hp === 0` → `openShop()`.
10. **Advance `totTime += FIXED_DT`.**

---

## 3. Exact Gameplay Rules by Script

### 3.1 `WaveMotion.cs` + `contMotion.cs` + `WaveControlScript.cs`

**Shipped serialized values vs C# defaults:**

| Field | C# Default | Shipped `level1.json` (ALL 91 controllers) |
| :--- | :---: | :---: |
| `WaveControlScript.waveHeight` | `5` | `5` |
| `WaveControlScript.waveWidth` | `5` | `5` |
| `WaveControlScript.velocity` | `3` | **`10`** |
| `WaveControlScript.baseHeight` | `0.0` | **`-4.52`** (`-4.519999980926514`) |
| `contMotion.xVelocity` | `10` (private) | `10` |
| `contMotion.levelLength` | `0` | **`1500`** |

**`WaveMotion.controls[]` check:** ALL `960` `wavebit`s in `level1.json` reference the **exact same 91 non-null controllers** (`0` nulls, `0` missing, `0` extra; `controls[0]` is `id=284`). Share a single `controllers: WaveController[]` array across all 960 `wavebit`s.

- **Controllers (`91`):** Start at `x ∈ [-3287.46, -34.70]`, `y = -8.47` (note: rightmost controller reaches `x = 0` at `~3.5 s` and wraps at `~153.5 s`; leftmost takes `~325 s` to reach `wavebit` region `x ∈ [-43.38, 1228.29]`). Each step:
  ```ts
  c.x += 10 * FIXED_DT;
  if (c.x > c.levelLength) { // 1500
    c.x = -20;
  }
  ```
- **Wavebits (`960`):** Initial `y = -4.4056`, `x ∈ [-43.38, 1228.29]` (median `dx = 1.30`, max gap `0.3083` — narrower than player width `1.91` and foot sensor `1.02`, though adjacent box edges can snag if moving horizontally right along a seam). Three vertical scales exist:
  - `954` wavebits: world box `1.3918 × 10.2387` (eq. top `y = 0.5994`)
  - `4` wavebits: world box `1.3918 × 12.1584` (eq. top `y = 1.5592`)
  - `2` wavebits: world box `1.3918 × 13.6782` (eq. top `y = 2.3191`)
- **Runtime overrides (`WaveMotion.Start()`):** `bodyType = 'kinematic'`, `gravityScale = 0`, `mass = 100`, `FreezePositionX | FreezeRotation`.
- **Exact vertical velocity formula (`WaveMotion.Update()`):**
  ```ts
  let goalHeight = 0;
  for (let i = 0; i < controllers.length; i++) {
    const c = controllers[i];
    const dx = wb.x - c.x;
    goalHeight += c.waveHeight / (1 + (dx * dx) / c.waveWidth); // Lorentzian, NOT (dx/w)^2!
  }
  const targetY = goalHeight + controllers[0].baseHeight; // -4.52
  const vy = (targetY - wb.y) * controllers[0].velocity;  // * 10
  wb.body.setLinearVelocity(planck.Vec2(0, vy));
  ```
  - At `FIXED_DT = 1/60` and `velocity = 10`, single-step gain is `10 / 60 = 1/6 < 1` (exponentially stable, no overshoot). Peak `goalHeight` at `t = 0` over the initial controller cluster is `5.776` (`waveTopY ≈ 6.38`).
  - Keep `wb.x` pinned to its initial `x` (kinematic bodies ignore forces, so `vx = 0` suffices).

### 3.2 `Player.cs` + `PlayerCollider.cs` + `PhysicsTest.cs`

**`char` (`id=358`, `tag=6`, `layer=9`) exact scene setup:**
- World spawn: `(-15.0080, 2.8181)`, `rot = 0`, `scale = (0.2, 0.2)`.
- `Rigidbody2D`: `dynamic`, `mass = 1.0`, `gravityScale = 1.0`, `linearDrag = 0.0`, `angularDrag = 50.0`, `constraints = 0` (rotation is **NOT** frozen!).
- **NO `PlayerCollider` GameObject exists in `level1.json` (`0` instances).** `PlayerCollider.cs` is an unused orphan script; `char` instead carries **two** `BoxCollider2D`s directly:
  - `BoxCollider2D[0]` (solid body): local off `(0.7847, 0.0)`, size `(9.5272, 13.5613)` → world off `(0.1569, 0.0)`, size `(1.9054, 2.7123)` (bottom at `y - 1.3561`, spawn bottom `= 1.4620`).
  - `BoxCollider2D[1]` (foot sensor, `isTrigger = true`): local off `(-1.0803, -6.6190)`, size `(5.1009, 1.6694)` → world off `(-0.2161, -1.3238)`, size `(1.0202, 0.3339)` (bottom at `y - 1.4907`, extends `0.1346` below main body; spawn bottom `= 1.3274`, `~0.73 u` above wave equilibrium top `0.5994`).
- **Child aura order (`m_Children` verified):**
  - `child[0]`: `aura` (`id=740`) → `ShieldPowerUp` (`cyan`, enabled while `shieldTimer > 0`)
  - `child[1]`: `aura (1)` (`id=552`) → `JumpPowerUp` (`magenta`, enabled while `jumpTimer > 0`)
  - `child[2]`: `aura (2)` (`id=1098`) → `SpeedPowerUp` (`yellow`, enabled while `speedTimer > 0`)
- **Input keys:** C# defaults are Arrow keys, **overridden in `level1.json` to WASD** (`up=119 'w'`, `down=115 's'`, `left=97 'a'`, `right=100 'd'`). Bind **both** Arrow keys and WASD (plus touch controls) to the same abstract input state `{ left, right, jumpJustPressed, downJustReleased }`.

**Base stats (private unserialized fields in `Player.cs`):**
- `baseVelocity = 5.0` u/s (`effectiveSpeed = 5 * 1.25^purchases[3] * (speedTimer > 0 ? 1.5 : 1)`)
- `baseJumpForce = 10.0` (`effectiveJumpForce = 10 * 1.25^purchases[1] * (jumpTimer > 0 ? 1.5 : 1)`)
- `maxHealth = 100.0 * 1.25^purchases[2]`, starts at `health = maxHealth`
- `coolDownTime = 3.0` s, starts at `damagedElapsed = 3.0` (not hurt-immune at spawn)

**Opposing-key horizontal movement (fixes shipped `Player.cs` bug):**
Shipped `Player.cs` used `else if` chains and never cleared `mostRecentDirection` on key-up — releasing Left while still holding Right froze the player. Fix cleanly:
```ts
if (input.leftJustPressed) { lastDir = -1; facingRight = false; }
if (input.rightJustPressed) { lastDir = 1; facingRight = true; }
let moveDir = 0;
if (input.leftHeld && input.rightHeld) {
  moveDir = lastDir;
} else if (input.leftHeld) {
  moveDir = -1;
  facingRight = false;
} else if (input.rightHeld) {
  moveDir = 1;
  facingRight = true;
}
```
Apply run speed **directly on `pos.x`** (matching `Player.cs`):
```ts
const pos = playerBody.getPosition().clone();
if (moveDir !== 0) {
  pos.x += moveDir * effectiveSpeed * FIXED_DT;
}
```
Keep the Box2D body awake with `playerBody.setAwake(true)`. **Do not** mirror `char`'s fixture offsets inside Box2D when `facingRight` changes (mirror only the rendered sprite via `flipX`) — flipping an off-center box (`+0.1569`) by `0.314 u` in place can embed it into adjacent wave/house walls.

**Jump:**
- Edge-triggered (`jumpJustPressed && !jumping`):
  - `jumping = true`
  - `playerBody.applyLinearImpulse(planck.Vec2(0, effectiveJumpForce), playerBody.getWorldCenter(), true)` (with `mass = 1`, adds `Δvy = effectiveJumpForce`)
  - `pos.y += 1.0` (matches shipped `Player.cs` instant +1 u hop!)
  - Apply final `pos`: `playerBody.setTransform(pos, playerBody.getAngle())` and `playerBody.setAwake(true)` before `world.step()`.
  - *(Caveat: if directly underneath a solid ceiling/house, `pos.y += 1.0` can nudge the player into it — faithful to Unity, optionally clamp against an upward raycast if desired.)*
- `fallingSprite` state when `playerBody.getLinearVelocity().y < -1.0`; `jumpSprite` on jump; `returnSprite` on landing; run animation active when `moveDir !== 0 && !jumping` (Unity sets `animator.speed = 0.8 * velocity` in `Start()`).

**Grounded check (`footSensor`):**
- Track `footContacts: Set<planck.Fixture>` across `begin-contact` (only if `contact.isTouching()`) and `end-contact`.
- Exclude from `footContacts`:
  - Any `PowerUp` (`Coin`, `SpeedPowerUp`, `JumpPowerUp`, `ShieldPowerUp`) — touching a pickup mid-air must **NOT** ground the player!
  - Any `GameOver` trigger (`wave large basic 3`)
  - Any `killCol` body
- Also ignore any `isOneWay` cloud currently being passed from below (`vy > 0.05` or `prevBottomY < cloudTopY - 0.08`).
- Prune any fixture whose body is destroyed when processing `killCol` / pickup removals.
- Whenever eligible active `footContacts.length > 0`, set `jumping = false`.

**Self-righting & crush damage (`PhysicsTest.cs`):**
Normalize `angleDeg = normalizeDeg(playerBody.getAngle() * 180 / Math.PI)` to `(-180, 180]`:
```ts
if (angleDeg < -10) {
  playerBody.setTransform(playerBody.getPosition(), ((angleDeg + 3) * Math.PI) / 180);
} else if (angleDeg > 10) {
  playerBody.setTransform(playerBody.getPosition(), ((angleDeg - 3) * Math.PI) / 180);
}
if (Math.abs(angleDeg) > 86) {
  // Original PhysicsTest.cs omitted clamping and shop trigger (softlock bug) — fixed here:
  health = Math.max(0, health - 1); // 1 HP/step at 60 Hz, bypasses hazard cooldown & shield
  if (health === 0) queueShopOpen();
}
```
*(In `PhysicsTest.cs`, `timer = 5` and `fellDownlikeAbitch` are unused dead fields.)*

**Hazard collision & damage immunity:**
- `40` physical hazards carry `tag === 20000`: `spike rock` ×14 (circle, `r=9.075`), `assasin rock` ×5 (circle, `r=9.075`; 3 have `mass=1`, 2 have `mass=25`), `saw` ×12 (box), `shark` ×9 (box; `shark (4)` has negative `sx`). Note: `Canvas` also accidentally carries `tag === 20000` in `level1.json` (no collider/RB — ignore!).
- Trigger on **both** `enter` and `stay` (in `planck.js`, track active `hazardContactCount > 0` across `begin-contact`/`end-contact` and evaluate every step so staying pinned against a hazard hurts again every `3.0` s!).
- If `damagedElapsed < coolDownTime` (`3.0` s): increment `damagedElapsed += FIXED_DT`, sprite `alpha = 0.3`. When `damagedElapsed >= 3.0`, sprite `alpha = 1.0`.
- On hazard contact while `damagedElapsed >= 3.0 && shieldTimer <= 0`:
  - `health = Math.max(0, health - 10)`
  - `damagedElapsed = 0`, sprite `alpha = 0.3`
  - Emit `{ type: 'sfx', clip: 'hurt' }` (note: Unity `Player.hurtSound` points to `m_FileID: 2, m_PathID: 122`)
  - If `health === 0`, emit `{ type: 'shop' }` and set `isShopOpen = true`.

### 3.3 `waveXmotion.cs` + `GameOver.cs`

Three kinematic chasing waves (`m_BodyType = 1`, `m_Constraints = 4`, `EdgeCollider2D` `isTrigger = true`):

| Object | `id` | Start `(x, y)` | Scale `(sx, sy)` | `animSpeed` | World Edge Segment |
| :--- | :---: | :---: | :---: | :---: | :--- |
| `wave large basic 3` (lead) | `876` | `(-30.44, 14.90)` | `(4.722, 3.820)` | `0.10` | `(-74.525, 180.059)` → `(-31.866, -4.070)` |
| `wave large basic 3 (1)` | `1112` | `(-51.80, 14.90)` | `(4.722, 3.820)` | `0.09` | `(-95.884, 180.059)` → `(-47.618, -2.107)` |
| `wave large basic 3 (2)` | `419` | `(-51.60, 21.80)` | `(6.503, 5.261)` | `0.00` | `(-112.314, 249.264)` → `(-45.840, -1.623)` |

- Motion (`waveXmotion.Update()`):
  - When `!isShopOpen`: `vx = 8`, `vy = 0.5 * Math.sin(totTime)` (`adjustedXVel` is computed and **unused** in the shipped script!).
  - When `isShopOpen`: `vx = 0`, `vy = 0`.
- Trigger (`GameOver.OnTriggerEnter2D`): When `char` (`tag === 6`) touches any of the 3 edge triggers, set `isShopOpen = true` and emit `{ type: 'shop' }`. (At `t = 0`, the leading edge sits at `x ≈ -33.46` at player height `y = 2.82`, `18.45 u` behind spawn `x = -15.01` — closing at `8 u/s` idle or `3 u/s` running at base speed.)
- Optional anti-tunnel guard: if `player.x` is ever strictly behind the leading edge's interpolated X at `player.y` (while `player.y` is within edge Y bounds), also trigger shop.

### 3.4 `activateWhenRender.cs`

`16` falling props/houses:
- `13` start `static` (`m_BodyType = 2`): `houseTall` (`1000`), `house (1)` (`1000`), `house` (`100`), `house (2..4)` (`100`), `house 2` (`200`), `HOUSE2` (`200`), `HOUSE2 (1..4)` (`200`), `snorlax_asleep` (`99999999`).
- `3` start `dynamic` (`m_BodyType = 0`) already in `level1.json`: `HOUSE2 (5)`, `HOUSE2 (6)`, `HOUSE2 (7)` (all `eventualMass = 200`). Preserve their initial dynamic state (or activate immediately).
- Each step before `world.step()`, for each unactivated `static` prop, test sprite world AABB intersection against `cameraBounds` (`cameraMotion.cs`: `camX = player.x + camWidth / 4`, `camY = player.y + 2`, `camHeight = 21.1684`, `camWidth = camHeight * aspect`).
- On first overlap: latch `activated = true` (never reverts to static!), call `body.setDynamic()`, scale mass data to `eventualMass` (§1.5), and wake it.

### 3.5 `killCol.cs`

`3` static `CircleCollider2D` objects (no `Rigidbody2D`, `isTrigger = false`, positioned far behind the chasing wave):
- `id=282`: `(-88.93, 15.91)`, world radius `19.376`
- `id=715`: `(-57.54, 10.62)`, world radius `14.068`
- `id=1405`: `(-78.90, 10.62)`, world radius `14.068`
- Behavior: On contact with any dynamic body, queue it for destruction after `world.step()`. **Softlock fix:** if the colliding body is `char`, do **not** destroy the player — emit `{ type: 'shop' }` and set `isShopOpen = true`! (And clear any destroyed body's fixtures from `footContacts` / `hazardContacts`.)

### 3.6 `PowerUp` Subclasses (`Coin`, `SpeedPowerUp`, `JumpPowerUp`, `ShieldPowerUp`)

All `82` pickups have **no `Rigidbody2D`** (static bodies), `isTrigger = true`, and a single-consume `picked` flag so they can never fire twice before post-step body removal:

| Subclass | Count | Audio Clip | Effect | Aura Child |
| :--- | :---: | :--- | :--- | :--- |
| `Coin` | `69` | `coinpickup` | `coins += 1`; remove body once | None |
| `SpeedPowerUp` | `6` | `Powerup` | `speedTimer = 5.0` s (`speed × 1.5`) | `child[2]` (`yellow`) |
| `JumpPowerUp` | `3` | `Powerup` | `jumpTimer = 5.0` s (`jumpForce × 1.5`) | `child[1]` (`magenta`) |
| `ShieldPowerUp` | `4` | `Powerup` | `shieldTimer = 5.0` s (`invulnerable = true`) | `child[0]` (`cyan`) |

**Overlapping-pickup bug fix:** Shipped `SpeedPowerUp.cs` / `JumpPowerUp.cs` saved `oldSpeed`/`oldJumpForce` on pickup and restored it after `5 s`, causing overlapping pickups to leave boosts **permanently stuck at ×1.5** (and overlapping `ShieldPowerUp`s to drop invulnerability early). Fix using **independent timers per buff type** computed purely from the upgraded base stats:
- Re-picking a buff resets its timer to `5.0` s (no stacking to `×2.25`, no stuck boosts, no premature expiry).
- Decrement active timers by `FIXED_DT` every gameplay step while `!isShopOpen`.
- Aura enabled iff its timer `> 0`.
- Touching any pickup mid-air must **never** ground the player (§3.2).

### 3.7 `ShopScript.cs` + `ShopOptionScript.cs` + `PlayerInfo.cs`

**Shipped serialized values vs C# defaults:**

| Field | C# Default | Shipped `level1.json` |
| :--- | :---: | :---: |
| `ShopOptionScript.maxPurchases` | `4` | **`5`** on ALL 4 children (matches 5 `stateImages` & plan spec!) |
| `ShopScript.wiggleHeight` | `5.0` | **`0.01`** (parent `shope` `scaleY = 125.05` → `~1.25` world u) |
| `ShopScript.wiggleSpeed` | `3.0` | `3.0` |

**Exact child order (`PlayerInfo.purchases[i]` & `GetPurchases()` / `RestoreStore()`):**
- `child[0]` (`shope (1)`): `type = 0` (`EXIT`), `1` state image
- `child[1]` (`shope (3)`): `type = 1` (`JUMPS`), `5` state images, `shopOptions[0]`
- `child[2]` (`shope (2)`): `type = 2` (`HEALTH`), `5` state images, `shopOptions[1]`
- `child[3]` (`shope (4)`): `type = 3` (`SPEED`), `5` state images, `shopOptions[2]`

**Audio clips on `shope` (matched by `pathId`):** `buy` → `buy`, `noBuy` → `nobuy`, `scream` → `wilhelm-scream` (played once when shop opens per run via `screamed` flag).

**Pricing, caps, and compounding (plan spec & shipped `level1.json` both require `maxPurchases = 5`):**
- Valid purchase counts `timesBought ∈ {0, 1, 2, 3, 4}` (max `5` total purchases per upgrade).
- Price formula: `cost = 10 * 2 ** timesBought` → **`10, 20, 40, 80, 160`**.
- Compounding stat multiplier per purchase: `× 1.25 ** timesBought`:
  - `JUMPS` (`type 1`): `10` → `12.5, 15.625, 19.53125, 24.4140625, 30.517578125`
  - `HEALTH` (`type 2`): `100` → `125, 156.25, 195.3125, 244.140625, 305.17578125`
  - `SPEED` (`type 3`): `5` → `6.25, 7.8125, 9.765625, 12.20703125, 15.2587890625`
- On `EXIT` (`type 0`): persist `{ coins, purchases }` and reload/reset the level cleanly (`health = maxHealth`, all timers/velocities/bodies reset, `purchases` and `coins` restored).
- Navigation: `left`/`right` cycles `shopOptions[0..2]` (`exit = false`), `down` (note: shipped `ShopScript.cs` checks `GetKeyUp(down)`) selects `exit = true`, `up` (or tap/confirm) executes selected option. (In shipped C#, `num2` is computed from `shopOptions[position]` even when `exit` is true, harmless because case `0` ignores `num2`.)

**`localStorage` persistence & corrupt/missing fallback (outside `src/sim/`):**
```ts
const DEFAULT_SAVE = { coins: 0, purchases: [0, 0, 0, 0] as [number, number, number, number] };
export function loadSave(storage: Storage | null, key = 'waveworld_save_v1') {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return { ...DEFAULT_SAVE, purchases: [0, 0, 0, 0] };
    const parsed = JSON.parse(raw);
    const coins = Number.isFinite(parsed?.coins) ? Math.max(0, Math.floor(parsed.coins)) : 0;
    const arr = Array.isArray(parsed?.purchases) ? parsed.purchases : [];
    const purchases = [0, 1, 2, 3].map((i) => {
      const n = arr[i];
      return Number.isFinite(n) ? Math.min(5, Math.max(0, Math.floor(n))) : 0;
    }) as [number, number, number, number];
    return { coins, purchases };
  } catch {
    return { ...DEFAULT_SAVE, purchases: [0, 0, 0, 0] };
  }
}
```
Wrap `setItem` in `try/catch` as well (private browsing / quota errors must not crash exit).

### 3.8 Unused Shipped Scripts (Do Not Port)
- `PlayerCollider.cs` (`0` instances in `level1.json`)
- `Dholder.cs`, `DialogManager.cs` (`0` instances)
- `ButtonController.cs` (`0` instances; title-screen helper)
- `cameraMotion.cs` and `Parallaxing.cs` belong in the Phaser renderer (not physics sim).

---

## 4. `planck.js` / Box2D Pitfalls Checklist

1. **World lock during `world.step()`:** Never call `createBody`, `destroyBody`, `createFixture`, `destroyFixture`, `setPosition`, `setTransform`, `setDynamic`/`setStatic`/`setKinematic`, `setMassData`, or `setActive` inside `begin-contact`, `end-contact`, `pre-solve`, or `post-solve`. Queue all mutations and drain strictly before/after `world.step()`.
2. **`setPosition` vs `setTransform`:** In `planck.js`, `setPosition(v)` simply calls `setTransform(v, getAngle())`. Neither wakes a sleeping body (`setAwake(true)` is mandatory!) and neither produces contact velocity for carrying/friction. Use `setLinearVelocity` for `wavebit` and `waveXmotion`; use `setTransform` + `setAwake(true)` + `allowSleep: false` only for `char`'s direct `pos.x` run and `+1` jump offset.
3. **Kinematic collision rules:** Kinematic bodies (`wavebit`, `cloud platform`, `wave large basic 3`) **only** collide with `dynamic` bodies — never with `static` or other `kinematic` bodies. (`m_UseFullKinematicContacts` is `false` on all shipped bodies.)
4. **Polygon limits & degeneracy:** `planck.Polygon` enforces `3 ≤ verts ≤ 8`, strict convexity, CCW winding (`signedArea > 0`), and vertex separation `> b2_linearSlop` (`0.005`). All `97` `PolygonCollider2D`s in `level1.json` fail raw import (concave, 14–140 verts, PowerUp edges down to `0.003`). Replace PowerUp sensors with AABB `Box`es; convex-decompose houses into `≤ 8`-vert CCW polygons and discard tiny degenerate triangles.
5. **Half-extents in `planck.Box`:** `planck.Box(hx, hy, center, angle)` expects **half-width / half-height** — forgetting `/ 2` makes every box `4×` too large in area.
6. **Negative scale winding:** Reflecting `(x, y)` by negative `scaleX` or `scaleY` (when `sx * sy < 0`) flips CCW → CW and crashes/rejects `planck.Polygon`. Always reverse vertex order after scaling when `sx * sy < 0`, and multiply box/circle/capsule `offset` by **signed** `(sx, sy)`.
7. **Default body type & friction:** `planck.createBody()` defaults to **`'static'`** (not `'dynamic'`) and uses string types (`'static' | 'kinematic' | 'dynamic'`). Default `friction` is `0.2` in `planck.js` vs `0.4` in Unity 5.5 — pass `{ friction: 0.4, restitution: 0.0 }` explicitly on solid fixtures.
8. **Auto-mass trap:** Assigning `density: 1` on `char` gives mass `5.17` instead of `1.0`, making jumps `5×` too short. Set `density: 0` on sensors and explicitly scale `setMassData({ mass, center, I })` (§1.5).
9. **Sensor contacts & `isTouching()`:** `pre-solve` and `post-solve` do **not** fire on sensors. In `begin-contact`, always guard with `if (!contact.isTouching()) return;` (Box2D can invoke it for AABB-only proximity). Track active contact sets per fixture rather than assuming a Unity-style `OnTriggerStay2D` callback, and prune destroyed fixtures.
10. **Body `origin` vs `center of mass`:** `body.getPosition()` matches Unity's `transform.position` (body origin), whereas `body.getWorldCenter()` includes fixture offsets. Apply `applyLinearImpulse` at `body.getWorldCenter()` so jumping induces zero unintended torque on `char`'s off-center body box (`+0.1569` X offset!).
11. **`setMassData` inertia:** Never pass `I: 0` on a rotating dynamic body; always preserve `center` and scale `old.I * (targetMass / old.mass)`.
12. **Layer bitmask width:** Box2D `filterCategoryBits` / `filterMaskBits` are 16-bit (`0..15`), whereas Unity supports 32 layers (`0..31`). Mask with `& 0xffff` (safe here: used layers are `0`, `5`, `9`).
13. **Zero DOM/Phaser references in `userData`:** Store only plain metadata (`{ entityId, kind, isFootSensor, isPowerUp, isGameOver, isKillCol, isHazard, isOneWay, ... }`) on fixtures/bodies so the sim runs headlessly in Node/Vitest at 60 Hz for deterministic regression testing.
14. **Angle wrapping in `PhysicsTest`:** `body.getAngle()` grows unboundedly across full rotations; always wrap `angleDeg` into `(-180, 180]` before comparing against `±10°` and `±86°`.
15. **`wavebit` seam snagging:** `359` gaps up to `0.3083 u` exist between adjacent `wavebit` boxes. Because `char` moves directly via `pos.x`, a rising/falling wave neighbor can occasionally expose a vertical side face during horizontal travel — test running across fast crests in headless sim and smooth with tiny corner rounding or beveled top if snagging harms playability (keeping collision width faithful).
