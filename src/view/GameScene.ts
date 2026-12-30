import Phaser from 'phaser';
import type { AuraSpriteMeta, LevelData, SpriteMeta } from '../data/types';
import {
  FIXED_DT,
  MAX_STEPS_PER_FRAME,
  cloneSave,
  createSim,
  load,
  save,
  type Input,
  type Save,
  type ShopItem,
  type Sim,
  type SimEntity,
  type SimSnapshot,
  type StorageLike,
  type ViewBounds,
} from '../sim';
import type { AudioManager } from './audio';
import { HERO_ANIM_CLIPS, HERO_SPRITE_KEYS } from './heroAnims';
import type { Hud, LevelId } from './Hud';
import { PlayerAnimator, type HeroAnimState, type PlayerAnimatorOutput } from './PlayerAnimator';

const DEG_TO_RAD = Math.PI / 180;
const CULL_PAD_X = 12;
const CULL_PAD_Y = 10;
const PHONE_CSS_HEIGHT_MAX = 460;
const DESKTOP_CSS_HEIGHT_MIN = 720;
const PHONE_VIEW_HALF_HEIGHT = 8.0;
const AURA_WORLD_SIZE = 4.8;
const AURA_OFFSET_X = 0.12;
const AURA_OFFSET_Y = 0.12;
const EXACT_WORLD_AR_KEYS = new Set([
  'ground_1',
  'back_2',
  'wave_large_basic_3',
  'wave_2_0000_layer_6',
  'wave_2_0001_layer_4',
  'wave_2_0002_layer_2',
  'mountains_back',
  'middle_mountains',
  'hill',
  'clouds',
]);
const STAGGERED_ANIM_CLIPS = new Set([
  'coinAnim',
  'chickenAnim',
  'sawAnim',
  'sharkAnim',
  'shieldAnim',
  'speedAnim',
  'jumpAnim',
]);
const FX_POOL_SIZE = 48;
const FX_TEX_SIZE = 16;
const FX_DEPTH = 10;
const FX_DOT_KEY = '__fx_dot';
const FX_STAR_KEY = '__fx_star';
const SHAKE_DURATION_SEC = 0.22;
const SHAKE_MAX_AMP = 0.22;

type DisplayObj = Phaser.GameObjects.Image | Phaser.GameObjects.Sprite;

type EntityVisual = {
  entity: SimEntity;
  spriteMeta: SpriteMeta;
  obj: DisplayObj;
  isAnimated: boolean;
  lastFrameKey: string;
  halfW: number;
  halfH: number;
  baseFlipX: boolean;
  baseFlipY: boolean;
};

type AuraVisual = {
  slot: AuraSpriteMeta['slot'];
  obj: Phaser.GameObjects.Image;
};

type FxParticle = {
  obj: Phaser.GameObjects.Image;
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity: number;
  drag: number;
  age: number;
  life: number;
  sizeStart: number;
  sizeEnd: number;
  spin: number;
  alphaStart: number;
};

export type PlayerAnimDebugState = {
  state: HeroAnimState;
  clip: string;
  frameIndex: number;
  frameKey: string;
  timeScale: number;
  airTime: number;
  bumpTimer: number;
  hurtAnimTimer: number;
};

export type WaveWorldDebugHandle = {
  restart: () => void;
  getState: () => SimSnapshot;
  openShop: () => void;
  getStepCount: () => number;
  isPaused: () => boolean;
  getInput: () => Input;
  getLevelId: () => LevelId;
  switchLevel: (id: LevelId) => Promise<void>;
  getPlayerAnimState: () => PlayerAnimDebugState;
};

declare global {
  interface Window {
    __sim?: Sim;
    __waveworld?: WaveWorldDebugHandle;
    ReactNativeWebView?: { postMessage(msg: string): void };
    __WAVEWORLD_INITIAL_SAVE__?: Save;
  }
}

function postNativeMessage(payload: Record<string, unknown>): void {
  try {
    window.ReactNativeWebView?.postMessage(JSON.stringify(payload));
  } catch {
    // No-op in regular browsers or if WebView bridge rejects.
  }
}

function totalUpgradeCount(s: Save): number {
  return s.bought.jump + s.bought.health + s.bought.speed;
}

function mergeInitialSave(localSave: Save, nativeCandidate: unknown): Save {
  if (!nativeCandidate || typeof nativeCandidate !== 'object' || Array.isArray(nativeCandidate)) {
    return localSave;
  }
  const nativeSave = cloneSave(nativeCandidate as Save);
  const localUpgrades = totalUpgradeCount(localSave);
  const nativeUpgrades = totalUpgradeCount(nativeSave);
  if (nativeUpgrades > localUpgrades) return nativeSave;
  if (nativeUpgrades < localUpgrades) return localSave;
  return nativeSave.coins > localSave.coins ? nativeSave : localSave;
}

function safeStorage(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function hexToNumber(hex?: string): number | null {
  if (!hex) return null;
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return parseInt(clean, 16);
}

function getViewportCssSize(): { cssW: number; cssH: number } {
  const cssW = Math.max(1, window.visualViewport?.width || window.innerWidth || 1);
  const cssH = Math.max(1, window.visualViewport?.height || window.innerHeight || 1);
  return { cssW, cssH };
}

function isPortraitViewport(): boolean {
  const { cssW, cssH } = getViewportCssSize();
  return cssH > cssW;
}

export type GameSceneOptions = {
  level: LevelData;
  audio: AudioManager;
  hud: Hud;
  onProgress?: (fraction: number, status: string) => void;
  onReady?: () => void;
  onSwitchLevel?: (id: LevelId) => Promise<void>;
};

export class GameScene extends Phaser.Scene {
  private level: LevelData;
  private texPrefix = '';
  private readonly audio: AudioManager;
  private readonly hud: Hud;
  private readonly onProgress?: (fraction: number, status: string) => void;
  private readonly onReady?: () => void;
  private readonly onSwitchLevel?: (id: LevelId) => Promise<void>;

  private sim!: Sim;
  private visuals: EntityVisual[] = [];
  private playerVisual: EntityVisual | null = null;
  private playerBaseW = 3.004;
  private playerBaseH = 3.34;
  private playerSprites: { run: string; jump: string; falling: string; idle: string } = {
    run: 'run_000',
    jump: 'jump_stationary_008',
    falling: 'jump_stationary_009',
    idle: 'jump_stationary_000',
  };
  private readonly playerAnimator = new PlayerAnimator();
  private lastPlayerAnimOut: PlayerAnimatorOutput | null = null;
  private auras: AuraVisual[] = [];
  private fxPool: FxParticle[] = [];
  private fxCursor = 0;
  private shakeTime = 0;
  private shakeDuration = SHAKE_DURATION_SEC;
  private shakeAmp = 0;
  private chasingWaveEntities: SimEntity[] = [];

  private pxPerUnit = 20;
  private viewWorldW = 37;
  private viewWorldH = 21.17;
  private viewportCssH = 720;
  private parallaxSmoothing = 0.5;
  private readonly parallaxOffsets = new Map<number, number>();
  private prevCamX: number | null = null;

  private accumulator = 0;
  private lastMs = 0;
  private stepCount = 0;
  private blurred = false;
  private paused = false;
  private initialized = false;
  private shopOpenedOnce = false;

  constructor(options: GameSceneOptions) {
    super({ key: 'GameScene' });
    this.level = options.level;
    this.audio = options.audio;
    this.hud = options.hud;
    this.onProgress = options.onProgress;
    this.onReady = options.onReady;
    this.onSwitchLevel = options.onSwitchLevel;
    this.updateTexPrefix();
  }

  private updateTexPrefix(): void {
    this.texPrefix = this.level.id && this.level.id !== 'level1' ? `${this.level.id}:` : '';
  }

  private texKey(rawKey: string): string {
    return `${this.texPrefix}${rawKey}`;
  }

  private stripTexPrefix(key: string): string {
    return this.texPrefix && key.startsWith(this.texPrefix)
      ? key.slice(this.texPrefix.length)
      : key;
  }

  private animKey(clip: string): string {
    return `${this.texPrefix}${clip}`;
  }

  getLevelId(): LevelId {
    return this.level.id === 'level2' ? 'level2' : 'level1';
  }

  init(data?: { level?: LevelData }): void {
    if (data?.level) {
      this.level = data.level;
    }
    this.updateTexPrefix();
    this.initialized = false;
    this.shopOpenedOnce = false;
    this.accumulator = 0;
    this.stepCount = 0;
    this.playerAnimator.reset();
    this.lastPlayerAnimOut = null;
    this.prevCamX = null;
    this.shakeTime = 0;
    this.shakeAmp = 0;
    this.fxPool = [];
    this.fxCursor = 0;
  }

  private readonly onLoadProgress = (value: number): void => {
    this.onProgress?.(0.25 + value * 0.72, `Loading sprites… ${Math.round(value * 100)}%`);
  };

  preload(): void {
    const artBase = this.level.artBasePath || './art';
    const keys = this.collectTextureKeys();
    let queued = 0;
    for (const key of keys) {
      const namespacedKey = this.texKey(key);
      if (!this.textures.exists(namespacedKey)) {
        this.load.image(namespacedKey, `${artBase}/${key}.png`);
        queued += 1;
      }
    }
    if (queued === 0) {
      this.onProgress?.(0.95, 'Preparing scene…');
    }

    this.load.off('progress', this.onLoadProgress);
    this.load.on('progress', this.onLoadProgress);
  }

  private collectTextureKeys(): Set<string> {
    const keys = new Set<string>();
    for (const ent of this.level.entities) {
      if (ent.isShopUi) continue;
      if (ent.sprite?.key) keys.add(ent.sprite.key);
      if (ent.playerSprites) {
        if (ent.playerSprites.jump) keys.add(ent.playerSprites.jump);
        if (ent.playerSprites.falling) keys.add(ent.playerSprites.falling);
        if (ent.playerSprites.return) keys.add(ent.playerSprites.return);
      }
      if (ent.auraSprites) {
        for (const aura of ent.auraSprites) {
          if (aura.sprite.key) keys.add(aura.sprite.key);
        }
      }
    }
    if (this.level.animations) {
      for (const clip of Object.values(this.level.animations)) {
        for (const frame of clip.frames) {
          if (frame.sprite) keys.add(frame.sprite);
        }
      }
    }
    for (const key of HERO_SPRITE_KEYS) {
      keys.add(key);
    }
    return keys;
  }

  create(): void {
    const bgColor = this.level.themeBgColor || '#314D79';
    this.cameras.main.setBackgroundColor(bgColor);
    const container = document.getElementById('game-container');
    if (container) {
      container.style.backgroundColor = bgColor;
    }

    this.parallaxSmoothing = this.level.parallaxSmoothing ?? 0.5;
    this.viewportCssH = getViewportCssSize().cssH;
    this.viewWorldH = 2 * this.computeEffectiveHalfHeight(this.viewportCssH);

    this.playerAnimator.reset();
    this.lastPlayerAnimOut = null;
    this.buildAnimations();
    const initialSave = mergeInitialSave(load(safeStorage()), window.__WAVEWORLD_INITIAL_SAVE__);
    save(safeStorage(), initialSave);
    this.sim = createSim(this.level, initialSave);
    this.buildWorldVisuals();
    this.handleResize(this.scale.gameSize);

    this.scale.on('resize', this.handleResize, this);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    window.addEventListener('blur', this.onWindowBlur);
    window.addEventListener('pagehide', this.onWindowBlur);
    window.addEventListener('focus', this.onWindowFocus);
    window.addEventListener('resize', this.onWindowResize);
    window.addEventListener('orientationchange', this.onWindowResize);
    window.visualViewport?.addEventListener('resize', this.onWindowResize);

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.cleanupListeners, this);
    this.events.once(Phaser.Scenes.Events.DESTROY, this.cleanupListeners, this);

    this.initialized = true;
    this.lastMs = performance.now();
    this.accumulator = 0;
    this.stepCount = 0;
    this.checkPauseState();
    this.exposeGlobals();

    // Sync initial frame before dismissing loading screen so first paint is complete.
    this.syncCameraAndVisuals(false);
    this.hud.setActiveLevel(this.getLevelId());
    this.hud.setShopOpen(false);
    this.hud.updateHud(this.sim.player, this.computeWaveDistance(), this.audio.isMuted());
    postNativeMessage({ type: 'ready', save: cloneSave(this.sim.shop) });

    this.onProgress?.(1, 'Ready!');
    this.onReady?.();
  }

  private buildAnimations(): void {
    if (this.level.animations) {
      for (const [name, clip] of Object.entries(this.level.animations)) {
        const namespacedAnim = this.animKey(name);
        if (this.anims.exists(namespacedAnim)) continue;
        const frames: Phaser.Types.Animations.AnimationFrame[] = [];
        for (const frame of clip.frames) {
          const frameTexKey = this.texKey(frame.sprite);
          if (this.textures.exists(frameTexKey)) {
            frames.push({ key: frameTexKey });
          }
        }
        if (frames.length === 0) continue;
        this.anims.create({
          key: namespacedAnim,
          frames,
          frameRate: clip.sampleRate > 0 ? clip.sampleRate : 12,
          repeat: clip.loop ? -1 : 0,
        });
      }
    }

    for (const clip of HERO_ANIM_CLIPS) {
      const namespacedAnim = this.animKey(clip.key);
      if (this.anims.exists(namespacedAnim)) continue;
      const frames: Phaser.Types.Animations.AnimationFrame[] = [];
      for (const frameKey of clip.frames) {
        const frameTexKey = this.texKey(frameKey);
        if (this.textures.exists(frameTexKey)) {
          frames.push({ key: frameTexKey });
        }
      }
      if (frames.length === 0) continue;
      this.anims.create({
        key: namespacedAnim,
        frames,
        frameRate: clip.frameRate,
        repeat: clip.repeat,
      });
    }
  }

  private ensureFxTextures(): void {
    if (!this.textures.exists(FX_DOT_KEY)) {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0xffffff, 0.25);
      g.fillCircle(8, 8, 7.5);
      g.fillStyle(0xffffff, 0.6);
      g.fillCircle(8, 8, 5.2);
      g.fillStyle(0xffffff, 1.0);
      g.fillCircle(8, 8, 3.0);
      g.generateTexture(FX_DOT_KEY, FX_TEX_SIZE, FX_TEX_SIZE);
      g.destroy();
    }
    if (!this.textures.exists(FX_STAR_KEY)) {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0xffffff, 1.0);
      g.beginPath();
      g.moveTo(8, 0);
      g.lineTo(10.2, 5.8);
      g.lineTo(16, 8);
      g.lineTo(10.2, 10.2);
      g.lineTo(8, 16);
      g.lineTo(5.8, 10.2);
      g.lineTo(0, 8);
      g.lineTo(5.8, 5.8);
      g.closePath();
      g.fillPath();
      g.generateTexture(FX_STAR_KEY, FX_TEX_SIZE, FX_TEX_SIZE);
      g.destroy();
    }
  }

  private initFxPool(): void {
    this.ensureFxTextures();
    for (const p of this.fxPool) {
      p.obj.destroy();
    }
    this.fxPool = [];
    this.fxCursor = 0;
    for (let i = 0; i < FX_POOL_SIZE; i++) {
      const obj = this.add.image(0, 0, FX_DOT_KEY);
      obj.setDepth(FX_DEPTH);
      obj.setOrigin(0.5, 0.5);
      obj.setVisible(false);
      obj.setActive(false);
      this.fxPool.push({
        obj,
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        gravity: 0,
        drag: 0,
        age: 0,
        life: 0.4,
        sizeStart: 0.5,
        sizeEnd: 0.1,
        spin: 0,
        alphaStart: 1,
      });
    }
  }

  private resetJuiceState(): void {
    this.shakeTime = 0;
    this.shakeAmp = 0;
    this.playerAnimator.reset();
    this.lastPlayerAnimOut = null;
    for (const p of this.fxPool) {
      if (p.active || p.obj.visible) {
        p.active = false;
        p.obj.setVisible(false);
        p.obj.setActive(false);
      }
    }
  }

  private computeEffectiveHalfHeight(cssH: number): number {
    const desktopHalfH = this.level.viewHalfHeight;
    if (cssH <= PHONE_CSS_HEIGHT_MAX) return PHONE_VIEW_HALF_HEIGHT;
    if (cssH >= DESKTOP_CSS_HEIGHT_MIN) return desktopHalfH;
    const t = (cssH - PHONE_CSS_HEIGHT_MAX) / (DESKTOP_CSS_HEIGHT_MIN - PHONE_CSS_HEIGHT_MAX);
    return PHONE_VIEW_HALF_HEIGHT + (desktopHalfH - PHONE_VIEW_HALF_HEIGHT) * t;
  }

  private applyWorldDisplaySize(obj: DisplayObj, meta: SpriteMeta, entKind: string): void {
    if (entKind === 'char') {
      const sx = this.lastPlayerAnimOut?.scaleX ?? 1;
      const sy = this.lastPlayerAnimOut?.scaleY ?? 1;
      obj.setDisplaySize(this.playerBaseW * sx, this.playerBaseH * sy);
      return;
    }
    if (entKind === 'wavebit') {
      obj.setDisplaySize(meta.w + 0.04, meta.h);
      return;
    }
    const rawTexKey = this.stripTexPrefix(obj.texture?.key ?? '');
    if (EXACT_WORLD_AR_KEYS.has(rawTexKey) || (meta.key && EXACT_WORLD_AR_KEYS.has(meta.key))) {
      const effectiveKey = meta.key ?? rawTexKey;
      const isTiledParallax =
        effectiveKey === 'hill' ||
        effectiveKey === 'mountains_back' ||
        effectiveKey === 'middle_mountains' ||
        effectiveKey === 'back_2';
      obj.setDisplaySize(isTiledParallax ? meta.w + 0.22 : meta.w, meta.h);
      return;
    }
    const frame = obj.frame;
    if (meta.w > 0 && meta.h > 0 && frame && frame.width > 0 && frame.height > 0) {
      const naturalAR = frame.width / frame.height;
      if (Math.abs(meta.w / meta.h - naturalAR) / naturalAR > 0.12) {
        obj.setDisplaySize(meta.h * naturalAR, meta.h);
        return;
      }
    }
    obj.setDisplaySize(meta.w, meta.h);
  }

  private buildWorldVisuals(): void {
    this.visuals = [];
    this.playerVisual = null;
    this.auras = [];
    this.chasingWaveEntities = [];
    this.parallaxOffsets.clear();
    this.prevCamX = null;

    for (const ent of this.sim.entities) {
      if (ent.chasingWave) {
        this.chasingWaveEntities.push(ent);
      }

      const meta = ent.sprite;
      const rawSpriteKey = meta?.key;
      if (ent.isShopUi || !meta || !rawSpriteKey) continue;
      const spriteKey = this.texKey(rawSpriteKey);
      if (!this.textures.exists(spriteKey)) continue;

      if (ent.parallaxScale && ent.parallaxScale !== 0) {
        this.parallaxOffsets.set(ent.parallaxScale, 0);
      }

      if (ent.kind === 'char') {
        this.playerBaseW = meta.w;
        this.playerBaseH = meta.h;
      }

      const animName = ent.animClip ? this.animKey(ent.animClip) : '';
      const hasAnim = Boolean(animName && this.anims.exists(animName));
      const obj: DisplayObj = hasAnim
        ? this.add.sprite(ent.x, -ent.y, spriteKey)
        : this.add.image(ent.x, -ent.y, spriteKey);

      obj.setOrigin(meta.pivot[0], 1 - meta.pivot[1]);
      obj.setDepth(meta.order);
      obj.setFlipX(Boolean(meta.flipX));
      obj.setFlipY(Boolean(meta.flipY));
      this.applyWorldDisplaySize(obj, meta, ent.kind);
      obj.setVisible(false);

      const tint = hexToNumber(meta.color);
      if (tint !== null) {
        obj.setTint(tint);
      }
      if (meta.alpha !== undefined && meta.alpha < 1) {
        obj.setAlpha(meta.alpha);
      }

      if (hasAnim && ent.animClip && animName && obj instanceof Phaser.GameObjects.Sprite) {
        const speed = ent.animSpeed ?? 1;
        if (speed === 0) {
          // Hold frame 0 for frozen animations (e.g. chasing wave id=419).
          const clip = this.level.animations?.[ent.animClip];
          const firstRawKey = clip?.frames[0]?.sprite;
          const firstKey = firstRawKey ? this.texKey(firstRawKey) : '';
          if (firstKey && this.textures.exists(firstKey)) {
            obj.setTexture(firstKey);
          }
        } else {
          obj.play(animName);
          obj.anims.timeScale = speed;
          if (STAGGERED_ANIM_CLIPS.has(ent.animClip)) {
            obj.anims.setProgress((((ent.id * 0.61803398875) % 1) + 1) % 1);
          }
        }
        this.applyWorldDisplaySize(obj, meta, ent.kind);
      }

      const visual: EntityVisual = {
        entity: ent,
        spriteMeta: meta,
        obj,
        isAnimated: hasAnim && obj instanceof Phaser.GameObjects.Sprite,
        lastFrameKey: obj.texture.key,
        halfW: Math.max(meta.w, obj.displayWidth) * 0.5,
        halfH: Math.max(meta.h, obj.displayHeight) * 0.5,
        baseFlipX: Boolean(meta.flipX),
        baseFlipY: Boolean(meta.flipY),
      };

      this.visuals.push(visual);

      if (ent.kind === 'char') {
        this.playerVisual = visual;
        this.playerBaseW = meta.w;
        this.playerBaseH = meta.h;
        this.playerSprites = {
          run: spriteKey,
          jump: this.texKey(ent.playerSprites?.jump ?? rawSpriteKey),
          falling: this.texKey(ent.playerSprites?.falling ?? rawSpriteKey),
          idle: this.texKey(ent.playerSprites?.return ?? rawSpriteKey),
        };
        this.playerAnimator.reset();
        this.lastPlayerAnimOut = null;

        if (ent.auraSprites) {
          for (const aura of ent.auraSprites) {
            if (!aura.sprite.key) continue;
            const auraTexKey = this.texKey(aura.sprite.key);
            if (!this.textures.exists(auraTexKey)) continue;
            const auraImg = this.add.image(
              ent.x + AURA_OFFSET_X,
              -(ent.y + AURA_OFFSET_Y),
              auraTexKey,
            );
            auraImg.setOrigin(0.5, 0.5);
            auraImg.setDisplaySize(
              aura.sprite.w || AURA_WORLD_SIZE,
              aura.sprite.h || AURA_WORLD_SIZE,
            );
            auraImg.setDepth(0.95);
            const auraTint = hexToNumber(aura.color);
            if (auraTint !== null) {
              auraImg.setTint(auraTint);
            }
            auraImg.setAlpha(0.72);
            auraImg.setVisible(false);
            this.auras.push({ slot: aura.slot, obj: auraImg });
          }
        }
      }
    }

    this.initFxPool();
  }

  private rebindVisualsToSim(): void {
    const byId = new Map<number, SimEntity>();
    for (const ent of this.sim.entities) {
      byId.set(ent.id, ent);
    }

    this.chasingWaveEntities = [];
    for (const ent of this.sim.entities) {
      if (ent.chasingWave) this.chasingWaveEntities.push(ent);
    }

    for (const v of this.visuals) {
      const next = byId.get(v.entity.id);
      if (!next) continue;
      v.entity = next;
      v.obj.setFlipX(v.baseFlipX);
      v.obj.setFlipY(v.baseFlipY);
      v.obj.setAlpha(v.spriteMeta.alpha ?? 1);
      v.obj.setRotation(-(next.rotationDeg ?? 0) * DEG_TO_RAD);
      if (v.isAnimated && next.animClip && v.obj instanceof Phaser.GameObjects.Sprite) {
        const animName = this.animKey(next.animClip);
        const speed = next.animSpeed ?? 1;
        if (speed === 0) {
          v.obj.anims.stop();
          const clip = this.level.animations?.[next.animClip];
          const firstRawKey = clip?.frames[0]?.sprite;
          const firstKey = firstRawKey ? this.texKey(firstRawKey) : '';
          if (firstKey && this.textures.exists(firstKey)) {
            v.obj.setTexture(firstKey);
          }
        } else {
          v.obj.play(animName, true);
          v.obj.anims.timeScale = speed;
          if (STAGGERED_ANIM_CLIPS.has(next.animClip)) {
            v.obj.anims.setProgress((((next.id * 0.61803398875) % 1) + 1) % 1);
          }
        }
        this.applyWorldDisplaySize(v.obj, v.spriteMeta, next.kind);
        v.lastFrameKey = v.obj.texture.key;
      }
    }

    this.playerAnimator.reset();
    this.lastPlayerAnimOut = null;
    for (const key of Array.from(this.parallaxOffsets.keys())) {
      this.parallaxOffsets.set(key, 0);
    }
    this.prevCamX = null;
    this.resetJuiceState();
  }

  private readonly handleResize = (gameSize: Phaser.Structs.Size): void => {
    const { cssW, cssH } = getViewportCssSize();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const bufW = Math.max(1, gameSize.width || Math.round(cssW * dpr));
    const bufH = Math.max(1, gameSize.height || Math.round(cssH * dpr));
    this.viewportCssH = cssH;
    this.viewWorldH = 2 * this.computeEffectiveHalfHeight(cssH);
    this.pxPerUnit = Math.max(1, bufH / this.viewWorldH);
    this.viewWorldW = bufW / this.pxPerUnit;

    const cam = this.cameras.main;
    cam.setZoom(this.pxPerUnit);
    cam.setSize(bufW, bufH);
    this.checkPauseState();
  };

  private readonly onWindowResize = (): void => {
    this.viewportCssH = getViewportCssSize().cssH;
    this.checkPauseState();
  };

  private readonly onVisibilityChange = (): void => {
    this.checkPauseState();
  };

  private readonly onWindowBlur = (): void => {
    this.blurred = true;
    this.checkPauseState();
  };

  private readonly onWindowFocus = (): void => {
    this.blurred = false;
    this.checkPauseState();
  };

  private checkPauseState(): void {
    const portrait = isPortraitViewport();
    const shouldPause = document.hidden || this.blurred || portrait;
    this.hud.setPortrait(portrait);

    if (shouldPause !== this.paused) {
      this.paused = shouldPause;
      this.accumulator = 0;
      this.lastMs = performance.now();
      if (shouldPause) {
        this.shakeTime = 0;
        this.shakeAmp = 0;
        this.hud.clearInputs();
      }
      this.audio.setPaused(shouldPause);
    }
  }

  private exposeGlobals(): void {
    window.__sim = this.sim;
    window.__waveworld = {
      restart: () => this.restartRun(),
      getState: () => this.sim.getState(),
      openShop: () => this.openShopNow(),
      getStepCount: () => this.stepCount,
      isPaused: () => this.paused,
      getInput: () => this.hud.getInput(),
      getLevelId: () => this.getLevelId(),
      switchLevel: (id: LevelId) =>
        this.onSwitchLevel ? this.onSwitchLevel(id) : Promise.resolve(),
      getPlayerAnimState: () => {
        const sprite =
          this.playerVisual?.obj instanceof Phaser.GameObjects.Sprite
            ? this.playerVisual.obj
            : null;
        const p = this.sim.player;
        const currentFrame = sprite?.anims.currentFrame;
        return {
          state: this.lastPlayerAnimOut?.state ?? 'idle',
          clip: this.lastPlayerAnimOut?.clip ?? 'hero_idle',
          frameIndex: currentFrame?.index ?? 0,
          frameKey: this.stripTexPrefix(sprite?.texture.key ?? ''),
          timeScale: this.lastPlayerAnimOut?.timeScale ?? 1,
          airTime: p.airTime,
          bumpTimer: p.bumpTimer,
          hurtAnimTimer: p.hurtAnimTimer,
        };
      },
    };
  }

  buyUpgrade(item: ShopItem): boolean {
    const ok = this.sim.buyUpgrade(item);
    if (ok) {
      save(safeStorage(), this.sim.shop);
      postNativeMessage({ type: 'save', save: cloneSave(this.sim.shop) });
      postNativeMessage({ type: 'haptic', style: 'success' });
      this.audio.playSfx('buy', 0.72);
      this.hud.updateShop(this.sim.shop);
      this.hud.updateHud(this.sim.player, this.computeWaveDistance(), this.audio.isMuted());
    } else {
      postNativeMessage({ type: 'haptic', style: 'error' });
      this.audio.playSfx('nobuy', 0.65);
    }
    return ok;
  }

  openShopNow(): void {
    this.shakeTime = 0;
    this.shakeAmp = 0;
    this.sim.openShop();
    save(safeStorage(), this.sim.shop);
    postNativeMessage({ type: 'save', save: cloneSave(this.sim.shop) });
    if (!this.shopOpenedOnce) {
      this.shopOpenedOnce = true;
      this.audio.onShopOpen();
    }
    this.hud.setShopOpen(true, this.sim.shop);
  }

  restartRun(): void {
    save(safeStorage(), this.sim.shop);
    postNativeMessage({ type: 'save', save: cloneSave(this.sim.shop) });
    this.sim = createSim(this.level, load(safeStorage()));
    window.__sim = this.sim;
    this.rebindVisualsToSim();

    this.accumulator = 0;
    this.lastMs = performance.now();
    this.stepCount = 0;
    this.shopOpenedOnce = false;

    this.hud.setShopOpen(false);
    this.hud.clearInputs();
    this.audio.onRunStart();

    this.syncCameraAndVisuals(false);
    this.hud.updateHud(this.sim.player, this.computeWaveDistance(), this.audio.isMuted());
  }

  isPaused(): boolean {
    return this.paused;
  }

  isShopOpen(): boolean {
    return this.sim ? this.sim.player.isShopOpen : false;
  }

  private getCurrentCamCenter(): { x: number; y: number } {
    const isPhone = this.viewportCssH <= PHONE_CSS_HEIGHT_MAX;
    const leadFrac = isPhone ? 0.22 : 0.25;
    const yOffset = isPhone ? 1.35 : 2.0;
    return {
      x: this.sim.player.x + this.viewWorldW * leadFrac,
      y: this.sim.player.y + yOffset,
    };
  }

  private getSimViewBounds(): ViewBounds {
    const c = this.getCurrentCamCenter();
    const hw = this.viewWorldW * 0.5 + 1;
    const hh = this.viewWorldH * 0.5 + 1;
    return {
      minX: c.x - hw,
      maxX: c.x + hw,
      minY: c.y - hh,
      maxY: c.y + hh,
    };
  }

  private computeWaveDistance(): number {
    let minGap = Infinity;
    for (const cw of this.chasingWaveEntities) {
      if (!cw.alive) continue;
      const gap = this.sim.player.x - cw.x;
      if (gap < minGap) minGap = gap;
    }
    if (!Number.isFinite(minGap)) return 0;
    return Math.max(0, minGap);
  }

  private triggerShake(amp: number): void {
    const capped = Math.min(SHAKE_MAX_AMP, Math.max(0, amp));
    if (capped <= 0) return;
    const remaining =
      this.shakeTime > 0 ? this.shakeAmp * (this.shakeTime / this.shakeDuration) : 0;
    if (capped >= remaining) {
      this.shakeAmp = capped;
      this.shakeTime = this.shakeDuration;
    }
  }

  private spawnFxParticle(
    texKey: string,
    tint: number,
    x: number,
    y: number,
    vx: number,
    vy: number,
    gravity: number,
    drag: number,
    life: number,
    sizeStart: number,
    sizeEnd: number,
    spin: number,
    alphaStart = 1,
  ): void {
    if (this.fxPool.length === 0) return;
    const p = this.fxPool[this.fxCursor];
    this.fxCursor = (this.fxCursor + 1) % this.fxPool.length;
    p.active = true;
    p.x = x;
    p.y = y;
    p.vx = vx;
    p.vy = vy;
    p.gravity = gravity;
    p.drag = drag;
    p.age = 0;
    p.life = life;
    p.sizeStart = sizeStart;
    p.sizeEnd = sizeEnd;
    p.spin = spin;
    p.alphaStart = alphaStart;
    p.obj.setTexture(texKey);
    p.obj.setTint(tint);
    p.obj.setPosition(x, -y);
    p.obj.setScale(sizeStart / FX_TEX_SIZE);
    p.obj.setAlpha(alphaStart);
    p.obj.setRotation(Math.random() * Math.PI * 2);
    p.obj.setVisible(true);
    p.obj.setActive(true);
  }

  private spawnCoinBurst(x: number, y: number): void {
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
      const spd = 2.6 + Math.random() * 2.8;
      const tint = i % 2 === 0 ? 0xffd54a : 0xfff3b0;
      this.spawnFxParticle(
        FX_STAR_KEY,
        tint,
        x,
        y,
        Math.cos(ang) * spd,
        Math.sin(ang) * spd + 1.8,
        -6,
        1.5,
        0.36 + Math.random() * 0.16,
        0.48 + Math.random() * 0.25,
        0.08,
        (Math.random() - 0.5) * 10,
      );
    }
  }

  private spawnPowerupBurst(x: number, y: number, kind?: string): void {
    const tint =
      kind === 'shield' ? 0x22d3ee : kind === 'jump' ? 0xe879f9 : 0xfde047;
    for (let i = 0; i < 10; i++) {
      const ang = (i / 10) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
      const spd = 3.6 + Math.random() * 3.8;
      this.spawnFxParticle(
        FX_STAR_KEY,
        i % 3 === 0 ? 0xffffff : tint,
        x,
        y,
        Math.cos(ang) * spd,
        Math.sin(ang) * spd + 1.0,
        -4,
        2.0,
        0.45 + Math.random() * 0.2,
        0.55 + Math.random() * 0.3,
        0.1,
        (Math.random() - 0.5) * 12,
      );
    }
  }

  private spawnKnockBurst(x: number, y: number, intensity: number): void {
    const isL2 = this.getLevelId() === 'level2';
    const cA = isL2 ? 0xfef3c7 : 0xf1f5f9;
    const cB = isL2 ? 0xfdba74 : 0xfde68a;
    const scale = 0.75 + 0.35 * intensity;
    for (let i = 0; i < 5; i++) {
      const ang = (i / 5) * Math.PI * 2 + Math.random() * 0.5;
      const spd = (2.2 + Math.random() * 2.8) * scale;
      this.spawnFxParticle(
        FX_DOT_KEY,
        i % 2 === 0 ? cA : cB,
        x,
        y,
        Math.cos(ang) * spd,
        Math.abs(Math.sin(ang)) * spd + 1.6,
        -8,
        2.2,
        0.28 + Math.random() * 0.14,
        (0.45 + Math.random() * 0.28) * scale,
        0.1,
        0,
        0.9,
      );
    }
  }

  private spawnSuperhopBurst(x: number, y: number, intensity: number): void {
    const isL2 = this.getLevelId() === 'level2';
    const cA = isL2 ? 0x2dd4bf : 0x7dd3fc;
    const cB = isL2 ? 0xfb923c : 0xffffff;
    const footY = y - 1.2;
    const scale = 0.8 + 0.35 * intensity;
    for (let i = 0; i < 8; i++) {
      const side = (i - 3.5) * 0.85 + (Math.random() - 0.5) * 0.6;
      this.spawnFxParticle(
        FX_DOT_KEY,
        i % 2 === 0 ? cA : cB,
        x + (Math.random() - 0.5) * 0.9,
        footY,
        side * 1.45,
        (2.4 + Math.random() * 3.2) * scale,
        -12,
        1.2,
        0.35 + Math.random() * 0.18,
        (0.38 + Math.random() * 0.28) * scale,
        0.08,
        0,
        0.95,
      );
    }
  }

  private spawnLandBurst(x: number, y: number, intensity: number): void {
    const isL2 = this.getLevelId() === 'level2';
    const tint = isL2 ? 0xfed7aa : 0xe2e8f0;
    const scale = 0.7 + 0.5 * intensity;
    for (let i = 0; i < 4; i++) {
      const dir = i % 2 === 0 ? -1 : 1;
      this.spawnFxParticle(
        FX_DOT_KEY,
        tint,
        x + dir * (0.2 + Math.random() * 0.3),
        y,
        dir * (2.0 + Math.random() * 2.5) * scale,
        0.8 + Math.random() * 1.4,
        -6,
        3.5,
        0.22 + Math.random() * 0.12,
        (0.38 + Math.random() * 0.22) * scale,
        0.08,
        0,
        0.85,
      );
    }
  }

  private spawnImpactBurst(x: number, y: number, intensity: number): void {
    const isL2 = this.getLevelId() === 'level2';
    const cA = isL2 ? 0xfdba74 : 0xf1f5f9;
    const cB = isL2 ? 0x2dd4bf : 0x7dd3fc;
    const scale = 0.75 + 0.55 * intensity;
    for (let i = 0; i < 10; i++) {
      const spread = (i / 9) * 2 - 1;
      const vx = spread * (4.2 + Math.random() * 3.8) * scale;
      const vy = (2.6 + Math.random() * 4.4) * scale;
      this.spawnFxParticle(
        FX_DOT_KEY,
        i % 2 === 0 ? cA : cB,
        x + spread * 1.2,
        y,
        vx,
        vy,
        -10,
        1.8,
        0.38 + Math.random() * 0.24,
        (0.52 + Math.random() * 0.36) * scale,
        0.14,
        0,
        0.92,
      );
    }
  }

  private updateFxPool(dt: number): void {
    if (dt <= 0) return;
    for (let i = 0; i < this.fxPool.length; i++) {
      const p = this.fxPool[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        p.obj.setVisible(false);
        p.obj.setActive(false);
        continue;
      }
      const damp = Math.exp(-p.drag * dt);
      p.vx *= damp;
      p.vy = p.vy * damp + p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const t = p.age / p.life;
      const size = p.sizeStart + (p.sizeEnd - p.sizeStart) * t;
      p.obj.setPosition(p.x, -p.y);
      p.obj.setScale(size / FX_TEX_SIZE);
      p.obj.setAlpha(p.alphaStart * (1 - t));
      if (p.spin !== 0) {
        p.obj.rotation += p.spin * dt;
      }
    }
  }

  override update(): void {
    if (!this.initialized) return;

    const now = performance.now();
    // Re-check live DOM state defensively even if an event was delayed.
    if (document.hidden || isPortraitViewport() || this.blurred) {
      this.checkPauseState();
      this.lastMs = now;
      this.accumulator = 0;
      return;
    }

    const rawDt = Math.min(Math.max(0, (now - this.lastMs) / 1000), 0.25);
    this.lastMs = now;

    if (!this.sim.player.isShopOpen) {
      this.accumulator += rawDt;
      let steps = 0;
      const input = this.hud.getInput();
      while (this.accumulator >= FIXED_DT && steps < MAX_STEPS_PER_FRAME) {
        const viewBounds = this.getSimViewBounds();
        const events = this.sim.step(input, viewBounds);
        this.accumulator -= FIXED_DT;
        steps += 1;
        this.stepCount += 1;
        this.playerAnimator.onEvents(events, this.sim.player.facingRight);

        for (const ev of events) {
          const fxX = ev.x ?? this.sim.player.x;
          const fxY = ev.y ?? this.sim.player.y;
          if (ev.type === 'jump') {
            postNativeMessage({ type: 'haptic', style: 'light' });
          } else if (ev.type === 'superhop') {
            this.spawnSuperhopBurst(fxX, fxY, ev.intensity ?? 0.7);
          } else if (ev.type === 'land') {
            const k = ev.intensity ?? 0.5;
            this.spawnLandBurst(fxX, fxY, k);
          } else if (ev.type === 'coin') {
            save(safeStorage(), this.sim.shop);
            postNativeMessage({ type: 'save', save: cloneSave(this.sim.shop) });
            postNativeMessage({ type: 'haptic', style: 'light' });
            this.audio.playSfx('coinpickup', 0.55);
            this.spawnCoinBurst(fxX, fxY);
          } else if (ev.type === 'knock') {
            const intensity = ev.intensity ?? 1.0;
            const camX = this.getCurrentCamCenter().x;
            if (Math.abs(fxX - camX) < this.viewWorldW * 0.75) {
              this.spawnKnockBurst(fxX, fxY, intensity);
              if (intensity >= 0.9) {
                postNativeMessage({ type: 'haptic', style: 'light' });
              }
            }
          } else if (ev.type === 'impact') {
            const intensity = ev.intensity ?? 0.5;
            this.spawnImpactBurst(fxX, fxY, intensity);
            const camX = this.getCurrentCamCenter().x;
            const maxDist = this.viewWorldW * 0.75;
            const distX = Math.abs(fxX - camX);
            if (distX < maxDist) {
              const falloff = 1 - distX / maxDist;
              this.triggerShake(SHAKE_MAX_AMP * intensity * falloff);
            }
          } else if (ev.type === 'powerup') {
            postNativeMessage({ type: 'haptic', style: 'success' });
            this.audio.playSfx('Powerup', 0.65);
            this.spawnPowerupBurst(fxX, fxY, ev.kind);
          } else if (ev.type === 'hurt') {
            this.triggerShake(0.10);
            postNativeMessage({ type: 'haptic', style: 'warning' });
            this.audio.playSfx('grunt', 0.72);
          } else if (ev.type === 'shop') {
            postNativeMessage({ type: 'haptic', style: 'heavy' });
            this.openShopNow();
            break;
          }
        }

        if (this.sim.player.isShopOpen) {
          this.accumulator = 0;
          break;
        }
      }
      if (steps >= MAX_STEPS_PER_FRAME && this.accumulator >= FIXED_DT) {
        this.accumulator = 0;
      }

      if (this.shakeTime > 0) {
        this.shakeTime = Math.max(0, this.shakeTime - rawDt);
      }
      this.updateFxPool(rawDt);
    }

    const animDt = this.paused || this.sim.player.isShopOpen ? 0 : rawDt;
    this.syncCameraAndVisuals(true, animDt);
    this.hud.updateHud(this.sim.player, this.computeWaveDistance(), this.audio.isMuted());
  }

  private syncCameraAndVisuals(advanceParallax: boolean, animDt = 0): void {
    const camCenter = this.getCurrentCamCenter();
    let sx = 0;
    let sy = 0;
    if (this.shakeTime > 0 && !this.paused && !this.sim.player.isShopOpen) {
      const frac = this.shakeTime / this.shakeDuration;
      const amp = this.shakeAmp * frac * frac;
      const t = (this.shakeDuration - this.shakeTime) * 58;
      sx = Math.sin(t * 1.7) * amp;
      sy = Math.cos(t * 2.3) * amp * 0.85;
    }
    this.cameras.main.centerOn(camCenter.x + sx, -(camCenter.y + sy));

    if (advanceParallax && this.prevCamX !== null) {
      const prevCam = this.prevCamX;
      for (const [scale, offset] of this.parallaxOffsets.entries()) {
        // Replicates Parallaxing.cs: num = (prevCamX - camX) * (-Z), lerped by smoothing * dt.
        const delta = (prevCam - camCenter.x) * -scale * this.parallaxSmoothing * FIXED_DT;
        const clamped = Math.max(-80, Math.min(380, offset + delta));
        this.parallaxOffsets.set(scale, clamped);
      }
    }
    this.prevCamX = camCenter.x;

    const cullMinX = camCenter.x - this.viewWorldW * 0.5 - CULL_PAD_X;
    const cullMaxX = camCenter.x + this.viewWorldW * 0.5 + CULL_PAD_X;
    const cullMinY = camCenter.y - this.viewWorldH * 0.5 - CULL_PAD_Y;
    const cullMaxY = camCenter.y + this.viewWorldH * 0.5 + CULL_PAD_Y;

    for (const v of this.visuals) {
      const ent = v.entity;
      if (!ent.alive) {
        if (v.obj.visible) v.obj.setVisible(false);
        continue;
      }

      if (v === this.playerVisual) {
        this.syncPlayerVisual(v, animDt);
        continue;
      }

      const pScale = ent.parallaxScale ?? 0;
      const renderX = pScale !== 0 ? ent.x + (this.parallaxOffsets.get(pScale) ?? 0) : ent.x;
      const renderY = ent.y;

      const visible =
        renderX + v.halfW >= cullMinX &&
        renderX - v.halfW <= cullMaxX &&
        renderY + v.halfH >= cullMinY &&
        renderY - v.halfH <= cullMaxY;

      if (!visible) {
        if (v.obj.visible) v.obj.setVisible(false);
        continue;
      }

      if (!v.obj.visible) v.obj.setVisible(true);
      v.obj.setPosition(renderX, -renderY);
      if (ent.rotationDeg !== 0 || v.obj.rotation !== 0) {
        v.obj.setRotation(-ent.rotationDeg * DEG_TO_RAD);
      }

      // Keep animated sprites distortion-free and properly scaled across varying frame sizes.
      if (v.isAnimated && v.obj.texture.key !== v.lastFrameKey) {
        v.lastFrameKey = v.obj.texture.key;
        this.applyWorldDisplaySize(v.obj, v.spriteMeta, ent.kind);
      }
    }
  }

  private syncPlayerVisual(v: EntityVisual, dt: number): void {
    const p = this.sim.player;
    const sprite = v.obj;
    if (!sprite.visible) sprite.setVisible(true);

    const animDt = this.paused || p.isShopOpen ? 0 : dt;
    const out = this.playerAnimator.update(p, animDt);
    this.lastPlayerAnimOut = out;

    const landOffsetY =
      out.state === 'land' && p.grounded && out.scaleY < 1
        ? 0.5 * this.playerBaseH * (1 - out.scaleY)
        : 0;
    sprite.setPosition(p.x, -p.y + landOffsetY);
    sprite.setRotation(-(p.rotationDeg + out.leanDeg) * DEG_TO_RAD);
    sprite.setFlipX(!p.facingRight);
    sprite.setAlpha(out.alpha);
    if (out.tintHex !== null) {
      sprite.setTint(out.tintHex);
    } else {
      sprite.clearTint();
    }

    if (sprite instanceof Phaser.GameObjects.Sprite) {
      const animKey = this.animKey(out.clip);
      if (out.clipChanged || out.restartClip) {
        sprite.setOrigin(0.5, 0.5);
        if (this.anims.exists(animKey)) {
          sprite.anims.play(animKey, false);
          if (out.state === 'run' && out.startProgress > 0) {
            sprite.anims.setProgress(out.startProgress);
          }
        } else {
          const fallbackKey =
            out.state === 'run'
              ? this.playerSprites.run
              : out.state === 'jump_rise' || out.state === 'jump_apex'
                ? this.playerSprites.jump
                : out.state === 'fall'
                  ? this.playerSprites.falling
                  : this.playerSprites.idle;
          sprite.anims.stop();
          if (this.textures.exists(fallbackKey)) {
            sprite.setTexture(fallbackKey);
          }
        }
      }
      sprite.anims.timeScale = animDt === 0 ? 0 : out.timeScale;
    }

    sprite.setDisplaySize(
      this.playerBaseW * out.scaleX,
      this.playerBaseH * out.scaleY,
    );

    for (const aura of this.auras) {
      const active =
        aura.slot === 'shield'
          ? p.shieldActive
          : aura.slot === 'jump'
            ? p.jumpBoostRemaining > 0
            : p.speedBoostRemaining > 0;
      aura.obj.setVisible(active);
      if (active) {
        aura.obj.setPosition(p.x + AURA_OFFSET_X, -(p.y + AURA_OFFSET_Y));
        aura.obj.setRotation(-(p.rotationDeg * DEG_TO_RAD));
      }
    }
  }

  private cleanupListeners(): void {
    this.events.off(Phaser.Scenes.Events.SHUTDOWN, this.cleanupListeners, this);
    this.events.off(Phaser.Scenes.Events.DESTROY, this.cleanupListeners, this);
    this.load.off('progress', this.onLoadProgress);
    this.scale.off('resize', this.handleResize, this);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    window.removeEventListener('blur', this.onWindowBlur);
    window.removeEventListener('pagehide', this.onWindowBlur);
    window.removeEventListener('focus', this.onWindowFocus);
    window.removeEventListener('resize', this.onWindowResize);
    window.removeEventListener('orientationchange', this.onWindowResize);
    window.visualViewport?.removeEventListener('resize', this.onWindowResize);
  }
}
