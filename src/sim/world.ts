import planck from 'planck';
import type { LevelData, PickupKind } from '../data/types';
import {
  DEFAULT_LAYER_COLLISION_MATRIX,
  UNITY_DEFAULT_FRICTION,
  UNITY_DEFAULT_RESTITUTION,
  aabbOverlaps,
  applyExplicitMass,
  buildPlanckShape,
  computeLocalBounds,
  computeSolidBottomRelY,
  createFixtureMeta,
  degToRad,
  getEdgeXAtY,
  getFixtureFilter,
  getWorldBounds,
  inferPickupKind,
  isPlayerEntity,
  normalizeAngleDeg,
  shouldEnableOneWayContact,
  syncEntityStateFromBody,
  type EntityRuntime,
  type FixtureMeta,
  type Input,
  type SimEntity,
  type SimEvent,
  type ViewBounds,
} from './entities';
import { BUMP_ANIM_SEC, PlayerController, type PlayerState } from './player';
import { buy, cloneSave, type Save, type ShopItem } from './shop';
import {
  computeWaveBitVy,
  createWaveControllers,
  resolveWaveParams,
  stepWaveControllers,
  type WaveControllerState,
} from './waves';

export const FIXED_DT = 1 / 60;
export const MAX_STEPS_PER_FRAME = 5;
export const CHASING_WAVE_START_VX = 6.8;
export const CHASING_WAVE_MAX_VX = 9.4;
export const CHASING_WAVE_RAMP_SEC = 45;
export const CHASING_WAVE_RUBBERBAND_GAP = 45;
export const CHASING_WAVE_RUBBERBAND_GAIN = 0.05;
export const CHASING_WAVE_RUBBERBAND_MAX = 2.2;
export const CHAOTIC_PROP_MAX_MASS = 15;
export const CHAOTIC_PROP_RESTITUTION = 0.36;
export const PROP_KNOCK_COOLDOWN_SEC = 0.25;
export const WAVE_POP_COOLDOWN_SEC = 0.35;
export const WAVE_POP_MIN_VY = 2.2;
export const CHAIN_KNOCK_MIN_SPEED = 6.0;
export const HEAVY_IMPACT_COOLDOWN_SEC = 0.45;
export const HEAVY_IMPACT_MIN_MASS = 50;
export const HEAVY_IMPACT_MIN_SPEED = 4.5;
export const COIN_MAGNET_RADIUS = 4.2;
export const COIN_MAGNET_PULL_SPEED = 22;
export const COIN_MAGNET_COLLECT_RADIUS = 1.6;

const NON_KNOCKABLE_PROP_KINDS = new Set(['tree']);

function isChaoticPropMeta(meta: FixtureMeta): boolean {
  return (
    !meta.isPlayer &&
    !meta.isSensor &&
    !meta.isHazard &&
    meta.kind !== 'wavebit' &&
    !meta.isChasingWave &&
    !meta.isKillZone &&
    !meta.isOneWay &&
    meta.pickupKind === undefined &&
    !NON_KNOCKABLE_PROP_KINDS.has(meta.kind.toLowerCase())
  );
}

function clampBodyVelocity(
  body: planck.Body,
  maxAbsVx: number,
  maxAbsVy: number,
  tmpVel: planck.Vec2,
): void {
  const v = body.getLinearVelocity();
  const clampedVx = Math.max(-maxAbsVx, Math.min(maxAbsVx, v.x));
  const clampedVy = Math.max(-maxAbsVy, Math.min(maxAbsVy, v.y));
  if (clampedVx !== v.x || clampedVy !== v.y) {
    tmpVel.set(clampedVx, clampedVy);
    body.setLinearVelocity(tmpVel);
  }
}

export type SimSnapshot = {
  time: number;
  player: PlayerState;
  waveControllers: { x: number; y: number }[];
  shop: Save;
  entities: Array<{
    id: number;
    kind: string;
    x: number;
    y: number;
    rotationDeg: number;
    alive: boolean;
    body: SimEntity['body'];
  }>;
};

export interface Sim {
  readonly world: planck.World;
  readonly player: PlayerState;
  readonly entities: SimEntity[];
  readonly waveControllers: WaveControllerState[];
  readonly shop: Save;
  readonly time: number;
  step(input: Input, viewBounds?: ViewBounds): SimEvent[];
  getEntity(id: number): SimEntity | undefined;
  getState(): SimSnapshot;
  openShop(): void;
  buyUpgrade(item: ShopItem): boolean;
}

export function createSim(level: LevelData, initialSave?: Save): Sim {
  const shopState = cloneSave(initialSave);
  const waveParams = resolveWaveParams(level.waveParams);
  const waveControllers = createWaveControllers(level.waveControllers ?? [], waveParams);
  const layerMatrix =
    level.layerCollisionMatrix && level.layerCollisionMatrix.length >= 16
      ? level.layerCollisionMatrix
      : DEFAULT_LAYER_COLLISION_MATRIX;

  const world = new planck.World({
    gravity: new planck.Vec2(0, level.gravity ?? -9.81),
  });

  const runtimes: EntityRuntime[] = [];
  const runtimeById = new Map<number, EntityRuntime>();
  const entities: SimEntity[] = [];
  const entityById = new Map<number, SimEntity>();
  const waveBitRuntimes: EntityRuntime[] = [];
  const chasingWaveRuntimes: EntityRuntime[] = [];
  const coinRuntimes: EntityRuntime[] = [];
  const killChildLinks: Array<{ runtime: EntityRuntime; parent: EntityRuntime }> = [];
  const visualChildLinks: Array<{
    runtime: EntityRuntime;
    parent: EntityRuntime;
    localDx: number;
    localDy: number;
    localRotDeg: number;
  }> = [];
  const activateWhenRenderRuntimes: EntityRuntime[] = [];
  const ignoredPairs = new Set<number>();
  const numPairKey = (a: number, b: number): number => (a < b ? a * 1_000_000 + b : b * 1_000_000 + a);
  const tmpVel = new planck.Vec2(0, 0);
  const zeroVec = new planck.Vec2(0, 0);

  let playerRuntime: EntityRuntime | null = null;

  // First pass: create bodies and entities
  for (const def of level.entities) {
    const isPlayer = isPlayerEntity(def);
    const isWaveBit = def.isWaveBit === true || def.kind === 'wavebit';
    const isChasingWave = def.chasingWave != null;
    const isKillZone = def.killZone === true || def.kind === 'killcollider';
    const pickupKind = inferPickupKind(def);

    const hasShapes = def.shapes.length > 0;
    const isStaticAwaitActivation =
      !isPlayer &&
      def.eventualMass !== undefined &&
      def.eventualMass > 0 &&
      def.body === 'static';

    // Determine Box2D body type
    let planckType: 'dynamic' | 'kinematic' | 'static' | null = null;
    if (hasShapes && !def.isShopUi) {
      if (isWaveBit || isChasingWave) {
        planckType = 'kinematic';
      } else if (isKillZone) {
        // Parented killcolliders become kinematic so they travel with their chasing wave
        planckType = def.parentId !== undefined ? 'kinematic' : 'static';
      } else if (pickupKind !== undefined) {
        planckType = 'static';
      } else if (def.body === 'dynamic') {
        planckType = 'dynamic';
      } else if (def.body === 'kinematic') {
        planckType = 'kinematic';
      } else if (def.body === 'static') {
        planckType = 'static';
      } else if (def.body === 'none' && isKillZone) {
        planckType = 'static';
      }
    }

    let body: planck.Body | null = null;
    const fixtures: planck.Fixture[] = [];

    if (planckType !== null) {
      const targetMass =
        planckType === 'dynamic'
          ? def.eventualMass !== undefined && def.eventualMass > 0 && !isStaticAwaitActivation
            ? def.eventualMass
            : def.mass > 0
              ? def.mass
              : 1
          : 0;
      const isChaoticDynamicProp =
        planckType === 'dynamic' &&
        !isPlayer &&
        !def.hazard &&
        !isWaveBit &&
        !isChasingWave &&
        !isKillZone &&
        pickupKind === undefined &&
        def.mass > 0 &&
        def.mass <= CHAOTIC_PROP_MAX_MASS &&
        targetMass <= CHAOTIC_PROP_MAX_MASS &&
        !(def.eventualMass !== undefined && def.eventualMass > CHAOTIC_PROP_MAX_MASS) &&
        !NON_KNOCKABLE_PROP_KINDS.has(def.kind.toLowerCase());

      body = world.createBody({
        type: planckType,
        position: new planck.Vec2(def.x, def.y),
        angle: degToRad(def.rotationDeg ?? 0),
        gravityScale: isWaveBit ? 0 : (def.gravityScale ?? 1),
        linearDamping: def.linearDrag ?? 0,
        angularDamping: def.angularDrag ?? (isPlayer ? 50 : 0.05),
        fixedRotation: isWaveBit || isChasingWave || Boolean(def.freezeRotation),
        allowSleep: !isPlayer,
        bullet: isPlayer,
        awake: true,
        active: true,
      });

      const filter = getFixtureFilter(def.layer, layerMatrix);

      for (const shapeDef of def.shapes) {
        const shape = buildPlanckShape(shapeDef);
        if (!shape) continue;

        const meta = createFixtureMeta(
          def,
          shapeDef,
          isPlayer,
          isWaveBit,
          isChasingWave,
          isKillZone,
          pickupKind,
        );

        const isSensor = meta.isSensor;
        const fixture = body.createFixture({
          shape,
          isSensor,
          density: isSensor ? 0 : planckType === 'dynamic' || isStaticAwaitActivation ? 1 : 0,
          friction: isSensor ? 0 : isPlayer ? 0.12 : UNITY_DEFAULT_FRICTION,
          restitution: isSensor
            ? 0
            : isChaoticDynamicProp && !meta.isOneWay
              ? CHAOTIC_PROP_RESTITUTION
              : UNITY_DEFAULT_RESTITUTION,
          filterCategoryBits: filter.filterCategoryBits,
          filterMaskBits: filter.filterMaskBits,
          userData: meta,
        });
        fixtures.push(fixture);
      }

      if (planckType === 'dynamic') {
        applyExplicitMass(body, targetMass);
      } else if (isWaveBit) {
        body.setGravityScale(0);
      }
    }

    const solidBottomRelY = computeSolidBottomRelY(def.shapes);
    const localBounds = computeLocalBounds(def);

    let chasingEdgeLocal: [planck.Vec2, planck.Vec2] | undefined;
    if (isChasingWave) {
      for (const s of def.shapes) {
        if (s.kind === 'edge' && s.points && s.points.length >= 2) {
          const [ox, oy] = s.offset;
          chasingEdgeLocal = [
            new planck.Vec2(s.points[0][0] + ox, s.points[0][1] + oy),
            new planck.Vec2(s.points[s.points.length - 1][0] + ox, s.points[s.points.length - 1][1] + oy),
          ];
          break;
        }
      }
    }

    const state: SimEntity = {
      id: def.id,
      kind: def.kind,
      x: def.x,
      y: def.y,
      rotationDeg: def.rotationDeg ?? 0,
      alive: true,
      body: def.body,
      active: !isStaticAwaitActivation,
      sprite: def.sprite,
      animClip: def.animClip,
      animSpeed: def.animSpeed,
      isWaveBit,
      pickupKind,
      chasingWave: def.chasingWave,
      parallaxScale: def.parallaxScale,
      z: def.z,
      isShopUi: Boolean(def.isShopUi),
      hazard: Boolean(def.hazard) && !isWaveBit && !isChasingWave,
      killZone: isKillZone,
      parentId: def.parentId,
      eventualMass: def.eventualMass,
      shopOption: def.shopOption,
      rawName: def.rawName,
      playerSprites: def.playerSprites,
      auraSprites: def.auraSprites,
    };

    const runtime: EntityRuntime = {
      def,
      state,
      body,
      fixtures,
      isPlayer,
      isWaveBit,
      isChasingWave,
      isKillZone,
      pickupKind,
      activated: !isStaticAwaitActivation,
      prevBottomY: def.y + solidBottomRelY,
      prevVx: 0,
      prevVy: 0,
      solidBottomRelY,
      localBounds,
      chasingEdgeLocal,
      prevChasingX: def.x,
      prevChasingY: def.y,
    };

    if (body) {
      body.setUserData(runtime);
    }

    runtimes.push(runtime);
    runtimeById.set(def.id, runtime);
    entities.push(state);
    entityById.set(def.id, state);

    if (isPlayer) playerRuntime = runtime;
    if (isWaveBit) waveBitRuntimes.push(runtime);
    if (isChasingWave) chasingWaveRuntimes.push(runtime);
    if (pickupKind === 'coin') coinRuntimes.push(runtime);
    if (isStaticAwaitActivation) activateWhenRenderRuntimes.push(runtime);
  }

  // Second pass: link child killcolliders & visual attachments and populate ignoredPairs
  for (const rt of runtimes) {
    if (rt.def.ignoreIds) {
      for (const otherId of rt.def.ignoreIds) {
        ignoredPairs.add(numPairKey(rt.def.id, otherId));
      }
    }
    if (rt.isWaveBit) {
      for (const cw of chasingWaveRuntimes) {
        ignoredPairs.add(numPairKey(rt.def.id, cw.def.id));
      }
    }
    if (rt.isKillZone && rt.def.parentId !== undefined) {
      const parent = runtimeById.get(rt.def.parentId);
      if (parent && parent.isChasingWave) {
        killChildLinks.push({ runtime: rt, parent });
        // Ensure child killcollider is kinematic so it moves with its parent chasing wave
        if (rt.body && rt.body.getType() !== 'kinematic') {
          rt.body.setKinematic();
        }
      }
    } else if (!rt.body && !rt.def.isShopUi && rt.def.parentId !== undefined) {
      const parent = runtimeById.get(rt.def.parentId);
      if (parent) {
        const a0 = degToRad(parent.def.rotationDeg ?? 0);
        const dx0 = rt.def.x - parent.def.x;
        const dy0 = rt.def.y - parent.def.y;
        const c0 = Math.cos(-a0);
        const s0 = Math.sin(-a0);
        visualChildLinks.push({
          runtime: rt,
          parent,
          localDx: dx0 * c0 - dy0 * s0,
          localDy: dx0 * s0 + dy0 * c0,
          localRotDeg: (rt.def.rotationDeg ?? 0) - (parent.def.rotationDeg ?? 0),
        });
      }
    }
  }
  const waveBitLastVy = new Float64Array(waveBitRuntimes.length);

  const playerController = new PlayerController(
    playerRuntime?.body ?? null,
    playerRuntime?.def.x ?? 0,
    playerRuntime?.def.y ?? 0,
    playerRuntime?.def.rotationDeg ?? 0,
    shopState,
  );

  // Contact tracking sets (zero mutations performed inside Box2D callbacks!)
  const footContacts = new Set<planck.Fixture>();
  const activeHazardContacts = new Map<planck.Fixture, number>();
  const consumedPickups = new Set<number>();

  let pendingKillIds: number[] = [];
  let pendingPickups: Array<{ entityId: number; pickupKind: PickupKind }> = [];
  let pendingHazardIds: number[] = [];
  let pendingPropKnocks: number[] = [];
  let pendingChainKnocks: Array<{ aId: number; bId: number }> = [];
  let pendingWavePops: Array<{ propId: number; waveBitId: number }> = [];
  let pendingHeavyImpacts: number[] = [];
  const propKnockCooldowns = new Map<number, number>();
  const wavePopCooldowns = new Map<number, number>();
  const heavyImpactCooldowns = new Map<number, number>();
  let propBumpCooldownUntil = -1;
  let heavyBumpCooldownUntil = -1;
  let pendingShopOpen = false;
  let totTime = 0;

  function triggerShop(events: SimEvent[]): void {
    if (!playerController.state.isShopOpen) {
      playerController.state.isShopOpen = true;
      shopState.coins = playerController.state.coins;
      stopChasingWaves();
      events.push({ type: 'shop' });
    }
  }

  function stopChasingWaves(): void {
    for (const cw of chasingWaveRuntimes) {
      if (cw.body) cw.body.setLinearVelocity(zeroVec);
    }
    for (const link of killChildLinks) {
      if (link.runtime.body) link.runtime.body.setLinearVelocity(zeroVec);
    }
  }

  function destroyEntityRuntime(rt: EntityRuntime): void {
    if (!rt.state.alive) return;
    rt.state.alive = false;
    rt.state.active = false;
    for (const f of rt.fixtures) {
      footContacts.delete(f);
      activeHazardContacts.delete(f);
    }
    if (rt.body) {
      world.destroyBody(rt.body);
      rt.body = null;
      rt.fixtures = [];
    }
  }

  // Contact callbacks — strictly read-only on Box2D world, enqueue mutations for post-step
  world.on('pre-solve', (contact) => {
    const fA = contact.getFixtureA();
    const fB = contact.getFixtureB();
    const mA = fA.getUserData() as FixtureMeta | null;
    const mB = fB.getUserData() as FixtureMeta | null;
    if (!mA || !mB) return;

    if (ignoredPairs.size > 0 && ignoredPairs.has(numPairKey(mA.entityId, mB.entityId))) {
      contact.setEnabled(false);
      return;
    }

    if (mA.isOneWay || mB.isOneWay) {
      if (mA.isOneWay && mB.isOneWay) {
        contact.setEnabled(false);
        return;
      }
      const isPlatA = mA.isOneWay;
      const platFixture = isPlatA ? fA : fB;
      const otherFixture = isPlatA ? fB : fA;
      const platMeta = isPlatA ? mA : mB;
      const otherMeta = isPlatA ? mB : mA;
      const otherRt = runtimeById.get(otherMeta.entityId);
      const otherPrevBottomY = otherRt ? otherRt.prevBottomY : otherFixture.getBody().getPosition().y;

      if (!shouldEnableOneWayContact(contact, platFixture, otherFixture, platMeta, otherPrevBottomY, isPlatA)) {
        contact.setEnabled(false);
      }
    }
  });

  world.on('begin-contact', (contact) => {
    if (!contact.isTouching()) return;
    const fA = contact.getFixtureA();
    const fB = contact.getFixtureB();
    const mA = fA.getUserData() as FixtureMeta | null;
    const mB = fB.getUserData() as FixtureMeta | null;
    if (!mA || !mB) return;

    if (ignoredPairs.size > 0 && ignoredPairs.has(numPairKey(mA.entityId, mB.entityId))) return;

    // Foot sensor grounding
    if (mA.isFootSensor && !mB.isPlayer) footContacts.add(fB);
    if (mB.isFootSensor && !mA.isPlayer) footContacts.add(fA);

    // Pair checks (player vs X, killZone vs dynamic, heavy impacts)
    const pairs: Array<[FixtureMeta, planck.Fixture, FixtureMeta, planck.Fixture]> = [
      [mA, fA, mB, fB],
      [mB, fB, mA, fA],
    ];

    if (isChaoticPropMeta(mA) && isChaoticPropMeta(mB)) {
      pendingChainKnocks.push({ aId: mA.entityId, bId: mB.entityId });
    }
    if (isChaoticPropMeta(mA) && mB.kind === 'wavebit') {
      pendingWavePops.push({ propId: mA.entityId, waveBitId: mB.entityId });
    } else if (isChaoticPropMeta(mB) && mA.kind === 'wavebit') {
      pendingWavePops.push({ propId: mB.entityId, waveBitId: mA.entityId });
    }

    for (const [self, selfFix, other] of pairs) {
      if (self.isKillZone && !other.isSensor) {
        if (other.isPlayer) {
          pendingShopOpen = true;
        } else {
          const otherBody = other.isFootSensor ? null : runtimeById.get(other.entityId)?.body;
          if (otherBody && otherBody.getType() === 'dynamic') {
            pendingKillIds.push(other.entityId);
          }
        }
      }

      if (
        !self.isPlayer &&
        !self.isSensor &&
        self.kind !== 'wavebit' &&
        !self.isKillZone &&
        !self.isChasingWave &&
        self.pickupKind === undefined &&
        !other.isSensor
      ) {
        const otherRt = runtimeById.get(other.entityId);
        const otherIsGround =
          other.kind === 'wavebit' ||
          (otherRt?.body != null && otherRt.body.getType() === 'static');
        if (otherIsGround) {
          pendingHeavyImpacts.push(self.entityId);
        }
      }

      if (self.isPlayer && !self.isFootSensor) {
        if (other.isChasingWave) {
          pendingShopOpen = true;
        }
        if (other.pickupKind !== undefined && !consumedPickups.has(other.entityId)) {
          consumedPickups.add(other.entityId);
          pendingPickups.push({ entityId: other.entityId, pickupKind: other.pickupKind });
        }
        if (other.isHazard && !other.isSensor) {
          activeHazardContacts.set(selfFix === fA ? fB : fA, other.entityId);
          pendingHazardIds.push(other.entityId);
        }
        if (isChaoticPropMeta(other)) {
          pendingPropKnocks.push(other.entityId);
        }
      } else if (self.isFootSensor && other.pickupKind !== undefined) {
        // Also allow foot sensor touching a pickup to collect it cleanly
        if (!consumedPickups.has(other.entityId)) {
          consumedPickups.add(other.entityId);
          pendingPickups.push({ entityId: other.entityId, pickupKind: other.pickupKind });
        }
      }
    }
  });

  world.on('end-contact', (contact) => {
    const fA = contact.getFixtureA();
    const fB = contact.getFixtureB();
    const mA = fA.getUserData() as FixtureMeta | null;
    const mB = fB.getUserData() as FixtureMeta | null;
    if (!mA || !mB) return;

    if (mA.isFootSensor) footContacts.delete(fB);
    if (mB.isFootSensor) footContacts.delete(fA);

    if (mA.isPlayer && !mA.isFootSensor && mB.isHazard) {
      activeHazardContacts.delete(fB);
    }
    if (mB.isPlayer && !mB.isFootSensor && mA.isHazard) {
      activeHazardContacts.delete(fA);
    }
  });

  const sim: Sim = {
    world,
    player: playerController.state,
    entities,
    waveControllers,
    shop: shopState,
    get time() {
      return totTime;
    },

    step(input: Input, viewBounds?: ViewBounds): SimEvent[] {
      const events: SimEvent[] = [];

      if (playerController.state.isShopOpen) {
        stopChasingWaves();
        return events;
      }

      // 1. Pre-step snapshot: prevBottomY & pre-step velocity for dynamic bodies & chasing wave positions
      for (const rt of runtimes) {
        if (!rt.state.alive || !rt.body) continue;
        if (rt.body.getType() === 'dynamic') {
          rt.prevBottomY = rt.body.getPosition().y + rt.solidBottomRelY;
          const v = rt.body.getLinearVelocity();
          rt.prevVx = v.x;
          rt.prevVy = v.y;
        }
        if (rt.isChasingWave) {
          const p = rt.body.getPosition();
          rt.prevChasingX = p.x;
          rt.prevChasingY = p.y;
        }
      }
      const prevPlayerX = playerController.state.x;

      // 2. activateWhenRender: promote static props to dynamic once visible
      if (viewBounds) {
        for (const rt of activateWhenRenderRuntimes) {
          if (rt.activated || !rt.state.alive || !rt.body) continue;
          if (aabbOverlaps(getWorldBounds(rt), viewBounds)) {
            rt.activated = true;
            rt.state.active = true;
            rt.state.body = 'dynamic';
            rt.body.setDynamic();
            if (rt.def.eventualMass !== undefined && rt.def.eventualMass > 0) {
              applyExplicitMass(rt.body, rt.def.eventualMass);
            }
            rt.body.setAwake(true);
          }
        }
      }

      // 3. Wave controllers (pure JS structs)
      stepWaveControllers(waveControllers, FIXED_DT, waveParams.controllerSpeed);

      // 4. Wavebits kinematic vertical velocities (scoped to active range when viewBounds provided)
      let wbMinX = -Infinity;
      let wbMaxX = Infinity;
      if (viewBounds) {
        let minChasingX = Infinity;
        let maxChasingX = -Infinity;
        for (let i = 0; i < chasingWaveRuntimes.length; i++) {
          const cw = chasingWaveRuntimes[i];
          if (cw.state.alive) {
            if (cw.prevChasingX < minChasingX) minChasingX = cw.prevChasingX;
            if (cw.prevChasingX > maxChasingX) maxChasingX = cw.prevChasingX;
          }
        }
        wbMinX = Math.min(viewBounds.minX, minChasingX) - 65;
        wbMaxX = Math.max(viewBounds.maxX, maxChasingX) + 65;
      }
      for (let i = 0; i < waveBitRuntimes.length; i++) {
        const wb = waveBitRuntimes[i];
        if (!wb.body || !wb.state.alive) continue;
        const pos = wb.body.getPosition();
        if (pos.x < wbMinX || pos.x > wbMaxX) {
          if (waveBitLastVy[i] !== 0) {
            wb.body.setLinearVelocity(zeroVec);
            waveBitLastVy[i] = 0;
          }
          continue;
        }
        const vy = computeWaveBitVy(pos.x, pos.y, waveControllers, waveParams);
        if (Math.abs(vy - waveBitLastVy[i]) > 1e-4 || Math.abs(vy) > 1e-4) {
          tmpVel.set(0, vy);
          wb.body.setLinearVelocity(tmpVel);
          waveBitLastVy[i] = vy;
        }
      }

      // 5. Chasing waves & synced child killcolliders
      const rampT = Math.min(1, totTime / CHASING_WAVE_RAMP_SEC);
      const baseTargetVx =
        CHASING_WAVE_START_VX + (CHASING_WAVE_MAX_VX - CHASING_WAVE_START_VX) * rampT;
      for (const cw of chasingWaveRuntimes) {
        if (!cw.body || !cw.state.alive || !cw.def.chasingWave) continue;
        const scaleFactor = cw.def.chasingWave.vx / 8;
        const gap = playerRuntime ? playerRuntime.state.x - cw.state.x : 0;
        const rubberBand =
          gap > CHASING_WAVE_RUBBERBAND_GAP
            ? Math.min(
                CHASING_WAVE_RUBBERBAND_MAX,
                (gap - CHASING_WAVE_RUBBERBAND_GAP) * CHASING_WAVE_RUBBERBAND_GAIN,
              )
            : 0;
        const vx = (baseTargetVx + rubberBand) * scaleFactor;
        const vy = cw.def.chasingWave.vyAmp * Math.sin(totTime);
        tmpVel.set(vx, vy);
        cw.body.setLinearVelocity(tmpVel);
      }
      for (const link of killChildLinks) {
        if (!link.runtime.body || !link.parent.body || !link.runtime.state.alive) continue;
        const parentVel = link.parent.body.getLinearVelocity();
        tmpVel.set(parentVel.x, parentVel.y);
        link.runtime.body.setLinearVelocity(tmpVel);
      }

      // 6. Player timers, input motion, jump, self-righting & crush damage
      playerController.tickTimers(FIXED_DT);
      const jumpedThisStep = playerController.applyPreStepMotion(input, FIXED_DT, events);
      const crushedToZero = playerController.applySelfRighting(FIXED_DT);
      if (crushedToZero) {
        playerController.syncFromBody();
        triggerShop(events);
        return events;
      }

      // Clear per-step queues before world.step
      pendingKillIds = [];
      pendingPickups = [];
      pendingHazardIds = [];
      pendingPropKnocks = [];
      pendingChainKnocks = [];
      pendingWavePops = [];
      pendingHeavyImpacts = [];
      pendingShopOpen = false;

      // 7. Step Box2D world (6 velocity / 2 position iterations for smooth mobile 60 FPS)
      world.step(FIXED_DT, 6, 2);

      // 8. Drain post-step mutation queues safely outside world.step
      // 8a0. Smooth coin magnet: pull nearby coins toward player and collect reliably
      if (playerRuntime?.body && !pendingShopOpen && coinRuntimes.length > 0) {
        const pPos = playerRuntime.body.getPosition();
        const magnetRadiusSq = COIN_MAGNET_RADIUS * COIN_MAGNET_RADIUS;
        for (let i = 0; i < coinRuntimes.length; i++) {
          const rt = coinRuntimes[i];
          if (!rt.state.alive || !rt.body || consumedPickups.has(rt.def.id)) continue;
          const cPos = rt.body.getPosition();
          const dx = pPos.x - cPos.x;
          const dy = pPos.y - cPos.y;
          const distSq = dx * dx + dy * dy;
          if (distSq > magnetRadiusSq) continue;
          const dist = Math.sqrt(distSq);
          if (dist <= COIN_MAGNET_COLLECT_RADIUS) {
            consumedPickups.add(rt.def.id);
            pendingPickups.push({ entityId: rt.def.id, pickupKind: 'coin' });
          } else {
            const stepDist = Math.min(dist, COIN_MAGNET_PULL_SPEED * FIXED_DT);
            const nx = cPos.x + (dx / dist) * stepDist;
            const ny = cPos.y + (dy / dist) * stepDist;
            rt.body.setTransform(new planck.Vec2(nx, ny), rt.body.getAngle());
            if (dist - stepDist <= COIN_MAGNET_COLLECT_RADIUS) {
              consumedPickups.add(rt.def.id);
              pendingPickups.push({ entityId: rt.def.id, pickupKind: 'coin' });
            }
          }
        }
      }

      // 8a. Pickups first (so shield picked up on same step protects against hazard!)
      for (const pickup of pendingPickups) {
        const rt = runtimeById.get(pickup.entityId);
        if (!rt || !rt.state.alive) continue;
        const pPos = rt.body?.getPosition();
        const px = pPos ? pPos.x : rt.state.x;
        const py = pPos ? pPos.y : rt.state.y;
        destroyEntityRuntime(rt);
        if (pickup.pickupKind === 'coin') {
          playerController.state.coins += 1;
          shopState.coins = playerController.state.coins;
          events.push({ type: 'coin', kind: 'coin', entityId: pickup.entityId, x: px, y: py });
        } else if (pickup.pickupKind === 'speed') {
          playerController.applySpeedBoost();
          events.push({ type: 'powerup', kind: 'speed', entityId: pickup.entityId, x: px, y: py });
        } else if (pickup.pickupKind === 'jump') {
          playerController.applyJumpBoost();
          events.push({ type: 'powerup', kind: 'jump', entityId: pickup.entityId, x: px, y: py });
        } else if (pickup.pickupKind === 'shield') {
          playerController.applyShieldBoost();
          events.push({ type: 'powerup', kind: 'shield', entityId: pickup.entityId, x: px, y: py });
        }
      }

      // 8b. killCol destructions
      const killedSet = new Set(pendingKillIds);
      for (const killId of killedSet) {
        const rt = runtimeById.get(killId);
        if (!rt || !rt.state.alive || rt.isPlayer) continue;
        destroyEntityRuntime(rt);
        events.push({ type: 'kill', entityId: killId });
      }

      // 8b2. Chaotic prop knocks (lightweight dynamic props bumped by player)
      if (pendingPropKnocks.length > 0) {
        const knockedSet = new Set(pendingPropKnocks);
        for (const propId of knockedSet) {
          if (totTime < (propKnockCooldowns.get(propId) ?? -1)) continue;
          const rt = runtimeById.get(propId);
          if (
            !rt ||
            !rt.state.alive ||
            !rt.body ||
            rt.body.getType() !== 'dynamic' ||
            rt.body.getMass() > CHAOTIC_PROP_MAX_MASS ||
            NON_KNOCKABLE_PROP_KINDS.has(rt.def.kind.toLowerCase())
          ) {
            continue;
          }
          const mass = rt.body.getMass();
          const pos = rt.body.getPosition();
          const dx = pos.x - playerController.state.x;
          const dir = dx > 0 ? 1 : dx < 0 ? -1 : playerController.state.facingRight ? 1 : -1;
          const isUltraLight = mass <= 2;
          const vxGain = isUltraLight ? 7.8 : 6.8;
          const vyGain = isUltraLight ? 6.4 : 5.4;
          const spinGain = isUltraLight ? 3.0 : 2.6;
          rt.body.applyLinearImpulse(
            new planck.Vec2(mass * dir * vxGain, mass * vyGain),
            rt.body.getWorldCenter(),
            true,
          );
          rt.body.applyAngularImpulse(-dir * mass * spinGain, true);
          clampBodyVelocity(rt.body, 24, 19, tmpVel);
          propKnockCooldowns.set(propId, totTime + PROP_KNOCK_COOLDOWN_SEC);
          if (totTime >= propBumpCooldownUntil) {
            playerController.triggerBump();
            propBumpCooldownUntil = totTime + 0.28;
          }
          events.push({
            type: 'knock',
            kind: rt.def.kind,
            entityId: rt.def.id,
            x: pos.x,
            y: pos.y,
            intensity: 1.0,
          });
        }
      }

      // 8b2b. Chain-collision prop bowling (fast knocked prop hits neighboring lightweight prop)
      if (pendingChainKnocks.length > 0) {
        const seenChainPairs = new Set<number>();
        for (const { aId, bId } of pendingChainKnocks) {
          const pk = numPairKey(aId, bId);
          if (seenChainPairs.has(pk)) continue;
          seenChainPairs.add(pk);
          const rtA = runtimeById.get(aId);
          const rtB = runtimeById.get(bId);
          if (
            !rtA ||
            !rtB ||
            !rtA.state.alive ||
            !rtB.state.alive ||
            !rtA.body ||
            !rtB.body ||
            rtA.body.getType() !== 'dynamic' ||
            rtB.body.getType() !== 'dynamic' ||
            rtA.body.getMass() > CHAOTIC_PROP_MAX_MASS ||
            rtB.body.getMass() > CHAOTIC_PROP_MAX_MASS ||
            NON_KNOCKABLE_PROP_KINDS.has(rtA.def.kind.toLowerCase()) ||
            NON_KNOCKABLE_PROP_KINDS.has(rtB.def.kind.toLowerCase())
          ) {
            continue;
          }
          // Prefer pre-step horizontal velocities so elastic damping (barrel -> crate) never hides striker speed,
          // and pure vertical gravity drops (vx ~ 0) never trigger perpetual chicken-pile chain reactions.
          const prevVxA = Math.abs(rtA.prevVx);
          const prevVxB = Math.abs(rtB.prevVx);
          const postVA = rtA.body.getLinearVelocity();
          const postVB = rtB.body.getLinearVelocity();
          const postVxA = Math.abs(postVA.x);
          const postVxB = Math.abs(postVB.x);

          let striker: EntityRuntime;
          let target: EntityRuntime;
          let sVx: number;
          let sVy: number;
          let sSpeedX: number;
          if (prevVxA >= CHAIN_KNOCK_MIN_SPEED || prevVxB >= CHAIN_KNOCK_MIN_SPEED) {
            if (prevVxA >= prevVxB) {
              striker = rtA;
              target = rtB;
              sVx = rtA.prevVx;
              sVy = rtA.prevVy;
              sSpeedX = prevVxA;
            } else {
              striker = rtB;
              target = rtA;
              sVx = rtB.prevVx;
              sVy = rtB.prevVy;
              sSpeedX = prevVxB;
            }
          } else if (postVxA >= postVxB) {
            striker = rtA;
            target = rtB;
            sVx = postVA.x;
            sVy = postVA.y;
            sSpeedX = postVxA;
          } else {
            striker = rtB;
            target = rtA;
            sVx = postVB.x;
            sVy = postVB.y;
            sSpeedX = postVxB;
          }

          if (sSpeedX < CHAIN_KNOCK_MIN_SPEED) continue;
          if (totTime < (propKnockCooldowns.get(target.def.id) ?? -1)) continue;

          const sPos = striker.body!.getPosition();
          const tPos = target.body!.getPosition();
          const relX = tPos.x - sPos.x;
          if (sVx * relX <= 0) continue;

          const targetMass = target.body!.getMass();
          const dir = sVx > 0 ? 1 : -1;
          const baseHoriz = targetMass <= 2 ? 7.8 : 6.8;
          const baseSpin = targetMass <= 2 ? 3.0 : 2.6;
          const hop = Math.max(3.2, Math.abs(sVy) * 0.45);
          target.body!.applyLinearImpulse(
            new planck.Vec2(targetMass * dir * baseHoriz * 0.72, targetMass * hop),
            target.body!.getWorldCenter(),
            true,
          );
          target.body!.applyAngularImpulse(-dir * targetMass * baseSpin * 0.72, true);
          clampBodyVelocity(target.body!, 24, 19, tmpVel);
          propKnockCooldowns.set(target.def.id, totTime + PROP_KNOCK_COOLDOWN_SEC);
          events.push({
            type: 'knock',
            kind: target.def.kind,
            entityId: target.def.id,
            x: tPos.x,
            y: tPos.y,
            intensity: 0.7,
          });
        }
      }

      // 8b2c. Wave-crest buoyant prop pops
      if (pendingWavePops.length > 0) {
        const poppedSet = new Set<number>();
        for (const { propId, waveBitId } of pendingWavePops) {
          if (poppedSet.has(propId)) continue;
          if (totTime < (wavePopCooldowns.get(propId) ?? -1)) continue;
          const propRt = runtimeById.get(propId);
          const wbRt = runtimeById.get(waveBitId);
          if (
            !propRt ||
            !propRt.state.alive ||
            !propRt.body ||
            propRt.body.getType() !== 'dynamic' ||
            propRt.body.getMass() > CHAOTIC_PROP_MAX_MASS ||
            NON_KNOCKABLE_PROP_KINDS.has(propRt.def.kind.toLowerCase()) ||
            !wbRt ||
            !wbRt.body
          ) {
            continue;
          }
          const wbVy = wbRt.body.getLinearVelocity().y;
          if (wbVy < WAVE_POP_MIN_VY) continue;
          const mass = propRt.body.getMass();
          propRt.body.applyLinearImpulse(
            new planck.Vec2(0, mass * Math.min(5.0, wbVy * 0.55)),
            propRt.body.getWorldCenter(),
            true,
          );
          const tumbleDir = (propId % 2 === 0 ? 1 : -1) * Math.min(1, wbVy / 6);
          propRt.body.applyAngularImpulse(tumbleDir * mass * 0.65, true);
          clampBodyVelocity(propRt.body, 24, 19, tmpVel);
          wavePopCooldowns.set(propId, totTime + WAVE_POP_COOLDOWN_SEC);
          poppedSet.add(propId);
        }
      }

      // 8c. Sync all entity states from Box2D bodies
      for (const rt of runtimes) {
        syncEntityStateFromBody(rt);
      }

      // 8c2. Sync attached visual-only children (e.g. waving villager arms)
      for (const link of visualChildLinks) {
        if (!link.parent.state.alive) {
          link.runtime.state.alive = false;
          continue;
        }
        const a = degToRad(link.parent.state.rotationDeg);
        const c = Math.cos(a);
        const s = Math.sin(a);
        link.runtime.state.x = link.parent.state.x + link.localDx * c - link.localDy * s;
        link.runtime.state.y = link.parent.state.y + link.localDx * s + link.localDy * c;
        link.runtime.state.rotationDeg = normalizeAngleDeg(
          link.parent.state.rotationDeg + link.localRotDeg,
        );
      }

      // 8c3. Heavy falling house / golem impact events
      if (pendingHeavyImpacts.length > 0) {
        const impactSet = new Set(pendingHeavyImpacts);
        for (const id of impactSet) {
          if (totTime < (heavyImpactCooldowns.get(id) ?? -1)) continue;
          const rt = runtimeById.get(id);
          if (
            !rt ||
            !rt.state.alive ||
            !rt.body ||
            rt.body.getType() !== 'dynamic' ||
            rt.body.getMass() < HEAVY_IMPACT_MIN_MASS ||
            rt.prevVy > -HEAVY_IMPACT_MIN_SPEED
          ) {
            continue;
          }
          const mass = rt.body.getMass();
          const intensity = Math.min(
            1,
            Math.max(0.3, (Math.abs(rt.prevVy) / 14) * (mass >= 500 ? 1.0 : 0.7)),
          );
          events.push({
            type: 'impact',
            kind: rt.def.kind,
            entityId: id,
            x: rt.state.x,
            y: rt.state.y + rt.solidBottomRelY,
            intensity,
          });
          heavyImpactCooldowns.set(id, totTime + HEAVY_IMPACT_COOLDOWN_SEC);
        }
      }

      // 8d. Anti-tunnel check for chasing waves crossing player X during this step
      if (!pendingShopOpen && playerRuntime) {
        const currPlayerX = playerRuntime.state.x;
        const currPlayerY = playerRuntime.state.y;
        for (const cw of chasingWaveRuntimes) {
          if (!cw.chasingEdgeLocal || !cw.state.alive) continue;
          const [p0, p1] = cw.chasingEdgeLocal;
          const prevEdgeX = getEdgeXAtY(p0, p1, cw.prevChasingX, cw.prevChasingY, currPlayerY);
          const currEdgeX = getEdgeXAtY(p0, p1, cw.state.x, cw.state.y, currPlayerY);
          if (
            prevEdgeX !== null &&
            currEdgeX !== null &&
            prevPlayerX >= prevEdgeX &&
            currPlayerX <= currEdgeX
          ) {
            pendingShopOpen = true;
            break;
          }
        }
      }

      // 8e. Hazard contacts (enter + stay)
      if (!pendingShopOpen && (activeHazardContacts.size > 0 || pendingHazardIds.length > 0)) {
        const { damaged, died } = playerController.tryTakeHazardDamage();
        if (damaged) {
          const firstId = pendingHazardIds[0] ?? activeHazardContacts.values().next().value;
          events.push({
            type: 'hurt',
            entityId: firstId,
            x: playerRuntime?.state.x ?? playerController.state.x,
            y: playerRuntime?.state.y ?? playerController.state.y,
          });
          if (died) {
            pendingShopOpen = true;
          }
        }
      }

      // 8f. Grounded check, horizontal recoil damping & player state sync
      const playerPrevBottomY = playerRuntime ? playerRuntime.prevBottomY : playerController.state.y;
      playerController.updateGrounded(
        footContacts,
        playerPrevBottomY,
        jumpedThisStep,
        events,
        FIXED_DT,
      );
      if (
        playerController.state.moveDir !== 0 &&
        playerRuntime?.body &&
        totTime >= heavyBumpCooldownUntil
      ) {
        const bodyVx = playerRuntime.body.getLinearVelocity().x;
        if (bodyVx * playerController.state.moveDir <= -2.5) {
          playerController.triggerBump(BUMP_ANIM_SEC);
          heavyBumpCooldownUntil = totTime + 0.35;
          events.push({
            type: 'bump',
            x: playerController.state.x,
            y: playerController.state.y,
          });
        }
      }
      playerController.dampHorizontalVelocity();
      playerController.syncFromBody();

      // 8g. Shop open transition (chasing wave, killcollider, or 0 HP)
      if (pendingShopOpen || playerController.state.health === 0) {
        triggerShop(events);
      }

      // 9. Advance simulation clock
      totTime += FIXED_DT;
      return events;
    },

    getEntity(id: number): SimEntity | undefined {
      return entityById.get(id);
    },

    getState(): SimSnapshot {
      return {
        time: totTime,
        player: { ...playerController.state },
        waveControllers: waveControllers.map((c) => ({ x: c.x, y: c.y })),
        shop: cloneSave(shopState),
        entities: entities.map((e) => ({
          id: e.id,
          kind: e.kind,
          x: e.x,
          y: e.y,
          rotationDeg: e.rotationDeg,
          alive: e.alive,
          body: e.body,
        })),
      };
    },

    openShop(): void {
      playerController.state.isShopOpen = true;
      shopState.coins = playerController.state.coins;
      stopChasingWaves();
    },

    buyUpgrade(item: ShopItem): boolean {
      shopState.coins = playerController.state.coins;
      const ok = buy(shopState, item);
      if (ok) {
        playerController.applyUpgrades(shopState);
      }
      return ok;
    },
  };

  return sim;
}
