import planck from 'planck';
import type { Entity, PickupKind, Shape, SpriteMeta } from '../data/types';

export const UNITY_DEFAULT_FRICTION = 0.4;
export const UNITY_DEFAULT_RESTITUTION = 0.0;
/**
 * Upper bound on explicit dynamic mass assigned to Box2D bodies.
 * Shipped snorlax_asleep uses 99,999,999 (~1e8); tested directly in Vitest to confirm stability.
 */
export const MAX_DYNAMIC_MASS = 1e9;

export const DEFAULT_LAYER_COLLISION_MATRIX: number[] = Array.from({ length: 32 }, (_, layer) => {
  if (layer === 8) return 0xfffffdff; // disables layer 9
  if (layer === 9) return 0xfffffcff; // disables layer 8 and layer 9
  return 0xffffffff;
});

export type Input = {
  left: boolean;
  right: boolean;
  jump: boolean;
  down: boolean;
};

export type ViewBounds = {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
};

export type SimEvent = {
  type:
    | 'shop'
    | 'coin'
    | 'powerup'
    | 'hurt'
    | 'jump'
    | 'superhop'
    | 'land'
    | 'kill'
    | 'knock'
    | 'impact'
    | 'bump';
  kind?: string;
  entityId?: number;
  x?: number;
  y?: number;
  intensity?: number;
};

export type FixtureMeta = {
  entityId: number;
  kind: string;
  isPlayer: boolean;
  isFootSensor: boolean;
  isSensor: boolean;
  isHazard: boolean;
  isOneWay: boolean;
  topRelY: number;
  rotOffsetRad: number;
  surfaceArcDeg: number;
  pickupKind?: PickupKind;
  isChasingWave: boolean;
  isKillZone: boolean;
  layer: number;
};

export type AABB = {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
};

export interface SimEntity {
  id: number;
  kind: string;
  x: number;
  y: number;
  rotationDeg: number;
  alive: boolean;
  body: Entity['body'];
  active: boolean;
  sprite?: SpriteMeta;
  animClip?: string;
  animSpeed?: number;
  isWaveBit: boolean;
  pickupKind?: PickupKind;
  chasingWave?: Entity['chasingWave'];
  parallaxScale?: number;
  z?: number;
  isShopUi: boolean;
  hazard: boolean;
  killZone: boolean;
  parentId?: number;
  eventualMass?: number;
  shopOption?: Entity['shopOption'];
  rawName?: string;
  playerSprites?: Entity['playerSprites'];
  auraSprites?: Entity['auraSprites'];
}

export type EntityRuntime = {
  def: Entity;
  state: SimEntity;
  body: planck.Body | null;
  fixtures: planck.Fixture[];
  isPlayer: boolean;
  isWaveBit: boolean;
  isChasingWave: boolean;
  isKillZone: boolean;
  pickupKind?: PickupKind;
  activated: boolean;
  prevBottomY: number;
  prevVx: number;
  prevVy: number;
  solidBottomRelY: number;
  localBounds: AABB;
  chasingEdgeLocal?: [planck.Vec2, planck.Vec2];
  prevChasingX: number;
  prevChasingY: number;
};

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function normalizeAngleDeg(deg: number): number {
  let a = deg % 360;
  if (a > 180) a -= 360;
  if (a <= -180) a += 360;
  return a;
}

export function pairKey(idA: number, idB: number): string {
  return idA < idB ? `${idA}:${idB}` : `${idB}:${idA}`;
}

export function isPickupKind(kind: string): kind is PickupKind {
  return kind === 'coin' || kind === 'speed' || kind === 'jump' || kind === 'shield';
}

export function inferPickupKind(ent: Entity): PickupKind | undefined {
  if (ent.pickupKind) return ent.pickupKind;
  if (isPickupKind(ent.kind) && ent.shapes.length > 0 && ent.shapes.every((s) => s.sensor)) {
    return ent.kind;
  }
  return undefined;
}

export function isPlayerEntity(ent: Entity): boolean {
  return ent.tag === 6 || ent.kind === 'char';
}

export function buildPlanckShape(shape: Shape): planck.Shape | null {
  const [ox, oy] = shape.offset;

  if (shape.kind === 'box') {
    const [w, h] = shape.size ?? [0, 0];
    if (w <= 0 || h <= 0) return null;
    return new planck.Box(w / 2, h / 2, new planck.Vec2(ox, oy), 0);
  }

  if (shape.kind === 'circle') {
    const r = shape.radius ?? 0;
    if (r <= 0) return null;
    return new planck.Circle(new planck.Vec2(ox, oy), r);
  }

  if (shape.kind === 'edge') {
    const pts = shape.points ?? [];
    if (pts.length < 2) return null;
    const vecs = pts.map(([px, py]) => new planck.Vec2(px + ox, py + oy));
    if (vecs.length === 2) {
      return new planck.Edge(vecs[0], vecs[1]);
    }
    return new planck.Chain(vecs, false);
  }

  if (shape.kind === 'polygon') {
    const pts = shape.points ?? [];
    if (pts.length < 3) return null;
    const vecs = pts.map(([px, py]) => new planck.Vec2(px + ox, py + oy));
    if (vecs.length <= 8 && isValidConvexCCW(vecs)) {
      return new planck.Polygon(vecs);
    }
    // Safe AABB fallback for any polygon violating Box2D vertex/convexity constraints
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const v of vecs) {
      if (v.x < minX) minX = v.x;
      if (v.x > maxX) maxX = v.x;
      if (v.y < minY) minY = v.y;
      if (v.y > maxY) maxY = v.y;
    }
    const w = maxX - minX;
    const h = maxY - minY;
    if (w <= 0 || h <= 0) return null;
    return new planck.Box(w / 2, h / 2, new planck.Vec2((minX + maxX) / 2, (minY + maxY) / 2), 0);
  }

  return null;
}

function isValidConvexCCW(verts: planck.Vec2[]): boolean {
  const n = verts.length;
  if (n < 3 || n > 8) return false;
  let area2 = 0;
  for (let i = 0; i < n; i++) {
    const a = verts[i];
    const b = verts[(i + 1) % n];
    const c = verts[(i + 2) % n];
    const dx1 = b.x - a.x;
    const dy1 = b.y - a.y;
    if (dx1 * dx1 + dy1 * dy1 <= 0.005 * 0.005) return false;
    area2 += a.x * b.y - b.x * a.y;
    const dx2 = c.x - b.x;
    const dy2 = c.y - b.y;
    const cross = dx1 * dy2 - dy1 * dx2;
    if (cross <= 1e-8) return false;
  }
  return area2 > 1e-4;
}

export function computeShapeTopRelY(shape: Shape): number {
  const [, oy] = shape.offset;
  if (shape.kind === 'box') {
    return oy + (shape.size?.[1] ?? 0) / 2;
  }
  if (shape.kind === 'circle') {
    return oy + (shape.radius ?? 0);
  }
  const pts = shape.points ?? [];
  if (pts.length === 0) return oy;
  let maxY = -Infinity;
  for (const [, py] of pts) {
    if (py + oy > maxY) maxY = py + oy;
  }
  return maxY;
}

export function computeShapeBottomRelY(shape: Shape): number {
  const [, oy] = shape.offset;
  if (shape.kind === 'box') {
    return oy - (shape.size?.[1] ?? 0) / 2;
  }
  if (shape.kind === 'circle') {
    return oy - (shape.radius ?? 0);
  }
  const pts = shape.points ?? [];
  if (pts.length === 0) return oy;
  let minY = Infinity;
  for (const [, py] of pts) {
    if (py + oy < minY) minY = py + oy;
  }
  return minY;
}

export function computeSolidBottomRelY(shapes: Shape[]): number {
  let minY = Infinity;
  for (const s of shapes) {
    if (s.sensor) continue;
    const b = computeShapeBottomRelY(s);
    if (b < minY) minY = b;
  }
  return Number.isFinite(minY) ? minY : 0;
}

export function computeLocalBounds(ent: Entity): AABB {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  if (ent.sprite && ent.sprite.w > 0 && ent.sprite.h > 0) {
    const [px, py] = ent.sprite.pivot ?? [0.5, 0.5];
    minX = Math.min(minX, -px * ent.sprite.w);
    maxX = Math.max(maxX, (1 - px) * ent.sprite.w);
    minY = Math.min(minY, -py * ent.sprite.h);
    maxY = Math.max(maxY, (1 - py) * ent.sprite.h);
  }

  for (const s of ent.shapes) {
    const [ox, oy] = s.offset;
    if (s.kind === 'box' && s.size) {
      minX = Math.min(minX, ox - s.size[0] / 2);
      maxX = Math.max(maxX, ox + s.size[0] / 2);
      minY = Math.min(minY, oy - s.size[1] / 2);
      maxY = Math.max(maxY, oy + s.size[1] / 2);
    } else if (s.kind === 'circle' && s.radius) {
      minX = Math.min(minX, ox - s.radius);
      maxX = Math.max(maxX, ox + s.radius);
      minY = Math.min(minY, oy - s.radius);
      maxY = Math.max(maxY, oy + s.radius);
    } else if (s.points) {
      for (const [px, py] of s.points) {
        minX = Math.min(minX, ox + px);
        maxX = Math.max(maxX, ox + px);
        minY = Math.min(minY, oy + py);
        maxY = Math.max(maxY, oy + py);
      }
    }
  }

  if (!Number.isFinite(minX)) {
    return { minX: -0.5, maxX: 0.5, minY: -0.5, maxY: 0.5 };
  }
  return { minX, maxX, minY, maxY };
}

export function aabbOverlaps(a: AABB, b: AABB): boolean {
  return a.maxX >= b.minX && a.minX <= b.maxX && a.maxY >= b.minY && a.minY <= b.maxY;
}

export function getWorldBounds(runtime: EntityRuntime): AABB {
  const { x, y } = runtime.state;
  const lb = runtime.localBounds;
  return {
    minX: x + lb.minX,
    maxX: x + lb.maxX,
    minY: y + lb.minY,
    maxY: y + lb.maxY,
  };
}

export function applyExplicitMass(body: planck.Body, targetMass: number): void {
  const safeMass = Math.min(Math.max(targetMass, 1e-4), MAX_DYNAMIC_MASS);
  // Ensure solid fixtures have positive density so Box2D computes realistic center-of-mass and inertia
  // (bodies that started static with density=0 would otherwise yield oldI=0 -> invI=1e6!).
  for (let f = body.getFixtureList(); f; f = f.getNext()) {
    const meta = f.getUserData() as FixtureMeta | null;
    if (!meta?.isSensor && !f.isSensor() && f.getDensity() <= 0) {
      f.setDensity(1);
    }
  }
  body.resetMassData();
  const oldMass = body.getMass();
  const oldCenter = body.getLocalCenter().clone();
  const oldI = body.getInertia();
  if (oldMass > 1e-6 && oldI > 1e-6 && Number.isFinite(oldMass) && Number.isFinite(oldI)) {
    const scale = safeMass / oldMass;
    body.setMassData({
      mass: safeMass,
      center: oldCenter,
      I: Math.max(oldI * scale, safeMass * 0.1),
    });
  } else {
    body.setMassData({
      mass: safeMass,
      center: oldCenter,
      I: Math.max(safeMass, 1e-3),
    });
  }
}

export function getFixtureFilter(
  layer: number | undefined,
  matrix: number[],
): { filterCategoryBits: number; filterMaskBits: number } {
  const safeLayer = layer !== undefined && layer >= 0 && layer <= 15 ? layer : 0;
  const maskRaw = matrix[safeLayer] ?? 0xffffffff;
  return {
    filterCategoryBits: 1 << safeLayer,
    filterMaskBits: maskRaw & 0xffff,
  };
}

export function shouldEnableOneWayContact(
  contact: planck.Contact,
  platFixture: planck.Fixture,
  otherFixture: planck.Fixture,
  platMeta: FixtureMeta,
  otherPrevBottomY: number,
  isPlatA: boolean,
): boolean {
  const platBody = platFixture.getBody();
  const otherBody = otherFixture.getBody();

  const angle = platBody.getAngle() + platMeta.rotOffsetRad;
  const upX = -Math.sin(angle);
  const upY = Math.cos(angle);

  const platTopY = platBody.getPosition().y + platMeta.topRelY;
  const eps = 0.08;
  const movingUp = otherBody.getLinearVelocity().y > 0.05;
  const cameFromAbove = otherPrevBottomY >= platTopY - eps;

  const wm = contact.getWorldManifold(null);
  if (!wm) {
    return !movingUp && cameFromAbove;
  }

  const sign = isPlatA ? 1 : -1;
  const dotUp = sign * (wm.normal.x * upX + wm.normal.y * upY);
  const cosHalfArc = Math.cos((platMeta.surfaceArcDeg * Math.PI) / 360);

  return dotUp > cosHalfArc && !movingUp && cameFromAbove;
}

export function getEdgeXAtY(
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

export function syncEntityStateFromBody(runtime: EntityRuntime): void {
  if (!runtime.body) return;
  const pos = runtime.body.getPosition();
  runtime.state.x = pos.x;
  runtime.state.y = pos.y;
  runtime.state.rotationDeg = normalizeAngleDeg(radToDeg(runtime.body.getAngle()));
}

export function createFixtureMeta(
  ent: Entity,
  shape: Shape,
  isPlayer: boolean,
  isWaveBit: boolean,
  isChasingWave: boolean,
  isKillZone: boolean,
  pickupKind: PickupKind | undefined,
): FixtureMeta {
  const isSensor = shape.sensor || pickupKind !== undefined || isChasingWave;
  const isFootSensor = isPlayer && shape.sensor;
  return {
    entityId: ent.id,
    kind: ent.kind,
    isPlayer,
    isFootSensor,
    isSensor,
    isHazard: ent.hazard && !isWaveBit && !isChasingWave,
    isOneWay: shape.oneWay && !isSensor,
    topRelY: computeShapeTopRelY(shape),
    rotOffsetRad: 0,
    surfaceArcDeg: 180,
    pickupKind,
    isChasingWave,
    isKillZone,
    layer: ent.layer ?? 0,
  };
}
