import './style.css';
import Phaser from 'phaser';
import type { LevelData } from './data/types';
import { registerServiceWorker } from './pwa';
import { save } from './sim';
import { AudioManager } from './view/audio';
import { GameScene } from './view/GameScene';
import {
  Hud,
  LEVELS,
  loadSelectedLevel,
  saveSelectedLevel,
  type LevelId,
} from './view/Hud';

function setLoadingProgress(fraction: number, status: string): void {
  const bar = document.getElementById('loading-bar');
  const label = document.getElementById('loading-status');
  if (bar) {
    bar.style.width = `${Math.max(8, Math.min(100, Math.round(fraction * 100)))}%`;
  }
  if (label) {
    label.textContent = status;
  }
}

function showLoadingScreen(status: string): void {
  setLoadingProgress(0.25, status);
  const screen = document.getElementById('loading-screen');
  if (screen) {
    screen.classList.remove('is-hidden');
  }
}

function hideLoadingScreen(): void {
  const screen = document.getElementById('loading-screen');
  if (screen) {
    screen.classList.add('is-hidden');
  }
}

const getDpr = (): number => Math.min(window.devicePixelRatio || 1, 2);

function getViewportSize(): { cssW: number; cssH: number } {
  const cssW = Math.max(1, window.visualViewport?.width || window.innerWidth || 1);
  const cssH = Math.max(1, window.visualViewport?.height || window.innerHeight || 1);
  return { cssW, cssH };
}

function getBackingBufferSize(): { width: number; height: number } {
  const { cssW, cssH } = getViewportSize();
  const dpr = getDpr();
  return {
    width: Math.max(1, Math.round(cssW * dpr)),
    height: Math.max(1, Math.round(cssH * dpr)),
  };
}

function safeLocalStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

async function fetchLevelData(id: LevelId, cache: Map<LevelId, LevelData>): Promise<LevelData> {
  const cached = cache.get(id);
  if (cached) return cached;
  const meta = LEVELS[id];
  const res = await fetch(meta.url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const data = (await res.json()) as LevelData;
  cache.set(id, data);
  return data;
}

async function boot(): Promise<void> {
  registerServiceWorker();

  const hudRoot = document.getElementById('hud-root');
  if (!hudRoot) {
    throw new Error('Missing #hud-root container');
  }

  const levelCache = new Map<LevelId, LevelData>();
  const initialLevelId = loadSelectedLevel();

  setLoadingProgress(0.1, `Loading ${LEVELS[initialLevelId].title}…`);
  let level: LevelData;
  try {
    level = await fetchLevelData(initialLevelId, levelCache);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Network error';
    setLoadingProgress(1, `Failed to load level (${message}). Refresh to retry.`);
    return;
  }

  setLoadingProgress(0.25, 'Preparing audio & controls…');
  const audio = new AudioManager(level.audioMap);

  let sceneRef: GameScene | null = null;
  let switchInFlight = false;
  let resumeAudioAfterSwitch = false;

  const switchLevel = async (targetId: LevelId): Promise<void> => {
    const normalized: LevelId = targetId === 'level2' ? 'level2' : 'level1';
    if (!sceneRef || switchInFlight) return;
    switchInFlight = true;
    try {
      if (window.__sim?.shop) {
        save(safeLocalStorage(), window.__sim.shop);
      }
      saveSelectedLevel(normalized);
      showLoadingScreen(`Loading ${LEVELS[normalized].title}…`);

      const nextLevel = await fetchLevelData(normalized, levelCache);
      const nextBg = nextLevel.themeBgColor || '#314D79';
      const container = document.getElementById('game-container');
      if (container) {
        container.style.backgroundColor = nextBg;
      }

      resumeAudioAfterSwitch = true;
      sceneRef.scene.restart({ level: nextLevel });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Network error';
      setLoadingProgress(1, `Failed to load ${LEVELS[normalized].title} (${message}).`);
      window.setTimeout(() => {
        hideLoadingScreen();
      }, 1500);
      switchInFlight = false;
    }
  };

  const hud = new Hud(hudRoot, {
    onUnlockAudio: () => audio.unlock(),
    onToggleMute: () => audio.toggleMute(),
    onBuyUpgrade: (item) => (sceneRef ? sceneRef.buyUpgrade(item) : false),
    onExitShop: (selectedLevel) => {
      if (!sceneRef) return;
      const targetId = selectedLevel ?? hud.getSelectedLevel();
      if (targetId !== sceneRef.getLevelId()) {
        void switchLevel(targetId);
      } else {
        sceneRef.restartRun();
      }
    },
    onSwitchLevel: (id) => {
      void switchLevel(id);
    },
    isPaused: () => {
      if (sceneRef) return sceneRef.isPaused();
      const { cssW, cssH } = getViewportSize();
      return cssH > cssW;
    },
    isShopOpen: () => (sceneRef ? sceneRef.isShopOpen() : false),
  });

  const initialVp = getViewportSize();
  hud.setActiveLevel(initialLevelId);
  hud.setPortrait(initialVp.cssH > initialVp.cssW);

  const initialBg = level.themeBgColor || '#314D79';
  const container = document.getElementById('game-container');
  if (container) {
    container.style.backgroundColor = initialBg;
  }

  const scene = new GameScene({
    level,
    audio,
    hud,
    onProgress: setLoadingProgress,
    onSwitchLevel: switchLevel,
    onReady: () => {
      switchInFlight = false;
      if (resumeAudioAfterSwitch) {
        resumeAudioAfterSwitch = false;
        audio.onRunStart();
      }
      hideLoadingScreen();
    },
  });
  sceneRef = scene;

  const initialBuf = getBackingBufferSize();
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: 'game-container',
    backgroundColor: initialBg,
    render: {
      antialias: true,
      roundPixels: false,
    },
    scale: {
      mode: Phaser.Scale.NONE,
      width: initialBuf.width,
      height: initialBuf.height,
      autoCenter: Phaser.Scale.NO_CENTER,
    },
    audio: {
      noAudio: true,
    },
    scene: [scene],
  });

  const syncCanvasResolution = (): void => {
    const { width, height } = getBackingBufferSize();
    if (game.scale.width !== width || game.scale.height !== height) {
      game.scale.resize(width, height);
    }
  };

  window.addEventListener('resize', syncCanvasResolution);
  window.addEventListener('orientationchange', syncCanvasResolution);
  const visualViewport = window.visualViewport;
  visualViewport?.addEventListener('resize', syncCanvasResolution);

  game.events.once(Phaser.Core.Events.DESTROY, () => {
    window.removeEventListener('resize', syncCanvasResolution);
    window.removeEventListener('orientationchange', syncCanvasResolution);
    visualViewport?.removeEventListener('resize', syncCanvasResolution);
  });
}

void boot();
