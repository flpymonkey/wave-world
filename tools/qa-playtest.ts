import { readFileSync } from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import type { Entity, LevelData } from '../src/data/types';
import {
  COYOTE_TIME_SEC,
  FIXED_DT,
  JUMP_INSTANT_LIFT,
  createSim,
  emptySave,
  type FixtureMeta,
  type Input,
  type Save,
  type Sim,
  type SimEntity,
  type ViewBounds,
} from '../src/sim';

// Local slope edge X intersection matching src/sim/entities.ts (not re-exported from src/sim index).
function edgeXAtY(
  p0: { x: number; y: number },
  p1: { x: number; y: number },
  worldX: number,
  worldY: number,
  targetY: number,
): number | null {
  const y0 = worldY + p0.y;
  const y1 = worldY + p1.y;
  const minY = Math.min(y0, y1);
  const maxY = Math.max(y0, y1);
  if (targetY < minY || targetY > maxY) return null;
  const dy = y1 - y0;
  if (Math.abs(dy) < 1e-6) return worldX + Math.max(p0.x, p1.x);
  const t = (targetY - y0) / dy;
  return worldX + p0.x + t * (p1.x - p0.x);
}

type EndReason = 'wave' | 'killzone' | 'hp0' | 'timecap';
type Verdict = 'PASS' | 'WARN' | 'FAIL';

type WorldAABB = {
  id: number;
  kind: string;
  body: string;
  hazard: boolean;
  isOneWay: boolean;
  pickupKind?: string;
  isKillZone: boolean;
  isChasingWave: boolean;
  isWaveBit: boolean;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  cx: number;
  cy: number;
  vx: number;
  vy: number;
  mass: number;
};

type NearbyEntityInfo = {
  id: number;
  kind: string;
  body: string;
  x: number;
  y: number;
  dist: number;
  hazard: boolean;
  mass: number;
};

type RecoilEvent = {
  t: number;
  vx: number;
  vy: number;
  px: number;
  py: number;
  nearby: NearbyEntityInfo[];
};

type RecoilEpisode = {
  startT: number;
  endT: number;
  durationSec: number;
  steps: number;
  minVx: number;
  startX: number;
  endX: number;
  netProgress: number;
  nearbyAtStart: NearbyEntityInfo[];
};

type SnagPoint = {
  startT: number;
  endT: number;
  durationSec: number;
  startX: number;
  endX: number;
  deltaX: number;
  minVx: number;
  nearby: NearbyEntityInfo[];
};

type HurtEventLog = {
  t: number;
  entityId?: number;
  kind: string;
  px: number;
  py: number;
  hpAfter: number;
};

type BotMetrics = {
  name: string;
  label: string;
  save: Save;
  verdict: Verdict;
  checks: Array<{ name: string; status: Verdict; detail: string }>;
  survivalSec: number;
  steps: number;
  endReason: EndReason;
  isShopOpen: boolean;
  startX: number;
  endX: number;
  maxX: number;
  distanceTraveled: number;
  maxDistance: number;
  minPlayerY: number;
  initialWaveGapBody: number;
  maxWaveGapBody: number;
  finalWaveGapBody: number;
  initialWaveGapEdge: number;
  maxWaveGapEdge: number;
  finalWaveGapEdge: number;
  coinsEarned: number;
  powerupsCollected: { speed: number; jump: number; shield: number; total: number };
  hurtCount: number;
  hurtEvents: HurtEventLog[];
  jumpCount: number;
  coyoteJumpCount: number;
  knockCount: number;
  knockedByKind: Record<string, number>;
  knockedEntityIds: number[];
  maxAbsVx: number;
  maxPosVx: number;
  maxNegVx: RecoilEvent | null;
  stepsVxBelowNeg1: number;
  stepsVxBelowNeg5: number;
  recoilEpisodes: RecoilEpisode[];
  snagPoints: SnagPoint[];
  nanCount: number;
  tunnelingCount: number;
  softlockDetected: boolean;
  meanMsPerStep: number;
  p95MsPerStep: number;
  endDetail: string;
};

type PerceivedWorld = {
  hazards: WorldAABB[];
  solids: WorldAABB[];
  oneWays: WorldAABB[];
  pickups: WorldAABB[];
  wavebits: WorldAABB[];
  props: WorldAABB[];
};

type BotContext = {
  sim: Sim;
  level: LevelData;
  defById: Map<number, Entity>;
  stepIndex: number;
  time: number;
  worldView: PerceivedWorld;
  prevInput: Input;
  prevGrounded: boolean;
  wasGroundedRecently: boolean;
  lastJumpStep: number;
};

interface BotController {
  readonly name: string;
  readonly label: string;
  readonly save: Save;
  readonly timecapSec: number;
  decide(ctx: BotContext): Input;
  evaluate(m: BotMetrics): { verdict: Verdict; checks: BotMetrics['checks'] };
}

function parseArgs(argv: string[]): { levelPath: string; json: boolean; timecapOverride?: number } {
  let levelPath = path.resolve(process.cwd(), 'public/data/level.json');
  let json = false;
  let timecapOverride: number | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--level' && argv[i + 1]) {
      levelPath = path.resolve(process.cwd(), argv[++i]);
    } else if (arg.startsWith('--level=')) {
      levelPath = path.resolve(process.cwd(), arg.slice('--level='.length));
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--timecap' && argv[i + 1]) {
      const parsed = Number(argv[++i]);
      if (Number.isFinite(parsed) && parsed > 0) timecapOverride = parsed;
    }
  }
  return { levelPath, json, timecapOverride };
}

function buildDesktopViewBounds(sim: Sim, level: LevelData): ViewBounds {
  const halfH = level.viewHalfHeight > 0 ? level.viewHalfHeight : 10.584;
  const viewWorldH = 2 * halfH;
  const viewWorldW = viewWorldH * (16 / 9);
  const camX = sim.player.x + viewWorldW * 0.25;
  const camY = sim.player.y + 2.0;
  const hw = viewWorldW * 0.5 + 1;
  const hh = viewWorldH * 0.5 + 1;
  return {
    minX: camX - hw,
    maxX: camX + hw,
    minY: camY - hh,
    maxY: camY + hh,
  };
}

function extractChasingWaveEdges(level: LevelData): Map<number, [{ x: number; y: number }, { x: number; y: number }]> {
  const map = new Map<number, [{ x: number; y: number }, { x: number; y: number }]>();
  for (const def of level.entities) {
    if (def.chasingWave == null) continue;
    for (const s of def.shapes) {
      if (s.kind === 'edge' && s.points && s.points.length >= 2) {
        const [ox, oy] = s.offset;
        map.set(def.id, [
          { x: s.points[0][0] + ox, y: s.points[0][1] + oy },
          { x: s.points[s.points.length - 1][0] + ox, y: s.points[s.points.length - 1][1] + oy },
        ]);
        break;
      }
    }
  }
  return map;
}

function computeWaveGaps(
  sim: Sim,
  chasingEdges: Map<number, [{ x: number; y: number }, { x: number; y: number }]>,
): { bodyGap: number; edgeGap: number; leadCwX: number; leadEdgeX: number } {
  let leadCwX = -Infinity;
  let leadEdgeX = -Infinity;
  const py = sim.player.y;
  for (const e of sim.entities) {
    if (e.chasingWave == null || !e.alive) continue;
    if (e.x > leadCwX) leadCwX = e.x;
    const edge = chasingEdges.get(e.id);
    if (edge) {
      const ex = edgeXAtY(edge[0], edge[1], e.x, e.y, py);
      if (ex !== null && ex > leadEdgeX) leadEdgeX = ex;
    } else if (e.x > leadEdgeX) {
      leadEdgeX = e.x;
    }
  }
  if (!Number.isFinite(leadCwX)) {
    return { bodyGap: 0, edgeGap: 0, leadCwX: 0, leadEdgeX: 0 };
  }
  if (!Number.isFinite(leadEdgeX)) leadEdgeX = leadCwX;
  return {
    bodyGap: sim.player.x - leadCwX,
    edgeGap: sim.player.x - leadEdgeX,
    leadCwX,
    leadEdgeX,
  };
}

function perceiveWorld(sim: Sim, defById: Map<number, Entity>, entityById: Map<number, SimEntity>): PerceivedWorld {
  const px = sim.player.x;
  const minQueryX = px - 12;
  const maxQueryX = px + 42;

  const hazards: WorldAABB[] = [];
  const solids: WorldAABB[] = [];
  const oneWays: WorldAABB[] = [];
  const pickups: WorldAABB[] = [];
  const wavebits: WorldAABB[] = [];
  const props: WorldAABB[] = [];

  for (let b = sim.world.getBodyList(); b; b = b.getNext()) {
    const pos = b.getPosition();
    if (pos.x < minQueryX - 20 || pos.x > maxQueryX + 20) continue;
    const vel = b.getLinearVelocity();
    const mass = b.getMass();
    const bodyType = b.getType();

    for (let f = b.getFixtureList(); f; f = f.getNext()) {
      const meta = f.getUserData() as FixtureMeta | null;
      if (!meta || meta.isPlayer) continue;
      const ent = entityById.get(meta.entityId);
      if (!ent || !ent.alive) continue;

      const aabb = f.getAABB(0);
      const minX = aabb.lowerBound.x;
      const maxX = aabb.upperBound.x;
      const minY = aabb.lowerBound.y;
      const maxY = aabb.upperBound.y;
      if (maxX < minQueryX || minX > maxQueryX) continue;

      const item: WorldAABB = {
        id: meta.entityId,
        kind: meta.kind,
        body: bodyType,
        hazard: meta.isHazard,
        isOneWay: meta.isOneWay,
        pickupKind: meta.pickupKind,
        isKillZone: meta.isKillZone,
        isChasingWave: meta.isChasingWave,
        isWaveBit: meta.kind === 'wavebit',
        minX,
        maxX,
        minY,
        maxY,
        cx: (minX + maxX) * 0.5,
        cy: (minY + maxY) * 0.5,
        vx: vel.x,
        vy: vel.y,
        mass,
      };

      if (meta.pickupKind !== undefined) {
        pickups.push(item);
      } else if (meta.isHazard && !meta.isSensor) {
        hazards.push(item);
      } else if (meta.kind === 'wavebit') {
        wavebits.push(item);
      } else if (meta.isOneWay) {
        oneWays.push(item);
      } else if (!meta.isSensor && !meta.isChasingWave && !meta.isKillZone) {
        solids.push(item);
        const def = defById.get(meta.entityId);
        if (bodyType === 'dynamic' && mass <= 15 && (!def || !def.hazard)) {
          props.push(item);
        }
      }
    }
  }

  return { hazards, solids, oneWays, pickups, wavebits, props };
}

function getSurfaceYAt(wavebits: WorldAABB[], x: number, fallbackY: number): number {
  let bestDist = Infinity;
  let bestY = fallbackY;
  for (const wb of wavebits) {
    if (x >= wb.minX - 0.15 && x <= wb.maxX + 0.15) {
      if (wb.maxY > bestY || bestDist > 0) {
        bestDist = 0;
        bestY = wb.maxY;
      }
    } else if (bestDist > 0) {
      const d = Math.abs(wb.cx - x);
      if (d < bestDist) {
        bestDist = d;
        bestY = wb.maxY;
      }
    }
  }
  return bestY;
}

function getNearbyEntities(
  sim: Sim,
  entityById: Map<number, SimEntity>,
  px: number,
  py: number,
  maxRadius = 16,
  limit = 5,
): NearbyEntityInfo[] {
  const hits = new Map<number, NearbyEntityInfo>();
  for (let b = sim.world.getBodyList(); b; b = b.getNext()) {
    const bodyType = b.getType();
    const mass = b.getMass();
    for (let f = b.getFixtureList(); f; f = f.getNext()) {
      const meta = f.getUserData() as FixtureMeta | null;
      if (!meta || meta.isPlayer || meta.kind === 'wavebit' || meta.isChasingWave || meta.isKillZone) continue;
      if (meta.pickupKind !== undefined || meta.isSensor) continue;
      const ent = entityById.get(meta.entityId);
      if (!ent || !ent.alive) continue;
      const aabb = f.getAABB(0);
      const dx = Math.max(aabb.lowerBound.x - px, 0, px - aabb.upperBound.x);
      const dy = Math.max(aabb.lowerBound.y - py, 0, py - aabb.upperBound.y);
      const dist = Math.hypot(dx, dy);
      if (dist > maxRadius) continue;
      const prev = hits.get(meta.entityId);
      if (!prev || dist < prev.dist) {
        hits.set(meta.entityId, {
          id: meta.entityId,
          kind: meta.kind,
          body: bodyType,
          x: +ent.x.toFixed(2),
          y: +ent.y.toFixed(2),
          dist: +dist.toFixed(2),
          hazard: meta.isHazard,
          mass: +mass.toFixed(2),
        });
      }
    }
  }
  return [...hits.values()].sort((a, b) => a.dist - b.dist).slice(0, limit);
}

function idleInput(): Input {
  return { left: false, right: false, jump: false, down: false };
}

function pulseJump(ctx: BotContext, wantJump: boolean): Input {
  // Release for 1 step before pressing so jumpJustPressed always registers cleanly.
  if (wantJump && ctx.prevInput.jump) {
    return { left: false, right: true, jump: false, down: false };
  }
  return { left: false, right: true, jump: wantJump, down: false };
}

function makeIdleBot(): BotController {
  return {
    name: 'idle',
    label: 'Idle Bot (Run 1, 0 upgrades, no input)',
    save: emptySave(),
    timecapSec: 15,
    decide: () => idleInput(),
    evaluate(m) {
      const checks: BotMetrics['checks'] = [
        {
          name: 'Shop opened cleanly',
          status: m.isShopOpen ? 'PASS' : 'FAIL',
          detail: `isShopOpen=${m.isShopOpen}, endReason=${m.endReason}`,
        },
        {
          name: 'Wave catch time 1.8–4.5s',
          status:
            m.survivalSec >= 1.8 && m.survivalSec <= 4.5
              ? 'PASS'
              : m.survivalSec >= 1.4 && m.survivalSec <= 5.5
                ? 'WARN'
                : 'FAIL',
          detail: `${m.survivalSec.toFixed(2)}s`,
        },
        {
          name: 'Zero NaNs',
          status: m.nanCount === 0 ? 'PASS' : 'FAIL',
          detail: `${m.nanCount} NaNs`,
        },
        {
          name: 'Zero ground tunneling',
          status: m.tunnelingCount === 0 ? 'PASS' : 'FAIL',
          detail: `count=${m.tunnelingCount}, minY=${m.minPlayerY.toFixed(2)}`,
        },
      ];
      const verdict: Verdict = checks.some((c) => c.status === 'FAIL')
        ? 'FAIL'
        : checks.some((c) => c.status === 'WARN')
          ? 'WARN'
          : 'PASS';
      return { verdict, checks };
    },
  };
}

function makeBeginnerBot(): BotController {
  let queuedJumpAtStep: number | null = null;
  let lastTriggerStep = -999;
  const reactionSteps = 15; // ~250ms at 60 Hz

  return {
    name: 'beginner',
    label: 'Beginner Bot (Run 1, 0 upgrades, right + ~250ms reactive/periodic jump)',
    save: emptySave(),
    timecapSec: 60,
    decide(ctx) {
      const p = ctx.sim.player;
      if (ctx.stepIndex === 0) {
        queuedJumpAtStep = null;
        lastTriggerStep = -999;
      }

      // Simple sightline: sees hazards or tall solid blockers ~3..8.5 u ahead
      const threatAhead =
        ctx.worldView.hazards.some(
          (h) =>
            h.minX > p.x + 0.5 &&
            h.minX < p.x + 8.5 &&
            h.minY < p.y + 3.0 &&
            h.maxY > p.y - 1.8,
        ) ||
        ctx.worldView.solids.some(
          (s) =>
            s.minX > p.x + 0.5 &&
            s.minX < p.x + 8.0 &&
            s.maxY > p.y + 0.4 &&
            s.minY < p.y + 2.5 &&
            s.maxY - s.minY >= 1.5,
        );

      if (threatAhead && queuedJumpAtStep === null && ctx.stepIndex - lastTriggerStep >= 24) {
        queuedJumpAtStep = ctx.stepIndex + reactionSteps;
        lastTriggerStep = ctx.stepIndex;
      }

      let wantJump = false;
      if (queuedJumpAtStep !== null && ctx.stepIndex >= queuedJumpAtStep) {
        wantJump = true;
        queuedJumpAtStep = null;
      } else if (
        p.grounded &&
        ctx.stepIndex >= 15 &&
        ctx.stepIndex - ctx.lastJumpStep >= 75
      ) {
        // Beginner also periodically hops every ~1.25s while running forward
        wantJump = true;
      }

      return pulseJump(ctx, wantJump);
    },
    evaluate(m) {
      const checks: BotMetrics['checks'] = [
        {
          name: 'Survival >= 12s',
          status: m.survivalSec >= 12 ? 'PASS' : m.survivalSec >= 9 ? 'WARN' : 'FAIL',
          detail: `${m.survivalSec.toFixed(2)}s (${m.endReason})`,
        },
        {
          name: 'Distance >= 80 u',
          status: m.distanceTraveled >= 80 ? 'PASS' : m.distanceTraveled >= 60 ? 'WARN' : 'FAIL',
          detail: `${m.distanceTraveled.toFixed(2)} u (max ${m.maxDistance.toFixed(2)} u)`,
        },
        {
          name: 'Max wave gap > initial',
          status: m.maxWaveGapBody > m.initialWaveGapBody + 0.5 ? 'PASS' : 'FAIL',
          detail: `init=${m.initialWaveGapBody.toFixed(2)} u, max=${m.maxWaveGapBody.toFixed(2)} u, final=${m.finalWaveGapBody.toFixed(2)} u`,
        },
        {
          name: 'Zero NaNs',
          status: m.nanCount === 0 ? 'PASS' : 'FAIL',
          detail: `${m.nanCount} NaNs`,
        },
        {
          name: 'Zero ground tunneling',
          status: m.tunnelingCount === 0 ? 'PASS' : 'FAIL',
          detail: `count=${m.tunnelingCount}, minY=${m.minPlayerY.toFixed(2)}`,
        },
      ];
      const verdict: Verdict = checks.some((c) => c.status === 'FAIL')
        ? 'FAIL'
        : checks.some((c) => c.status === 'WARN')
          ? 'WARN'
          : 'PASS';
      return { verdict, checks };
    },
  };
}

function makeAverageBot(): BotController {
  const gravity = 9.81;

  function estimateJumpPeak(jumpForce: number, currentY: number): { apexY: number; airTime: number } {
    const tApex = jumpForce / gravity;
    const apexY = currentY + JUMP_INSTANT_LIFT + (jumpForce * jumpForce) / (2 * gravity);
    return { apexY, airTime: tApex * 2 };
  }

  return {
    name: 'average',
    label: 'Average Bot (Run 1, 0 upgrades, hazard/drop dodge + reachable low coins)',
    save: emptySave(),
    timecapSec: 60,
    decide(ctx) {
      const p = ctx.sim.player;
      const g = Math.abs(ctx.level.gravity || -gravity);
      const vxEst = Math.max(2, p.speed + Math.min(0, p.vx));
      const playerBottom = p.y - 1.36;
      const playerTop = p.y + 1.36;
      const playerRight = p.x + 1.11;

      const { apexY, airTime } = estimateJumpPeak(p.jumpForce, p.y);
      const jumpReachX = Math.max(4.5, vxEst * airTime * 0.45);
      void g;

      // Immediate ground or low hazard ahead
      const groundHazardAhead = ctx.worldView.hazards.some(
        (h) =>
          h.minX < playerRight + Math.min(5.2, Math.max(3.2, vxEst * 0.52)) &&
          h.maxX > p.x - 0.3 &&
          h.minY < playerTop + 1.1 &&
          h.maxY > playerBottom - 1.5,
      );

      // Aerial hazard that jumping would hit — stay low unless a ground hazard forces jump!
      const overheadHazard = ctx.worldView.hazards.some(
        (h) =>
          h.minX < playerRight + 5.0 &&
          h.maxX > p.x - 0.5 &&
          h.minY >= playerTop + 0.5 &&
          h.minY <= apexY + 1.5,
      );

      // Solid blocking prop / house wall ahead (non-one-way)
      const solidBlockerAhead = ctx.worldView.solids.some(
        (s) =>
          s.minX < playerRight + Math.min(6.2, vxEst * 0.65) &&
          s.maxX > p.x + 0.1 &&
          s.maxY > playerBottom + 0.7 &&
          s.minY < playerTop + 1.8 &&
          s.mass > 15, // light dynamic props get knocked chaotically; heavy houses/snorlax must be jumped over
      );

      // Steep wave crest / tall drop ahead
      const surfNow = getSurfaceYAt(ctx.worldView.wavebits, p.x, p.y - 1.36);
      const surfAhead = getSurfaceYAt(ctx.worldView.wavebits, p.x + 3.2, surfNow);
      const steepDropOrWall = surfAhead - surfNow > 1.8 || (surfNow - surfAhead > 3.5 && p.grounded);

      // Reachable low coin or powerup ahead (don't jump into a hazard for it!)
      const reachablePickup = ctx.worldView.pickups.some((pk) => {
        if (pk.pickupKind !== 'coin' && pk.pickupKind !== 'speed' && pk.pickupKind !== 'jump' && pk.pickupKind !== 'shield') {
          return false;
        }
        const dx = pk.cx - p.x;
        const dy = pk.cy - p.y;
        return dx >= 0.4 && dx <= Math.min(6.0, jumpReachX) && dy >= 1.2 && dy <= 7.2;
      });

      let wantJump = false;
      if (groundHazardAhead || solidBlockerAhead) {
        wantJump = true;
      } else if (!overheadHazard && (steepDropOrWall || reachablePickup)) {
        wantJump = true;
      } else if (p.vx < -2.0 && p.grounded && !overheadHazard) {
        // Unstick if pushed backward by recoil into an edge/wall
        wantJump = true;
      }

      // Only pulse jump when grounded or inside coyote window (avoid spamming buffer on bad frames)
      if (wantJump && !(p.grounded || ctx.wasGroundedRecently)) {
        wantJump = false;
      }

      return pulseJump(ctx, wantJump);
    },
    evaluate(m) {
      const checks: BotMetrics['checks'] = [
        {
          name: 'Survival >= 22s',
          status: m.survivalSec >= 22 ? 'PASS' : m.survivalSec >= 18 ? 'WARN' : 'FAIL',
          detail: `${m.survivalSec.toFixed(2)}s (${m.endReason})`,
        },
        {
          name: 'Distance >= 160 u',
          status: m.distanceTraveled >= 160 ? 'PASS' : m.distanceTraveled >= 130 ? 'WARN' : 'FAIL',
          detail: `${m.distanceTraveled.toFixed(2)} u (max ${m.maxDistance.toFixed(2)} u)`,
        },
        {
          name: 'Coins >= 10 (Run-1 upgrade)',
          status: m.coinsEarned >= 10 ? 'PASS' : m.coinsEarned >= 7 ? 'WARN' : 'FAIL',
          detail: `${m.coinsEarned} coins`,
        },
        {
          name: 'Zero NaNs',
          status: m.nanCount === 0 ? 'PASS' : 'FAIL',
          detail: `${m.nanCount} NaNs`,
        },
        {
          name: 'Zero ground tunneling',
          status: m.tunnelingCount === 0 ? 'PASS' : 'FAIL',
          detail: `count=${m.tunnelingCount}, minY=${m.minPlayerY.toFixed(2)}`,
        },
      ];
      const verdict: Verdict = checks.some((c) => c.status === 'FAIL')
        ? 'FAIL'
        : checks.some((c) => c.status === 'WARN')
          ? 'WARN'
          : 'PASS';
      return { verdict, checks };
    },
  };
}

function makeSkilledBot(): BotController {
  const save: Save = { coins: 0, bought: { jump: 1, health: 0, speed: 1 } };

  function predictArcHitsHazard(
    sim: Sim,
    hazards: WorldAABB[],
    gravity: number,
    jumpForce: number,
  ): boolean {
    const p = sim.player;
    const vx = Math.max(1, p.speed + Math.min(0, p.vx) * 0.5);
    for (let k = 1; k <= 14; k++) {
      const t = k * 0.08;
      const fx = p.x + vx * t;
      const fy = p.y + JUMP_INSTANT_LIFT + jumpForce * t - 0.5 * gravity * t * t;
      for (const h of hazards) {
        const hx0 = h.minX + h.vx * t - 0.95;
        const hx1 = h.maxX + h.vx * t + 0.95;
        const hy0 = h.minY + h.vy * t - 1.25;
        const hy1 = h.maxY + h.vy * t + 1.25;
        if (fx >= hx0 && fx <= hx1 && fy >= hy0 && fy <= hy1) {
          return true;
        }
      }
    }
    return false;
  }

  return {
    name: 'skilled',
    label: 'Skilled Bot (Run 2, jump:1 speed:1, ballistic hazard/coin/cloud pathing)',
    save,
    timecapSec: 60,
    decide(ctx) {
      const p = ctx.sim.player;
      const gravity = Math.abs(ctx.level.gravity || -9.81);
      const vxEff = Math.max(2, p.speed + Math.min(0, p.vx));
      const playerRight = p.x + 1.11;
      const playerBottom = p.y - 1.36;
      const playerTop = p.y + 1.36;
      const arcHitsHazard = predictArcHitsHazard(ctx.sim, ctx.worldView.hazards, gravity, p.jumpForce);
      const maxApexRise = JUMP_INSTANT_LIFT + (p.jumpForce * p.jumpForce) / (2 * gravity);

      // 1. Imminent ground/low hazard (using predicted movement)
      const imminentGroundHazard = ctx.worldView.hazards.some((h) => {
        const leadDist = Math.min(7.5, Math.max(3.8, vxEff * 0.56));
        const predMinX = h.minX + h.vx * 0.25;
        const predMaxX = h.maxX + h.vx * 0.25;
        const predMinY = h.minY + h.vy * 0.25;
        const predMaxY = h.maxY + h.vy * 0.25;
        return (
          predMinX < playerRight + leadDist &&
          predMaxX > p.x - 0.5 &&
          predMinY < playerTop + 1.2 &&
          predMaxY > playerBottom - 1.6
        );
      });

      // 2. Heavy solid blocker (falling house, snorlax, etc.) — jump well before edge
      const heavyBlocker = ctx.worldView.solids.some((s) => {
        if (s.mass <= 15) return false;
        const leadDist = Math.min(8.5, Math.max(4.5, vxEff * 0.65));
        return (
          s.minX < playerRight + leadDist &&
          s.maxX > p.x + 0.1 &&
          s.maxY > playerBottom + 0.6 &&
          s.minY < playerTop + 2.2
        );
      });

      // 3. Elevated one-way cloud platform leading toward upper coin line
      const cloudTarget = ctx.worldView.oneWays.some((ow) => {
        const dx = ow.minX - p.x;
        const dy = ow.maxY - playerBottom;
        return dx >= -0.5 && dx <= Math.min(9.0, vxEff * 0.72) && dy >= 1.5 && dy <= maxApexRise - 0.5;
      });

      // 4. Reachable coin or power-up above current lane
      const goodPickupAbove = ctx.worldView.pickups.some((pk) => {
        const dx = pk.cx - p.x;
        const dy = pk.cy - p.y;
        const maxLead = Math.min(8.0, vxEff * 0.62);
        return dx >= 0.4 && dx <= maxLead && dy >= 1.3 && dy <= maxApexRise + 0.8;
      });

      // 5. Steep rising wave ahead
      const surfNow = getSurfaceYAt(ctx.worldView.wavebits, p.x, p.y - 1.36);
      const surfAhead = getSurfaceYAt(ctx.worldView.wavebits, p.x + 3.8, surfNow);
      const bigWaveRise = surfAhead - surfNow > 1.7;

      // 6. Coyote jump opportunity when stepping off an elevated surface (house/cloud) toward air
      const justLeftElevated =
        !p.grounded && ctx.wasGroundedRecently && p.vy < 0 && p.y > surfNow + 3.0;

      // 7. Recoil recovery
      const stalledOrRecoil = p.vx < -1.5;

      let wantJump = false;
      if (imminentGroundHazard || heavyBlocker) {
        wantJump = true;
      } else if (justLeftElevated && !arcHitsHazard) {
        // Take coyote jump off elevated roofs/clouds to preserve height & snag upper coins!
        wantJump = true;
      } else if (!arcHitsHazard && (cloudTarget || goodPickupAbove || bigWaveRise || stalledOrRecoil)) {
        wantJump = true;
      }

      if (wantJump && !(p.grounded || ctx.wasGroundedRecently)) {
        wantJump = false;
      }

      // Shield lets skilled bot prioritize coins even if aerial hazard is close
      if (p.shieldActive && (goodPickupAbove || cloudTarget) && (p.grounded || ctx.wasGroundedRecently)) {
        wantJump = true;
      }

      return pulseJump(ctx, wantJump);
    },
    evaluate(m) {
      const targetSurvivalOrDist = m.survivalSec >= 35 || m.distanceTraveled >= 320;
      const checks: BotMetrics['checks'] = [
        {
          name: 'Survival >= 35s OR Distance >= 320 u',
          status: targetSurvivalOrDist
            ? 'PASS'
            : m.survivalSec >= 28 || m.distanceTraveled >= 250
              ? 'WARN'
              : 'FAIL',
          detail: `${m.survivalSec.toFixed(2)}s, ${m.distanceTraveled.toFixed(2)} u (${m.endReason})`,
        },
        {
          name: 'Coyote jumps fired',
          status: m.coyoteJumpCount > 0 ? 'PASS' : 'WARN',
          detail: `${m.coyoteJumpCount} / ${m.jumpCount} jumps were coyote jumps`,
        },
        {
          name: 'Chaotic prop knocks fired',
          status: m.knockCount > 0 ? 'PASS' : 'WARN',
          detail: `${m.knockCount} knocks (${Object.entries(m.knockedByKind).map(([k, v]) => `${k}:${v}`).join(', ') || 'none'})`,
        },
        {
          name: 'Zero NaNs',
          status: m.nanCount === 0 ? 'PASS' : 'FAIL',
          detail: `${m.nanCount} NaNs`,
        },
        {
          name: 'Zero ground tunneling',
          status: m.tunnelingCount === 0 ? 'PASS' : 'FAIL',
          detail: `count=${m.tunnelingCount}, minY=${m.minPlayerY.toFixed(2)}`,
        },
        {
          name: 'Zero softlocks',
          status: !m.softlockDetected ? 'PASS' : 'FAIL',
          detail: m.softlockDetected ? 'softlock detected' : 'none',
        },
      ];
      const verdict: Verdict = checks.some((c) => c.status === 'FAIL')
        ? 'FAIL'
        : checks.some((c) => c.status === 'WARN')
          ? 'WARN'
          : 'PASS';
      return { verdict, checks };
    },
  };
}

function makePeriodicProbeBot(name: string, label: string, jumpFn: (stepIndex: number) => boolean): BotController {
  return {
    name,
    label,
    save: emptySave(),
    timecapSec: 20,
    decide: (ctx) => ({
      left: false,
      right: true,
      jump: jumpFn(ctx.stepIndex),
      down: false,
    }),
    evaluate(m) {
      return {
        verdict: m.nanCount === 0 && m.tunnelingCount === 0 ? 'PASS' : 'FAIL',
        checks: [
          { name: 'Probe diagnostic', status: 'PASS', detail: `${m.survivalSec.toFixed(2)}s, ${m.distanceTraveled.toFixed(2)} u` },
        ],
      };
    },
  };
}

function classifyEndReason(sim: Sim, edgeGap: number, entityById: Map<number, SimEntity>): { reason: EndReason; detail: string } {
  if (!sim.player.isShopOpen) {
    return { reason: 'timecap', detail: `Reached timecap alive at x=${sim.player.x.toFixed(2)}, hp=${sim.player.health}` };
  }
  if (sim.player.health <= 0) {
    return { reason: 'hp0', detail: `HP reached 0 at x=${sim.player.x.toFixed(2)}, y=${sim.player.y.toFixed(2)}` };
  }
  // Check distance to killcollider vs chasing wave edge
  let nearKill = false;
  let killInfo = '';
  for (let b = sim.world.getBodyList(); b; b = b.getNext()) {
    for (let f = b.getFixtureList(); f; f = f.getNext()) {
      const meta = f.getUserData() as FixtureMeta | null;
      if (!meta || !meta.isKillZone) continue;
      const aabb = f.getAABB(0);
      const dx = Math.max(aabb.lowerBound.x - sim.player.x, 0, sim.player.x - aabb.upperBound.x);
      const dy = Math.max(aabb.lowerBound.y - sim.player.y, 0, sim.player.y - aabb.upperBound.y);
      const ent = entityById.get(meta.entityId);
      if (Math.hypot(dx, dy) < 2.2) {
        nearKill = true;
        killInfo = `killcollider#${meta.entityId}(parent=${ent?.parentId ?? 'none'})`;
      }
    }
  }
  if (edgeGap <= 2.5) {
    return { reason: 'wave', detail: `Caught by chasing wave (edgeGap=${edgeGap.toFixed(2)} u) at x=${sim.player.x.toFixed(2)}, y=${sim.player.y.toFixed(2)}` };
  }
  if (nearKill) {
    return { reason: 'killzone', detail: `Hit ${killInfo} at x=${sim.player.x.toFixed(2)}, y=${sim.player.y.toFixed(2)}` };
  }
  return { reason: 'wave', detail: `Shop triggered (edgeGap=${edgeGap.toFixed(2)} u) at x=${sim.player.x.toFixed(2)}, y=${sim.player.y.toFixed(2)}` };
}

function runBot(level: LevelData, bot: BotController, timecapOverride?: number): BotMetrics {
  const sim = createSim(level, bot.save);
  const defById = new Map<number, Entity>();
  for (const d of level.entities) defById.set(d.id, d);
  const entityById = new Map<number, SimEntity>();
  for (const e of sim.entities) entityById.set(e.id, e);
  const chasingEdges = extractChasingWaveEdges(level);

  const timecapSec = timecapOverride ?? bot.timecapSec;
  const maxSteps = Math.ceil(timecapSec / FIXED_DT);

  const startX = sim.player.x;
  let maxX = startX;
  let minPlayerY = sim.player.y;

  const initGaps = computeWaveGaps(sim, chasingEdges);
  let maxWaveGapBody = initGaps.bodyGap;
  let maxWaveGapEdge = initGaps.edgeGap;
  let lastGaps = initGaps;

  let coinsEarned = 0;
  const powerupsCollected = { speed: 0, jump: 0, shield: 0, total: 0 };
  const hurtEvents: HurtEventLog[] = [];
  let jumpCount = 0;
  let coyoteJumpCount = 0;
  let knockCount = 0;
  const knockedByKind: Record<string, number> = {};
  const knockedEntityIds = new Set<number>();

  let maxAbsVx = 0;
  let maxPosVx = 0;
  let maxNegVx: RecoilEvent | null = null;
  let stepsVxBelowNeg1 = 0;
  let stepsVxBelowNeg5 = 0;

  let activeRecoil: {
    startT: number;
    steps: number;
    minVx: number;
    startX: number;
    nearbyAtStart: NearbyEntityInfo[];
  } | null = null;
  const recoilEpisodes: RecoilEpisode[] = [];

  // Snag tracker: rolling 0.5s (30-step) window when holding right
  const hist: Array<{ t: number; x: number; vx: number; right: boolean }> = [];
  let activeSnag: {
    startT: number;
    startX: number;
    minVx: number;
    endT: number;
    endX: number;
    nearby: NearbyEntityInfo[];
  } | null = null;
  const snagPoints: SnagPoint[] = [];

  let nanCount = 0;
  let tunnelingCount = 0;
  const stepDurationsMs: number[] = [];

  let prevInput = idleInput();
  let prevGrounded = sim.player.grounded;
  let lastGroundedStep = sim.player.grounded ? 0 : -999;
  let lastJumpStep = -999;
  const coyoteWindowSteps = Math.ceil(COYOTE_TIME_SEC / FIXED_DT) + 1;

  let stepsRun = 0;
  let lastProgressX = startX;
  let lastProgressStep = 0;
  let softlockDetected = false;

  for (let i = 0; i < maxSteps; i++) {
    const worldView = perceiveWorld(sim, defById, entityById);
    const wasGroundedRecently = prevGrounded || i - lastGroundedStep <= coyoteWindowSteps;
    const input = bot.decide({
      sim,
      level,
      defById,
      stepIndex: i,
      time: sim.time,
      worldView,
      prevInput,
      prevGrounded,
      wasGroundedRecently,
      lastJumpStep,
    });

    const viewBounds = buildDesktopViewBounds(sim, level);
    const prevGroundedBeforeStep = sim.player.grounded;
    const prevVyBeforeStep = sim.player.vy;
    const t0 = performance.now();
    const events = sim.step(input, viewBounds);
    const elapsedMs = performance.now() - t0;
    stepDurationsMs.push(elapsedMs);
    stepsRun = i + 1;

    // NaN checks
    const p = sim.player;
    if (
      !Number.isFinite(p.x) ||
      !Number.isFinite(p.y) ||
      !Number.isFinite(p.vx) ||
      !Number.isFinite(p.vy) ||
      !Number.isFinite(p.rotationDeg) ||
      !Number.isFinite(p.health) ||
      !Number.isFinite(p.coins)
    ) {
      nanCount += 1;
    }
    for (let ei = 0; ei < sim.entities.length; ei++) {
      const e = sim.entities[ei];
      if (!e.alive) continue;
      if (!Number.isFinite(e.x) || !Number.isFinite(e.y) || !Number.isFinite(e.rotationDeg)) {
        nanCount += 1;
      }
    }

    if (p.x > maxX) maxX = p.x;
    if (p.y < minPlayerY) minPlayerY = p.y;
    if (!p.isShopOpen && p.y < -15) {
      tunnelingCount += 1;
    }

    if (p.x > lastProgressX + 0.5) {
      lastProgressX = p.x;
      lastProgressStep = i;
    }

    const gaps = computeWaveGaps(sim, chasingEdges);
    lastGaps = gaps;
    if (gaps.bodyGap > maxWaveGapBody) maxWaveGapBody = gaps.bodyGap;
    if (gaps.edgeGap > maxWaveGapEdge) maxWaveGapEdge = gaps.edgeGap;

    // Velocity & recoil tracking
    if (Math.abs(p.vx) > maxAbsVx) maxAbsVx = Math.abs(p.vx);
    if (p.vx > maxPosVx) maxPosVx = p.vx;
    if (p.vx < -1.0) stepsVxBelowNeg1 += 1;
    if (p.vx < -5.0) stepsVxBelowNeg5 += 1;
    if (p.vx < 0 && (!maxNegVx || p.vx < maxNegVx.vx)) {
      maxNegVx = {
        t: +sim.time.toFixed(3),
        vx: +p.vx.toFixed(3),
        vy: +p.vy.toFixed(3),
        px: +p.x.toFixed(2),
        py: +p.y.toFixed(2),
        nearby: getNearbyEntities(sim, entityById, p.x, p.y, 18, 5),
      };
    }

    if (p.vx < -1.0 && !p.isShopOpen) {
      if (!activeRecoil) {
        activeRecoil = {
          startT: sim.time,
          steps: 1,
          minVx: p.vx,
          startX: p.x,
          nearbyAtStart: getNearbyEntities(sim, entityById, p.x, p.y, 16, 4),
        };
      } else {
        activeRecoil.steps += 1;
        if (p.vx < activeRecoil.minVx) activeRecoil.minVx = p.vx;
      }
    } else if (activeRecoil) {
      if (activeRecoil.steps >= 10) {
        recoilEpisodes.push({
          startT: +activeRecoil.startT.toFixed(2),
          endT: +sim.time.toFixed(2),
          durationSec: +(activeRecoil.steps * FIXED_DT).toFixed(2),
          steps: activeRecoil.steps,
          minVx: +activeRecoil.minVx.toFixed(2),
          startX: +activeRecoil.startX.toFixed(2),
          endX: +p.x.toFixed(2),
          netProgress: +(p.x - activeRecoil.startX).toFixed(2),
          nearbyAtStart: activeRecoil.nearbyAtStart,
        });
      }
      activeRecoil = null;
    }

    // Snag point detection (holding right for >= 0.5s with < 2.0u progress)
    hist.push({ t: sim.time, x: p.x, vx: p.vx, right: input.right });
    if (hist.length > 31) hist.shift();
    if (hist.length === 31 && !p.isShopOpen) {
      const oldest = hist[0];
      const allRight = hist.every((h) => h.right);
      const dx = p.x - oldest.x;
      if (allRight && dx < 2.0) {
        const minWindowVx = Math.min(...hist.map((h) => h.vx));
        if (!activeSnag) {
          activeSnag = {
            startT: oldest.t,
            startX: oldest.x,
            minVx: minWindowVx,
            endT: sim.time,
            endX: p.x,
            nearby: getNearbyEntities(sim, entityById, p.x, p.y, 16, 4),
          };
        } else {
          activeSnag.endT = sim.time;
          activeSnag.endX = p.x;
          if (minWindowVx < activeSnag.minVx) activeSnag.minVx = minWindowVx;
        }
      } else if (activeSnag) {
        snagPoints.push({
          startT: +activeSnag.startT.toFixed(2),
          endT: +activeSnag.endT.toFixed(2),
          durationSec: +(activeSnag.endT - activeSnag.startT).toFixed(2),
          startX: +activeSnag.startX.toFixed(2),
          endX: +activeSnag.endX.toFixed(2),
          deltaX: +(activeSnag.endX - activeSnag.startX).toFixed(2),
          minVx: +activeSnag.minVx.toFixed(2),
          nearby: activeSnag.nearby,
        });
        activeSnag = null;
      }
    }

    // Events
    for (const ev of events) {
      if (ev.type === 'coin') {
        coinsEarned += 1;
      } else if (ev.type === 'powerup') {
        powerupsCollected.total += 1;
        if (ev.kind === 'speed') powerupsCollected.speed += 1;
        else if (ev.kind === 'jump') powerupsCollected.jump += 1;
        else if (ev.kind === 'shield') powerupsCollected.shield += 1;
      } else if (ev.type === 'hurt') {
        const ent = ev.entityId !== undefined ? entityById.get(ev.entityId) : undefined;
        hurtEvents.push({
          t: +sim.time.toFixed(2),
          entityId: ev.entityId,
          kind: ent?.kind ?? 'unknown',
          px: +p.x.toFixed(2),
          py: +p.y.toFixed(2),
          hpAfter: p.health,
        });
      } else if (ev.type === 'jump') {
        jumpCount += 1;
        lastJumpStep = i;
        // Coyote jump: airborne right before step and had grounded within coyote window
        if (!prevGroundedBeforeStep && wasGroundedRecently && prevVyBeforeStep <= 0.15) {
          coyoteJumpCount += 1;
        }
      } else if (ev.type === 'knock') {
        knockCount += 1;
        const k = ev.kind ?? 'unknown';
        knockedByKind[k] = (knockedByKind[k] ?? 0) + 1;
        if (ev.entityId !== undefined) knockedEntityIds.add(ev.entityId);
      }
    }

    if (p.grounded) {
      lastGroundedStep = i;
    }
    prevGrounded = p.grounded;
    prevInput = input;

    if (p.isShopOpen) {
      break;
    }
  }

  // Close open recoil episode / snag window at end of run
  if (activeRecoil && activeRecoil.steps >= 10) {
    recoilEpisodes.push({
      startT: +activeRecoil.startT.toFixed(2),
      endT: +sim.time.toFixed(2),
      durationSec: +(activeRecoil.steps * FIXED_DT).toFixed(2),
      steps: activeRecoil.steps,
      minVx: +activeRecoil.minVx.toFixed(2),
      startX: +activeRecoil.startX.toFixed(2),
      endX: +sim.player.x.toFixed(2),
      netProgress: +(sim.player.x - activeRecoil.startX).toFixed(2),
      nearbyAtStart: activeRecoil.nearbyAtStart,
    });
  }
  if (activeSnag) {
    snagPoints.push({
      startT: +activeSnag.startT.toFixed(2),
      endT: +activeSnag.endT.toFixed(2),
      durationSec: +(activeSnag.endT - activeSnag.startT).toFixed(2),
      startX: +activeSnag.startX.toFixed(2),
      endX: +activeSnag.endX.toFixed(2),
      deltaX: +(activeSnag.endX - activeSnag.startX).toFixed(2),
      minVx: +activeSnag.minVx.toFixed(2),
      nearby: activeSnag.nearby,
    });
  }

  if (!sim.player.isShopOpen && stepsRun - lastProgressStep >= Math.ceil(5 / FIXED_DT)) {
    softlockDetected = true;
  }

  const endInfo = classifyEndReason(sim, lastGaps.edgeGap, entityById);

  const sortedMs = [...stepDurationsMs].sort((a, b) => a - b);
  const sumMs = sortedMs.reduce((acc, v) => acc + v, 0);
  const meanMsPerStep = sortedMs.length > 0 ? sumMs / sortedMs.length : 0;
  const p95Idx = Math.min(sortedMs.length - 1, Math.floor(sortedMs.length * 0.95));
  const p95MsPerStep = sortedMs.length > 0 ? sortedMs[p95Idx] : 0;

  const metrics: BotMetrics = {
    name: bot.name,
    label: bot.label,
    save: bot.save,
    verdict: 'PASS',
    checks: [],
    survivalSec: +sim.time.toFixed(3),
    steps: stepsRun,
    endReason: endInfo.reason,
    isShopOpen: sim.player.isShopOpen,
    startX: +startX.toFixed(2),
    endX: +sim.player.x.toFixed(2),
    maxX: +maxX.toFixed(2),
    distanceTraveled: +(sim.player.x - startX).toFixed(2),
    maxDistance: +(maxX - startX).toFixed(2),
    minPlayerY: +minPlayerY.toFixed(2),
    initialWaveGapBody: +initGaps.bodyGap.toFixed(2),
    maxWaveGapBody: +maxWaveGapBody.toFixed(2),
    finalWaveGapBody: +lastGaps.bodyGap.toFixed(2),
    initialWaveGapEdge: +initGaps.edgeGap.toFixed(2),
    maxWaveGapEdge: +maxWaveGapEdge.toFixed(2),
    finalWaveGapEdge: +lastGaps.edgeGap.toFixed(2),
    coinsEarned,
    powerupsCollected,
    hurtCount: hurtEvents.length,
    hurtEvents,
    jumpCount,
    coyoteJumpCount,
    knockCount,
    knockedByKind,
    knockedEntityIds: [...knockedEntityIds],
    maxAbsVx: +maxAbsVx.toFixed(2),
    maxPosVx: +maxPosVx.toFixed(2),
    maxNegVx,
    stepsVxBelowNeg1,
    stepsVxBelowNeg5,
    recoilEpisodes,
    snagPoints,
    nanCount,
    tunnelingCount,
    softlockDetected,
    meanMsPerStep: +meanMsPerStep.toFixed(4),
    p95MsPerStep: +p95MsPerStep.toFixed(4),
    endDetail: endInfo.detail,
  };

  const evaluated = bot.evaluate(metrics);
  metrics.verdict = evaluated.verdict;
  metrics.checks = evaluated.checks;
  return metrics;
}

function formatMetrics(m: BotMetrics): string {
  const lines: string[] = [];
  lines.push(`=== [${m.verdict}] ${m.label} ===`);
  lines.push(
    `  Survival: ${m.survivalSec.toFixed(2)}s (${m.steps} steps) | End: ${m.endReason} | Shop: ${m.isShopOpen}`,
  );
  lines.push(`  End detail: ${m.endDetail}`);
  lines.push(
    `  X: ${m.startX} -> ${m.endX} (dist=${m.distanceTraveled} u, max=${m.maxDistance} u, minY=${m.minPlayerY})`,
  );
  lines.push(
    `  Wave gap (body): init=${m.initialWaveGapBody} u | max=${m.maxWaveGapBody} u | final=${m.finalWaveGapBody} u`,
  );
  lines.push(
    `  Wave gap (edge): init=${m.initialWaveGapEdge} u | max=${m.maxWaveGapEdge} u | final=${m.finalWaveGapEdge} u`,
  );
  lines.push(
    `  Coins: ${m.coinsEarned} | Power-ups: ${m.powerupsCollected.total} (speed:${m.powerupsCollected.speed}, jump:${m.powerupsCollected.jump}, shield:${m.powerupsCollected.shield})`,
  );
  lines.push(
    `  Jumps: ${m.jumpCount} (coyote: ${m.coyoteJumpCount}) | Hurts: ${m.hurtCount} | Knocks: ${m.knockCount} (${Object.entries(m.knockedByKind).map(([k, v]) => `${k}:${v}`).join(', ') || 'none'})`,
  );
  lines.push(
    `  Vel: max|vx|=${m.maxAbsVx} u/s | max+vx=${m.maxPosVx} | max-vx=${m.maxNegVx ? `${m.maxNegVx.vx} u/s @ t=${m.maxNegVx.t}s (${m.maxNegVx.px},${m.maxNegVx.py})` : 'none'}`,
  );
  if (m.maxNegVx && m.maxNegVx.nearby.length > 0) {
    lines.push(
      `    Nearby at max-vx: ${m.maxNegVx.nearby.map((n) => `${n.kind}#${n.id}(${n.body},d=${n.dist},x=${n.x},y=${n.y},m=${n.mass})`).join(', ')}`,
    );
  }
  lines.push(
    `  Recoil time: vx<-1 for ${m.stepsVxBelowNeg1} steps (${(m.stepsVxBelowNeg1 * FIXED_DT).toFixed(2)}s), vx<-5 for ${m.stepsVxBelowNeg5} steps (${(m.stepsVxBelowNeg5 * FIXED_DT).toFixed(2)}s), episodes>=10f: ${m.recoilEpisodes.length}`,
  );
  for (const ep of m.recoilEpisodes.slice(0, 5)) {
    lines.push(
      `    Recoil ${ep.startT}s..${ep.endT}s (${ep.durationSec}s, minVx=${ep.minVx}, x=${ep.startX}->${ep.endX}, net=${ep.netProgress}) near: ${ep.nearbyAtStart.map((n) => `${n.kind}#${n.id}`).join(', ')}`,
    );
  }
  if (m.snagPoints.length > 0) {
    lines.push(`  Snag points (${m.snagPoints.length}):`);
    for (const s of m.snagPoints.slice(0, 5)) {
      lines.push(
        `    Snag ${s.startT}s..${s.endT}s (${s.durationSec}s, x=${s.startX}->${s.endX}, dx=${s.deltaX}, minVx=${s.minVx}) near: ${s.nearby.map((n) => `${n.kind}#${n.id}(x=${n.x},y=${n.y})`).join(', ')}`,
      );
    }
  }
  if (m.hurtEvents.length > 0) {
    lines.push(
      `  Hurt log: ${m.hurtEvents.map((h) => `t=${h.t}s ${h.kind}#${h.entityId ?? '?'}(${h.px},${h.py},hp=${h.hpAfter})`).join('; ')}`,
    );
  }
  lines.push(
    `  Safety: NaNs=${m.nanCount} | tunneling=${m.tunnelingCount} | softlock=${m.softlockDetected} | step=${m.meanMsPerStep}ms mean / ${m.p95MsPerStep}ms p95`,
  );
  for (const c of m.checks) {
    lines.push(`    [${c.status}] ${c.name}: ${c.detail}`);
  }
  return lines.join('\n');
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const raw = readFileSync(args.levelPath, 'utf8');
  const level = JSON.parse(raw) as LevelData;

  const bots: BotController[] = [
    makeIdleBot(),
    makeBeginnerBot(),
    makeAverageBot(),
    makeSkilledBot(),
  ];

  const probes: BotController[] = [
    makePeriodicProbeBot('probe_no_jump', 'Probe: Run 1 hold right, no jump', () => false),
    makePeriodicProbeBot('probe_60_20', 'Probe: Run 1 hold right, i % 60 === 20', (i) => i % 60 === 20),
    makePeriodicProbeBot('probe_90_20', 'Probe: Run 1 hold right, i % 90 === 20', (i) => i % 90 === 20),
    makePeriodicProbeBot('probe_75_15', 'Probe: Run 1 hold right, i % 75 === 15', (i) => i % 75 === 15),
  ];

  const results = bots.map((b) => runBot(level, b, args.timecapOverride));
  const probeResults = probes.map((p) => runBot(level, p, args.timecapOverride));

  const overall: Verdict = results.some((r) => r.verdict === 'FAIL')
    ? 'FAIL'
    : results.some((r) => r.verdict === 'WARN')
      ? 'WARN'
      : 'PASS';

  if (args.json) {
    console.log(
      JSON.stringify(
        {
          levelPath: args.levelPath,
          overallVerdict: overall,
          bots: results,
          probes: probeResults,
        },
        null,
        2,
      ),
    );
  } else {
    console.log(`WaveWorld Headless Playtest QA — ${args.levelPath}`);
    console.log(`Overall Verdict: ${overall}\n`);
    for (const r of results) {
      console.log(formatMetrics(r));
      console.log('');
    }
    console.log('--- Diagnostic Probes (#36 Recoil Investigation) ---');
    for (const pr of probeResults) {
      console.log(formatMetrics(pr));
      console.log('');
    }
  }
}

main();
