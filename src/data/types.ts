export type ShapeKind = 'box' | 'circle' | 'polygon' | 'edge';

export type Shape = {
  kind: ShapeKind;
  sensor: boolean;
  oneWay: boolean;
  /** Local-to-body offset in world units (already multiplied by world scale, mirrored for negative scale). */
  offset: [number, number];
  /** Box full width/height in world units (positive). */
  size?: [number, number];
  /** Circle radius in world units (positive). */
  radius?: number;
  /** Convex CCW vertices (<= 8 for polygon) or edge polyline points in world units relative to body origin. */
  points?: [number, number][];
};

export type SpriteMeta = {
  /** Original Unity spriteName (or fallback key). */
  name: string;
  /** Sanitized asset filename stem under /art/<key>.png. */
  key?: string;
  /** World width in Unity units (before/with scale as specified below: spriteSize * |scale|). */
  w: number;
  /** World height in Unity units (spriteSize * |scale|). */
  h: number;
  /** Normalized pivot [0..1, 0..1], bottom-left origin matching Unity. */
  pivot: [number, number];
  /** SpriteRenderer sorting order. */
  order: number;
  /** Horizontal flip flag (includes negative scaleX). */
  flipX: boolean;
  /** Vertical flip flag (includes negative scaleY). */
  flipY?: boolean;
  /** Whether renderer starts enabled. */
  enabled?: boolean;
  /** Tint hex color if non-white. */
  color?: string;
  /** Alpha 0..1 if < 1. */
  alpha?: number;
};

export type PickupKind = 'coin' | 'speed' | 'jump' | 'shield';

export type ShopOptionMeta = {
  type: 0 | 1 | 2 | 3; // 0 exit, 1 jump, 2 health, 3 speed
  maxPurchases: number;
  stateImages: string[]; // sanitized art keys or sprite names
};

export type AuraSpriteMeta = {
  slot: 'shield' | 'jump' | 'speed';
  sprite: SpriteMeta;
  color: string;
};

export type Entity = {
  id: number;
  kind: string;
  x: number;
  y: number;
  rotationDeg: number;
  body: 'dynamic' | 'kinematic' | 'static' | 'none';
  mass: number;
  hazard: boolean;
  shapes: Shape[];
  sprite?: SpriteMeta;
  eventualMass?: number;

  // Optional faithful Unity metadata (all additive, backwards-compatible with plan interface)
  tag?: number;
  layer?: number;
  z?: number;
  parentId?: number;
  gravityScale?: number;
  linearDrag?: number;
  angularDrag?: number;
  freezeX?: boolean;
  freezeY?: boolean;
  freezeRotation?: boolean;
  isWaveBit?: boolean;
  pickupKind?: PickupKind;
  chasingWave?: {
    vx: number;
    vyAmp: number;
    animSpeed: number;
  };
  killZone?: boolean;
  parallaxScale?: number;
  ignoreIds?: number[];
  animClip?: string;
  animSpeed?: number;
  shopOption?: ShopOptionMeta;
  /** Player-specific sprite overrides (run/jump/fall/return) and aura overlays. */
  playerSprites?: {
    jump?: string;
    falling?: string;
    return?: string;
  };
  auraSprites?: AuraSpriteMeta[];
  /** Scale applied to the object in Unity world space (for reference/debugging). */
  scaleX?: number;
  scaleY?: number;
  /** Original GameObject name for debugging. */
  rawName?: string;
  /** True if this object should render on top / screen space (like shop UI) or not be simulated as world prop. */
  isShopUi?: boolean;
};

export type WaveControllerData = {
  x: number;
  y?: number;
  id?: number;
  waveHeight?: number;
  waveWidth?: number;
  velocity?: number;
  baseHeight?: number;
  levelLength?: number;
};

export type WaveParams = {
  waveHeight: number;
  waveWidth: number;
  k: number;
  baseHeight: number;
  controllerSpeed: number;
  levelLength: number;
  wrapX: number;
};

export type AnimationFrame = {
  time: number;
  sprite: string; // sanitized art key under /art/<sprite>.png
  rawName?: string;
};

export type AnimationClipData = {
  name: string;
  sampleRate: number;
  loop: boolean;
  duration: number;
  frames: AnimationFrame[];
};

export type AudioMap = Record<string, string>;

export type LevelData = {
  gravity: number;
  viewHalfHeight: number;
  waveControllers: WaveControllerData[];
  entities: Entity[];

  // Optional multi-level metadata
  id?: string;
  name?: string;
  artBasePath?: string;
  themeBgColor?: string;

  // Optional rich metadata populated by tools/convert.ts
  waveParams?: WaveParams;
  layerCollisionMatrix?: number[];
  animations?: Record<string, AnimationClipData>;
  audioMap?: AudioMap;
  parallaxSmoothing?: number;
  shopWiggle?: {
    height: number;
    speed: number;
  };
  /** Mapping from original Unity spriteName -> sanitized /art/<key>.png filename stem. */
  spriteKeys?: Record<string, string>;
};
