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
    isPaused: () => (sceneRef ? sceneRef.isPaused() : window.innerHeight > window.innerWidth),
    isShopOpen: () => (sceneRef ? sceneRef.isShopOpen() : false),
  });

  hud.setPortrait(window.innerHeight > window.innerWidth);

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

  new Phaser.Game({
    type: Phaser.AUTO,
    parent: 'game-container',
    backgroundColor: '#314D79',
    antialias: true,
    scale: {
      mode: Phaser.Scale.RESIZE,
      width: window.innerWidth,
      height: window.innerHeight,
      autoCenter: Phaser.Scale.NO_CENTER,
    },
    audio: {
      noAudio: true,
    },
    scene: [scene],
  });
}

void boot();
