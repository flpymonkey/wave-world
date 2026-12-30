import './style.css';
import Phaser from 'phaser';
import type { LevelData } from './data/types';
import { registerServiceWorker } from './pwa';
import { AudioManager } from './view/audio';
import { GameScene } from './view/GameScene';
import { Hud } from './view/Hud';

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

async function boot(): Promise<void> {
  registerServiceWorker();

  const hudRoot = document.getElementById('hud-root');
  if (!hudRoot) {
    throw new Error('Missing #hud-root container');
  }

  setLoadingProgress(0.1, 'Loading level data…');
  let level: LevelData;
  try {
    const res = await fetch('./data/level.json');
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    level = (await res.json()) as LevelData;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Network error';
    setLoadingProgress(1, `Failed to load level (${message}). Refresh to retry.`);
    return;
  }

  setLoadingProgress(0.25, 'Preparing audio & controls…');
  const audio = new AudioManager(level.audioMap);

  let sceneRef: GameScene | null = null;
  const hud = new Hud(hudRoot, {
    onUnlockAudio: () => audio.unlock(),
    onToggleMute: () => audio.toggleMute(),
    onBuyUpgrade: (item) => (sceneRef ? sceneRef.buyUpgrade(item) : false),
    onExitShop: () => sceneRef?.restartRun(),
    isPaused: () => {
      if (sceneRef) return sceneRef.isPaused();
      const { cssW, cssH } = getViewportSize();
      return cssH > cssW;
    },
    isShopOpen: () => (sceneRef ? sceneRef.isShopOpen() : false),
  });

  const initialVp = getViewportSize();
  hud.setPortrait(initialVp.cssH > initialVp.cssW);

  const scene = new GameScene({
    level,
    audio,
    hud,
    onProgress: setLoadingProgress,
    onReady: () => {
      hideLoadingScreen();
    },
  });
  sceneRef = scene;

  const initialBuf = getBackingBufferSize();
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: 'game-container',
    backgroundColor: '#314D79',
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
