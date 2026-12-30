import { MAX_PURCHASES, price, type Input, type PlayerState, type Save, type ShopItem } from '../sim';

type TouchAction = 'left' | 'right' | 'jump';
type ShopSelection = ShopItem | 'exit';

const SHOP_ITEMS: readonly ShopItem[] = ['jump', 'health', 'speed'];

const SHOP_META: Record<
  ShopItem,
  { label: string; imgPrefix: string; alt: string; boostText: string }
> = {
  jump: {
    label: 'Jump',
    imgPrefix: './art/shop_jump_level_',
    alt: 'Jump upgrade card',
    boostText: '+25% Leap',
  },
  health: {
    label: 'Max Health',
    imgPrefix: './art/shop_health_lvl_',
    alt: 'Max Health upgrade card',
    boostText: '+25% HP',
  },
  speed: {
    label: 'Speed',
    imgPrefix: './art/shop_speed_lvl_',
    alt: 'Speed upgrade card',
    boostText: '+25% Run',
  },
};

export type LevelId = 'level1' | 'level2';

export const LEVEL_STORAGE_KEY = 'waveworld_level_v1';

export const LEVELS: Record<
  LevelId,
  { id: LevelId; label: string; title: string; url: string }
> = {
  level1: {
    id: 'level1',
    label: 'L1 · Coastal',
    title: 'Coastal Escape',
    url: './data/level.json',
  },
  level2: {
    id: 'level2',
    label: 'L2 · Volcanic',
    title: 'Volcanic Lagoon',
    url: './data/level2.json',
  },
};

export function loadSelectedLevel(): LevelId {
  try {
    const raw = window.localStorage.getItem(LEVEL_STORAGE_KEY);
    return raw === 'level2' ? 'level2' : 'level1';
  } catch {
    return 'level1';
  }
}

export function saveSelectedLevel(id: LevelId): void {
  try {
    window.localStorage.setItem(LEVEL_STORAGE_KEY, id === 'level2' ? 'level2' : 'level1');
  } catch {
    // Ignore storage failures in private browsing modes.
  }
}

export type HudCallbacks = {
  onUnlockAudio: () => void;
  onToggleMute: () => boolean;
  onBuyUpgrade: (item: ShopItem) => boolean;
  onExitShop: (selectedLevel?: LevelId) => void;
  onSwitchLevel?: (id: LevelId) => void;
  isPaused: () => boolean;
  isShopOpen: () => boolean;
};

const ICON_SOUND_ON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
const ICON_SOUND_OFF = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5L6 9H2v6h4l5 4V5z"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`;

export class Hud {
  private readonly root: HTMLElement;
  private readonly cb: HudCallbacks;

  private readonly controlsLayer: HTMLElement;
  private readonly dpadCluster: HTMLElement;
  private readonly btnLeft: HTMLButtonElement;
  private readonly btnRight: HTMLButtonElement;
  private readonly btnJump: HTMLButtonElement;
  private readonly btnMute: HTMLButtonElement;
  private readonly btnLevelToggle: HTMLButtonElement;
  private readonly levelToggleText: HTMLElement;

  private readonly healthFill: HTMLElement;
  private readonly healthText: HTMLElement;
  private readonly waveDistEl: HTMLElement;
  private readonly waveDistText: HTMLElement;
  private readonly coinsText: HTMLElement;

  private readonly buffShield: HTMLElement;
  private readonly buffShieldText: HTMLElement;
  private readonly buffJump: HTMLElement;
  private readonly buffJumpText: HTMLElement;
  private readonly buffSpeed: HTMLElement;
  private readonly buffSpeedText: HTMLElement;

  private readonly rotateOverlay: HTMLElement;

  private readonly shopOverlay: HTMLElement;
  private readonly shopCoinsText: HTMLElement;
  private readonly shopStatusText: HTMLElement;
  private readonly shopExitBtn: HTMLButtonElement;
  private readonly shopLevelButtons: Record<LevelId, HTMLButtonElement>;
  private readonly shopCards: Record<
    ShopItem,
    {
      btn: HTMLButtonElement;
      img: HTMLImageElement;
      pips: HTMLElement[];
      priceEl: HTMLElement;
    }
  >;

  // Dual-namespace input tracking prevents stuck keys across TouchEvents and PointerEvents.
  private readonly touchActions = new Map<number, TouchAction>();
  private readonly pointerActions = new Map<number, { action: TouchAction; type: string }>();
  private kbLeft = false;
  private kbRight = false;
  private kbJump = false;
  private kbDown = false;

  private activeLevelId: LevelId = loadSelectedLevel();
  private pendingLevelId: LevelId = this.activeLevelId;
  private shopSelection: ShopSelection = 'jump';
  private shopOpenedAt = 0;
  private lastShopState: Save = { coins: 0, bought: { jump: 0, health: 0, speed: 0 } };
  private statusTimer: number | null = null;
  private disposed = false;

  // Cached rendered values to avoid redundant DOM writes at 60 FPS.
  private lastHpPct = -1;
  private lastHpStr = '';
  private lastHpClass = '';
  private lastCoinsStr = '';
  private lastWaveDistStr = '';
  private lastWaveClose = false;
  private lastMuted: boolean | null = null;
  private lastShieldStr = '';
  private lastJumpStr = '';
  private lastSpeedStr = '';

  constructor(root: HTMLElement, callbacks: HudCallbacks) {
    this.root = root;
    this.cb = callbacks;

    const initialMeta = LEVELS[this.activeLevelId];

    this.root.innerHTML = `
      <div class="hud-top">
        <div class="hud-group">
          <div class="hud-pill hud-health" data-testid="hud-health" aria-label="Health">
            <svg class="hud-health-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/>
            </svg>
            <div class="hud-health-track">
              <div class="hud-health-fill" id="hud-health-fill"></div>
            </div>
            <span class="hud-health-text" id="hud-health-text">100/100</span>
          </div>
          <div class="hud-pill hud-wave-dist" data-testid="hud-wave-dist" aria-label="Wave distance">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
              <path d="M2 15c2-3 4-3 6 0s4 3 6 0 4-3 6 0"/>
              <path d="M2 19c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/>
              <path d="M5 11C7 6 11 4 14 6c2 1 2 4 0 5"/>
            </svg>
            <span id="hud-wave-dist-text">15m</span>
          </div>
        </div>

        <div class="hud-buffs" aria-live="off">
          <div class="buff-chip buff-shield is-hidden" id="buff-shield">
            <span class="buff-chip-dot"></span>
            <span>SHIELD</span>
            <span id="buff-shield-text">5.0s</span>
          </div>
          <div class="buff-chip buff-jump is-hidden" id="buff-jump">
            <span class="buff-chip-dot"></span>
            <span>JUMP</span>
            <span id="buff-jump-text">5.0s</span>
          </div>
          <div class="buff-chip buff-speed is-hidden" id="buff-speed">
            <span class="buff-chip-dot"></span>
            <span>SPEED</span>
            <span id="buff-speed-text">5.0s</span>
          </div>
        </div>

        <div class="hud-group hud-group-right">
          <button
            type="button"
            class="hud-pill hud-level-btn${this.activeLevelId === 'level2' ? ' is-volcanic' : ''}"
            data-testid="level-toggle"
            aria-label="Switch level"
          >
            <span class="hud-level-dot" aria-hidden="true"></span>
            <span id="hud-level-text">${initialMeta.label}</span>
          </button>
          <div class="hud-pill hud-coins" data-testid="hud-coins" aria-label="Coins">
            <span class="hud-coin-icon" aria-hidden="true"></span>
            <span id="hud-coins-text">0</span>
          </div>
          <button
            type="button"
            class="hud-mute-btn"
            data-testid="btn-mute"
            aria-label="Toggle mute"
            aria-pressed="false"
          >${ICON_SOUND_ON}</button>
        </div>
      </div>

      <div class="controls-layer" id="controls-layer">
        <div class="dpad-cluster" id="dpad-cluster">
          <button
            type="button"
            class="touch-btn"
            data-testid="btn-left"
            aria-label="Move left"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polyline points="15 18 9 12 15 6"></polyline>
            </svg>
          </button>
          <button
            type="button"
            class="touch-btn"
            data-testid="btn-right"
            aria-label="Move right"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polyline points="9 18 15 12 9 6"></polyline>
            </svg>
          </button>
        </div>

        <div class="jump-cluster">
          <button
            type="button"
            class="touch-btn touch-btn-jump"
            data-testid="btn-jump"
            aria-label="Jump"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polyline points="18 15 12 9 6 15"></polyline>
            </svg>
            <span class="touch-btn-label">JUMP</span>
          </button>
        </div>
      </div>

      <div class="rotate-overlay is-hidden" data-testid="rotate-overlay" role="dialog" aria-live="polite">
        <div class="rotate-card">
          <svg class="rotate-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="6" y="2" width="12" height="20" rx="2.5"></rect>
            <line x1="12" y1="18" x2="12.01" y2="18"></line>
          </svg>
          <h2 class="rotate-title">Rotate your phone</h2>
          <p class="rotate-subtitle">Turn your device sideways to play WaveWorld in landscape. Your run is paused.</p>
        </div>
      </div>

      <div class="shop-overlay is-hidden" data-testid="shop-overlay" role="dialog" aria-modal="true" aria-label="Wave Shop">
        <div class="shop-panel">
          <div class="shop-header">
            <div class="shop-title-wrap">
              <h2 class="shop-title">WAVE SHOP</h2>
              <span class="shop-subtitle">Spend coins on permanent upgrades &middot; A/D + Enter on keyboard</span>
            </div>
            <div class="shop-coins-pill">
              <span class="hud-coin-icon" aria-hidden="true"></span>
              <span id="shop-coins-text">0</span>
            </div>
          </div>

          <div class="shop-level-bar" role="group" aria-label="Select level">
            <button
              type="button"
              class="shop-level-btn${this.pendingLevelId === 'level1' ? ' is-active' : ''}"
              data-testid="select-level-level1"
              aria-pressed="${this.pendingLevelId === 'level1' ? 'true' : 'false'}"
            >
              <span class="hud-level-dot" aria-hidden="true"></span>
              <span>L1 &middot; Coastal Escape</span>
            </button>
            <button
              type="button"
              class="shop-level-btn is-volcanic${this.pendingLevelId === 'level2' ? ' is-active' : ''}"
              data-testid="select-level-level2"
              aria-pressed="${this.pendingLevelId === 'level2' ? 'true' : 'false'}"
            >
              <span class="hud-level-dot" aria-hidden="true"></span>
              <span>L2 &middot; Volcanic Lagoon</span>
            </button>
          </div>

          <div class="shop-grid">
            ${SHOP_ITEMS.map((item) => {
              const meta = SHOP_META[item];
              return `
                <button type="button" class="shop-card" data-testid="shop-buy-${item}" data-item="${item}">
                  <img class="shop-card-art" id="shop-art-${item}" src="${meta.imgPrefix}1.png" alt="${meta.alt}" />
                  <span class="shop-card-title">${meta.label}</span>
                  <div class="shop-pips" id="shop-pips-${item}" aria-label="${meta.label} level">
                    ${Array.from({ length: MAX_PURCHASES }, () => '<span class="shop-pip"></span>').join('')}
                  </div>
                  <span class="shop-price" id="shop-price-${item}">10</span>
                </button>
              `;
            }).join('')}
          </div>

          <div class="shop-footer">
            <span class="shop-status" id="shop-status-text">The wave got you! Upgrade and run again.</span>
            <button type="button" class="shop-exit-btn" data-testid="shop-exit">
              <img class="shop-exit-icon" src="./art/shop_exit.png" alt="" aria-hidden="true" />
              <span>RUN AGAIN</span>
            </button>
          </div>
        </div>
      </div>
    `;

    this.controlsLayer = this.must('#controls-layer');
    this.dpadCluster = this.must('#dpad-cluster');
    this.btnLeft = this.must('[data-testid="btn-left"]');
    this.btnRight = this.must('[data-testid="btn-right"]');
    this.btnJump = this.must('[data-testid="btn-jump"]');
    this.btnMute = this.must('[data-testid="btn-mute"]');
    this.btnLevelToggle = this.must('[data-testid="level-toggle"]');
    this.levelToggleText = this.must('#hud-level-text');

    this.healthFill = this.must('#hud-health-fill');
    this.healthText = this.must('#hud-health-text');
    this.waveDistEl = this.must('[data-testid="hud-wave-dist"]');
    this.waveDistText = this.must('#hud-wave-dist-text');
    this.coinsText = this.must('#hud-coins-text');

    this.buffShield = this.must('#buff-shield');
    this.buffShieldText = this.must('#buff-shield-text');
    this.buffJump = this.must('#buff-jump');
    this.buffJumpText = this.must('#buff-jump-text');
    this.buffSpeed = this.must('#buff-speed');
    this.buffSpeedText = this.must('#buff-speed-text');

    this.rotateOverlay = this.must('[data-testid="rotate-overlay"]');
    this.shopOverlay = this.must('[data-testid="shop-overlay"]');
    this.shopCoinsText = this.must('#shop-coins-text');
    this.shopStatusText = this.must('#shop-status-text');
    this.shopExitBtn = this.must('[data-testid="shop-exit"]');
    this.shopLevelButtons = {
      level1: this.must('[data-testid="select-level-level1"]'),
      level2: this.must('[data-testid="select-level-level2"]'),
    };

    this.shopCards = {
      jump: this.bindShopCard('jump'),
      health: this.bindShopCard('health'),
      speed: this.bindShopCard('speed'),
    };

    this.bindEvents();
  }

  private must<T extends Element>(selector: string): T {
    const el = this.root.querySelector<T>(selector);
    if (!el) {
      throw new Error(`Hud element not found: ${selector}`);
    }
    return el;
  }

  private bindShopCard(item: ShopItem) {
    const btn = this.must<HTMLButtonElement>(`[data-testid="shop-buy-${item}"]`);
    const img = this.must<HTMLImageElement>(`#shop-art-${item}`);
    const pipsWrap = this.must<HTMLElement>(`#shop-pips-${item}`);
    const pips = Array.from(pipsWrap.querySelectorAll<HTMLElement>('.shop-pip'));
    const priceEl = this.must<HTMLElement>(`#shop-price-${item}`);

    btn.addEventListener('click', () => {
      if (this.shopOpenedAt > 0 && performance.now() - this.shopOpenedAt < 250) return;
      this.cb.onUnlockAudio();
      this.shopSelection = item;
      this.attemptBuy(item);
    });

    return { btn, img, pips, priceEl };
  }

  private readonly onLevelToggleClick = (): void => {
    this.cb.onUnlockAudio();
    const nextId: LevelId = this.activeLevelId === 'level1' ? 'level2' : 'level1';
    this.cb.onSwitchLevel?.(nextId);
  };

  private readonly onSelectLevel1Click = (): void => {
    if (this.shopOpenedAt > 0 && performance.now() - this.shopOpenedAt < 250) return;
    this.cb.onUnlockAudio();
    this.selectShopLevel('level1');
  };

  private readonly onSelectLevel2Click = (): void => {
    if (this.shopOpenedAt > 0 && performance.now() - this.shopOpenedAt < 250) return;
    this.cb.onUnlockAudio();
    this.selectShopLevel('level2');
  };

  private selectShopLevel(id: LevelId): void {
    this.pendingLevelId = id;
    saveSelectedLevel(id);
    this.syncLevelButtons();
    this.showShopStatus(
      id === this.activeLevelId
        ? `Staying on ${LEVELS[id].title}.`
        : `${LEVELS[id].title} ready — tap RUN AGAIN!`,
    );
  }

  private syncLevelButtons(): void {
    const meta = LEVELS[this.activeLevelId];
    this.levelToggleText.textContent = meta.label;
    this.btnLevelToggle.classList.toggle('is-volcanic', this.activeLevelId === 'level2');
    const nextTitle = LEVELS[this.activeLevelId === 'level1' ? 'level2' : 'level1'].title;
    this.btnLevelToggle.setAttribute('aria-label', `Current level ${meta.title}. Switch to ${nextTitle}`);

    (['level1', 'level2'] as const).forEach((id) => {
      const btn = this.shopLevelButtons[id];
      const active = this.pendingLevelId === id;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  setActiveLevel(id: LevelId): void {
    const normalized: LevelId = id === 'level2' ? 'level2' : 'level1';
    this.activeLevelId = normalized;
    this.pendingLevelId = normalized;
    this.syncLevelButtons();
  }

  getSelectedLevel(): LevelId {
    return this.pendingLevelId;
  }

  private bindEvents(): void {
    // Mute button (do not preventDefault on touchstart so iOS click fires immediately).
    this.btnMute.addEventListener('click', () => {
      this.cb.onUnlockAudio();
      const muted = this.cb.onToggleMute();
      this.applyMuteIcon(muted);
    });

    this.btnLevelToggle.addEventListener('click', this.onLevelToggleClick);
    this.shopLevelButtons.level1.addEventListener('click', this.onSelectLevel1Click);
    this.shopLevelButtons.level2.addEventListener('click', this.onSelectLevel2Click);

    this.shopExitBtn.addEventListener('click', () => {
      if (this.shopOpenedAt > 0 && performance.now() - this.shopOpenedAt < 250) return;
      this.cb.onUnlockAudio();
      this.cb.onExitShop(this.pendingLevelId);
    });

    // Touch controls: passive: false prevents iOS Safari zoom/scroll/callout.
    this.dpadCluster.addEventListener('touchstart', this.onDpadTouchStartOrMove, { passive: false });
    this.dpadCluster.addEventListener('touchmove', this.onDpadTouchStartOrMove, { passive: false });
    this.dpadCluster.addEventListener('touchend', this.onTouchEnd, { passive: false });
    this.dpadCluster.addEventListener('touchcancel', this.onTouchEnd, { passive: false });

    this.btnJump.addEventListener('touchstart', this.onJumpTouchStartOrMove, { passive: false });
    this.btnJump.addEventListener('touchmove', this.onJumpTouchStartOrMove, { passive: false });
    this.btnJump.addEventListener('touchend', this.onTouchEnd, { passive: false });
    this.btnJump.addEventListener('touchcancel', this.onTouchEnd, { passive: false });

    // Pointer events cover desktop clicks, stylus, and synthetic Playwright pointer inputs.
    this.dpadCluster.addEventListener('pointerdown', this.onDpadPointerDown);
    this.btnJump.addEventListener('pointerdown', this.onJumpPointerDown);

    window.addEventListener('pointermove', this.onWindowPointerMove);
    window.addEventListener('pointerup', this.onWindowPointerUp);
    window.addEventListener('pointercancel', this.onWindowPointerUp);

    // Keyboard & audio unlock hooks.
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('pointerdown', this.onAnyGesture, { passive: true });
    window.addEventListener('touchend', this.onAnyGesture, { passive: true });
  }

  private readonly onAnyGesture = (): void => {
    this.cb.onUnlockAudio();
  };

  private hitTestDpad(clientX: number, clientY: number): TouchAction | null {
    const leftRect = this.btnLeft.getBoundingClientRect();
    const rightRect = this.btnRight.getBoundingClientRect();
    const pad = 10;

    // Slight vertical/horizontal forgiveness for smooth thumb sliding across the gap.
    const inVert =
      clientY >= Math.min(leftRect.top, rightRect.top) - pad * 2 &&
      clientY <= Math.max(leftRect.bottom, rightRect.bottom) + pad * 2;
    if (!inVert) return null;

    if (clientX >= leftRect.left - pad * 2 && clientX <= leftRect.right + 7) {
      return 'left';
    }
    if (clientX >= rightRect.left - 7 && clientX <= rightRect.right + pad * 2) {
      return 'right';
    }
    return null;
  }

  private hitTestJump(clientX: number, clientY: number): boolean {
    const r = this.btnJump.getBoundingClientRect();
    const pad = 16;
    return (
      clientX >= r.left - pad &&
      clientX <= r.right + pad &&
      clientY >= r.top - pad &&
      clientY <= r.bottom + pad
    );
  }

  private readonly onDpadTouchStartOrMove = (e: TouchEvent): void => {
    e.preventDefault();
    this.cb.onUnlockAudio();
    for (let i = 0; i < e.changedTouches.length; i += 1) {
      const t = e.changedTouches[i];
      const action = this.hitTestDpad(t.clientX, t.clientY);
      if (action) {
        this.touchActions.set(t.identifier, action);
      } else {
        this.touchActions.delete(t.identifier);
      }
    }
    this.syncButtonActiveClasses();
  };

  private readonly onJumpTouchStartOrMove = (e: TouchEvent): void => {
    e.preventDefault();
    this.cb.onUnlockAudio();
    for (let i = 0; i < e.changedTouches.length; i += 1) {
      const t = e.changedTouches[i];
      if (this.hitTestJump(t.clientX, t.clientY)) {
        this.touchActions.set(t.identifier, 'jump');
      } else {
        this.touchActions.delete(t.identifier);
      }
    }
    this.syncButtonActiveClasses();
  };

  private readonly onTouchEnd = (e: TouchEvent): void => {
    e.preventDefault();
    this.cb.onUnlockAudio();
    for (let i = 0; i < e.changedTouches.length; i += 1) {
      this.touchActions.delete(e.changedTouches[i].identifier);
    }
    if (e.type === 'touchcancel') {
      for (const [id, entry] of this.pointerActions.entries()) {
        if (entry.type === 'touch') {
          this.pointerActions.delete(id);
        }
      }
    }
    this.syncButtonActiveClasses();
  };

  private readonly onDpadPointerDown = (e: PointerEvent): void => {
    e.preventDefault();
    this.cb.onUnlockAudio();
    const action = this.hitTestDpad(e.clientX, e.clientY);
    if (action) {
      this.pointerActions.set(e.pointerId, { action, type: e.pointerType || 'mouse' });
      this.syncButtonActiveClasses();
    }
  };

  private readonly onJumpPointerDown = (e: PointerEvent): void => {
    e.preventDefault();
    this.cb.onUnlockAudio();
    this.pointerActions.set(e.pointerId, { action: 'jump', type: e.pointerType || 'mouse' });
    this.syncButtonActiveClasses();
  };

  private readonly onWindowPointerMove = (e: PointerEvent): void => {
    const prev = this.pointerActions.get(e.pointerId);
    if (!prev) return;
    const type = e.pointerType || prev.type;
    if (prev.action === 'left' || prev.action === 'right') {
      const next = this.hitTestDpad(e.clientX, e.clientY);
      if (next) {
        this.pointerActions.set(e.pointerId, { action: next, type });
      } else {
        this.pointerActions.delete(e.pointerId);
      }
    } else if (prev.action === 'jump' && !this.hitTestJump(e.clientX, e.clientY)) {
      this.pointerActions.delete(e.pointerId);
    }
    this.syncButtonActiveClasses();
  };

  private readonly onWindowPointerUp = (e: PointerEvent): void => {
    if (this.pointerActions.delete(e.pointerId)) {
      this.syncButtonActiveClasses();
    }
  };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    this.cb.onUnlockAudio();
    const key = e.key;
    const isGameKey =
      key === 'ArrowLeft' ||
      key === 'ArrowRight' ||
      key === 'ArrowUp' ||
      key === 'ArrowDown' ||
      key === ' ';
    if (isGameKey) {
      e.preventDefault();
    }

    if (this.cb.isShopOpen()) {
      if (e.repeat) return;
      if (key === 'a' || key === 'A' || key === 'ArrowLeft') {
        this.cycleShopSelection(-1);
      } else if (key === 'd' || key === 'D' || key === 'ArrowRight') {
        this.cycleShopSelection(1);
      } else if (key === 's' || key === 'S' || key === 'ArrowDown') {
        this.shopSelection = 'exit';
        this.syncShopSelection();
      } else if (key === 'w' || key === 'W' || key === 'ArrowUp' || key === 'Enter' || key === ' ') {
        if (this.shopSelection === 'exit') {
          this.cb.onExitShop(this.pendingLevelId);
        } else {
          this.attemptBuy(this.shopSelection);
        }
      }
      return;
    }

    if ((key === 'm' || key === 'M') && !e.repeat) {
      this.applyMuteIcon(this.cb.onToggleMute());
      return;
    }

    if (key === 'ArrowLeft' || key === 'a' || key === 'A') this.kbLeft = true;
    if (key === 'ArrowRight' || key === 'd' || key === 'D') this.kbRight = true;
    if (key === 'ArrowUp' || key === 'w' || key === 'W' || key === ' ') this.kbJump = true;
    if (key === 'ArrowDown' || key === 's' || key === 'S') this.kbDown = true;
    this.syncButtonActiveClasses();
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    const key = e.key;
    if (key === 'ArrowLeft' || key === 'a' || key === 'A') this.kbLeft = false;
    if (key === 'ArrowRight' || key === 'd' || key === 'D') this.kbRight = false;
    if (key === 'ArrowUp' || key === 'w' || key === 'W' || key === ' ') this.kbJump = false;
    if (key === 'ArrowDown' || key === 's' || key === 'S') this.kbDown = false;
    this.syncButtonActiveClasses();
  };

  private cycleShopSelection(dir: -1 | 1): void {
    if (this.shopSelection === 'exit') {
      this.shopSelection = dir > 0 ? 'jump' : 'speed';
    } else {
      const idx = SHOP_ITEMS.indexOf(this.shopSelection);
      const nextIdx = (idx + dir + SHOP_ITEMS.length) % SHOP_ITEMS.length;
      this.shopSelection = SHOP_ITEMS[nextIdx];
    }
    this.syncShopSelection();
  }

  private attemptBuy(item: ShopItem): void {
    const ok = this.cb.onBuyUpgrade(item);
    if (ok) {
      this.showShopStatus(`Upgraded ${SHOP_META[item].label}! (${SHOP_META[item].boostText})`);
    } else {
      const card = this.shopCards[item].btn;
      card.classList.remove('is-shake');
      // Force reflow so rapid taps replay shake cleanly.
      void card.offsetWidth;
      card.classList.add('is-shake');
      const bought = this.lastShopState.bought[item];
      this.showShopStatus(
        bought >= MAX_PURCHASES ? `${SHOP_META[item].label} is already maxed!` : 'Not enough coins!',
      );
    }
    this.syncShopSelection();
  }

  private showShopStatus(msg: string): void {
    this.shopStatusText.textContent = msg;
    if (this.statusTimer !== null) {
      window.clearTimeout(this.statusTimer);
    }
    this.statusTimer = window.setTimeout(() => {
      if (!this.disposed) {
        this.shopStatusText.textContent = 'Upgrade your runner and dive back in!';
      }
    }, 1800);
  }

  private syncButtonActiveClasses(): void {
    const inp = this.computeRawInput();
    this.btnLeft.classList.toggle('is-active', inp.left);
    this.btnRight.classList.toggle('is-active', inp.right);
    this.btnJump.classList.toggle('is-active', inp.jump);
  }

  private computeRawInput(): Input {
    let left = this.kbLeft;
    let right = this.kbRight;
    let jump = this.kbJump;
    const down = this.kbDown;

    for (const action of this.touchActions.values()) {
      if (action === 'left') left = true;
      else if (action === 'right') right = true;
      else if (action === 'jump') jump = true;
    }
    for (const entry of this.pointerActions.values()) {
      if (entry.action === 'left') left = true;
      else if (entry.action === 'right') right = true;
      else if (entry.action === 'jump') jump = true;
    }

    return { left, right, jump, down };
  }

  getInput(): Input {
    if (this.cb.isPaused() || this.cb.isShopOpen()) {
      return { left: false, right: false, jump: false, down: false };
    }
    return this.computeRawInput();
  }

  clearInputs(): void {
    this.touchActions.clear();
    this.pointerActions.clear();
    this.kbLeft = false;
    this.kbRight = false;
    this.kbJump = false;
    this.kbDown = false;
    this.syncButtonActiveClasses();
  }

  setPortrait(portrait: boolean): void {
    this.rotateOverlay.classList.toggle('is-hidden', !portrait);
    if (portrait) {
      this.clearInputs();
    }
  }

  setShopOpen(open: boolean, shop?: Save): void {
    if (open) {
      const hadActiveTouch =
        this.touchActions.size > 0 ||
        Array.from(this.pointerActions.values()).some((entry) => entry.type === 'touch');
      this.shopOpenedAt = hadActiveTouch ? performance.now() : 0;
    } else {
      this.shopOpenedAt = 0;
    }
    this.shopOverlay.classList.toggle('is-hidden', !open);
    this.controlsLayer.classList.toggle('is-hidden', open);
    if (open) {
      this.clearInputs();
      this.pendingLevelId = this.activeLevelId;
      this.syncLevelButtons();
      this.shopSelection = 'jump';
      this.shopStatusText.textContent = 'The wave got you! Upgrade and run again.';
      if (shop) {
        this.updateShop(shop);
      } else {
        this.syncShopSelection();
      }
    }
  }

  updateShop(shop: Save): void {
    this.lastShopState = {
      coins: shop.coins,
      bought: { ...shop.bought },
    };
    this.shopCoinsText.textContent = `${shop.coins}`;

    for (const item of SHOP_ITEMS) {
      const card = this.shopCards[item];
      const meta = SHOP_META[item];
      const bought = Math.max(0, Math.min(MAX_PURCHASES, shop.bought[item]));
      const artLv = Math.max(1, Math.min(MAX_PURCHASES, bought === 0 ? 1 : bought));
      const nextSrc = `${meta.imgPrefix}${artLv}.png`;
      if (card.img.getAttribute('src') !== nextSrc) {
        card.img.setAttribute('src', nextSrc);
      }

      card.pips.forEach((pip, i) => {
        pip.classList.toggle('is-filled', i < bought);
      });

      const maxed = bought >= MAX_PURCHASES;
      const cost = maxed ? 0 : price(bought);
      const affordable = !maxed && shop.coins >= cost;

      card.priceEl.textContent = maxed ? 'MAX' : `${cost} coins`;
      card.btn.classList.toggle('is-maxed', maxed);
      card.btn.classList.toggle('is-affordable', affordable);
      card.btn.classList.toggle('is-dimmed', !maxed && !affordable);
      card.btn.setAttribute(
        'aria-label',
        maxed
          ? `${meta.label}, maxed out`
          : `${meta.label}, level ${bought} of ${MAX_PURCHASES}, cost ${cost} coins`,
      );
    }

    this.syncShopSelection();
  }

  private syncShopSelection(): void {
    for (const item of SHOP_ITEMS) {
      this.shopCards[item].btn.classList.toggle('is-selected', this.shopSelection === item);
    }
    this.shopExitBtn.classList.toggle('is-selected', this.shopSelection === 'exit');
  }

  private applyMuteIcon(muted: boolean): void {
    if (this.lastMuted === muted) return;
    this.lastMuted = muted;
    this.btnMute.innerHTML = muted ? ICON_SOUND_OFF : ICON_SOUND_ON;
    this.btnMute.setAttribute('aria-pressed', muted ? 'true' : 'false');
    this.btnMute.setAttribute('aria-label', muted ? 'Unmute audio' : 'Mute audio');
  }

  updateHud(player: PlayerState, waveDist: number, muted: boolean): void {
    const pct = Math.max(0, Math.min(100, Math.round((player.health / Math.max(1, player.maxHealth)) * 100)));
    if (pct !== this.lastHpPct) {
      this.lastHpPct = pct;
      this.healthFill.style.width = `${pct}%`;
      const cls = pct <= 30 ? 'is-danger' : pct <= 60 ? 'is-warn' : '';
      if (cls !== this.lastHpClass) {
        this.lastHpClass = cls;
        this.healthFill.classList.toggle('is-warn', cls === 'is-warn');
        this.healthFill.classList.toggle('is-danger', cls === 'is-danger');
      }
    }

    const hpStr = `${Math.ceil(player.health)}/${Math.round(player.maxHealth)}`;
    if (hpStr !== this.lastHpStr) {
      this.lastHpStr = hpStr;
      this.healthText.textContent = hpStr;
    }

    const coinsStr = `${player.coins}`;
    if (coinsStr !== this.lastCoinsStr) {
      this.lastCoinsStr = coinsStr;
      this.coinsText.textContent = coinsStr;
    }

    const distRounded = Math.max(0, Math.round(waveDist));
    const distStr = `${distRounded}m`;
    if (distStr !== this.lastWaveDistStr) {
      this.lastWaveDistStr = distStr;
      this.waveDistText.textContent = distStr;
    }
    const isClose = distRounded <= 12;
    if (isClose !== this.lastWaveClose) {
      this.lastWaveClose = isClose;
      this.waveDistEl.classList.toggle('is-close', isClose);
    }

    this.applyMuteIcon(muted);

    const shieldStr = player.shieldRemaining > 0 ? `${player.shieldRemaining.toFixed(1)}s` : '';
    if (shieldStr !== this.lastShieldStr) {
      this.lastShieldStr = shieldStr;
      this.buffShield.classList.toggle('is-hidden', shieldStr === '');
      if (shieldStr) this.buffShieldText.textContent = shieldStr;
    }

    const jumpStr = player.jumpBoostRemaining > 0 ? `${player.jumpBoostRemaining.toFixed(1)}s` : '';
    if (jumpStr !== this.lastJumpStr) {
      this.lastJumpStr = jumpStr;
      this.buffJump.classList.toggle('is-hidden', jumpStr === '');
      if (jumpStr) this.buffJumpText.textContent = jumpStr;
    }

    const speedStr = player.speedBoostRemaining > 0 ? `${player.speedBoostRemaining.toFixed(1)}s` : '';
    if (speedStr !== this.lastSpeedStr) {
      this.lastSpeedStr = speedStr;
      this.buffSpeed.classList.toggle('is-hidden', speedStr === '');
      if (speedStr) this.buffSpeedText.textContent = speedStr;
    }
  }

  destroy(): void {
    this.disposed = true;
    if (this.statusTimer !== null) {
      window.clearTimeout(this.statusTimer);
      this.statusTimer = null;
    }
    this.btnLevelToggle.removeEventListener('click', this.onLevelToggleClick);
    this.shopLevelButtons.level1.removeEventListener('click', this.onSelectLevel1Click);
    this.shopLevelButtons.level2.removeEventListener('click', this.onSelectLevel2Click);
    this.dpadCluster.removeEventListener('touchstart', this.onDpadTouchStartOrMove);
    this.dpadCluster.removeEventListener('touchmove', this.onDpadTouchStartOrMove);
    this.dpadCluster.removeEventListener('touchend', this.onTouchEnd);
    this.dpadCluster.removeEventListener('touchcancel', this.onTouchEnd);
    this.btnJump.removeEventListener('touchstart', this.onJumpTouchStartOrMove);
    this.btnJump.removeEventListener('touchmove', this.onJumpTouchStartOrMove);
    this.btnJump.removeEventListener('touchend', this.onTouchEnd);
    this.btnJump.removeEventListener('touchcancel', this.onTouchEnd);
    this.dpadCluster.removeEventListener('pointerdown', this.onDpadPointerDown);
    this.btnJump.removeEventListener('pointerdown', this.onJumpPointerDown);
    window.removeEventListener('pointermove', this.onWindowPointerMove);
    window.removeEventListener('pointerup', this.onWindowPointerUp);
    window.removeEventListener('pointercancel', this.onWindowPointerUp);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('pointerdown', this.onAnyGesture);
    window.removeEventListener('touchend', this.onAnyGesture);
  }
}
