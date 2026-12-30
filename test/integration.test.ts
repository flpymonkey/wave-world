import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { LevelData } from '../src/data/types';
import { createSim } from '../src/sim';

const ROOT = path.resolve(import.meta.dirname, '..');
const LEVEL_PATH = path.join(ROOT, 'public/data/level.json');
const ART_DIR = path.join(ROOT, 'public/art');
const AUDIO_DIR = path.join(ROOT, 'public/audio');

describe('real level integration', () => {
  const level = JSON.parse(readFileSync(LEVEL_PATH, 'utf8')) as LevelData;

  it('has every referenced sprite and dual-format audio clip on disk', () => {
    const missingArt = new Set<string>();
    for (const ent of level.entities) {
      if (ent.sprite?.key) {
        const p = path.join(ART_DIR, `${ent.sprite.key}.png`);
        if (!existsSync(p)) missingArt.add(ent.sprite.key);
      }
      for (const aura of ent.auraSprites ?? []) {
        if (aura.sprite.key && !existsSync(path.join(ART_DIR, `${aura.sprite.key}.png`))) {
          missingArt.add(aura.sprite.key);
        }
      }
    }
    for (const clip of Object.values(level.animations ?? {})) {
      for (const frame of clip.frames) {
        if (!existsSync(path.join(ART_DIR, `${frame.sprite}.png`))) {
          missingArt.add(frame.sprite);
        }
      }
    }
    expect([...missingArt]).toEqual([]);

    const audioEntries = Object.entries(level.audioMap ?? {});
    expect(audioEntries.length).toBeGreaterThanOrEqual(8);
    for (const [, stem] of audioEntries) {
      expect(existsSync(path.join(AUDIO_DIR, `${stem}.m4a`))).toBe(true);
      expect(existsSync(path.join(AUDIO_DIR, `${stem}.ogg`))).toBe(true);
    }
  });

  it('runs 600 steps (10s) on the shipped level with zero NaNs and active waves', () => {
    const sim = createSim(level);
    const startX = sim.player.x;
    const wavebits = sim.entities.filter((e) => e.isWaveBit);
    const initialWaveYs = wavebits.slice(0, 20).map((w) => w.y);
    let maxWaveDelta = 0;

    for (let i = 0; i < 600; i++) {
      const viewBounds = {
        minX: sim.player.x - 10,
        maxX: sim.player.x + 40,
        minY: sim.player.y - 12,
        maxY: sim.player.y + 16,
      };
      sim.step(
        {
          left: false,
          right: true,
          jump: i % 90 === 20,
          down: false,
        },
        viewBounds,
      );

      expect(Number.isFinite(sim.player.x)).toBe(true);
      expect(Number.isFinite(sim.player.y)).toBe(true);
      expect(Number.isFinite(sim.player.health)).toBe(true);
      if (sim.player.isShopOpen) break;

      for (let j = 0; j < 20; j++) {
        maxWaveDelta = Math.max(maxWaveDelta, Math.abs(wavebits[j].y - initialWaveYs[j]));
      }
    }

    expect(sim.player.x).toBeGreaterThan(startX + 2);
    expect(maxWaveDelta).toBeGreaterThan(0.1);
  });

  it('lets a Run-1 player holding right with occasional jumps survive 10s ahead of the chasing wave', () => {
    const sim = createSim(level);
    for (let i = 0; i < 600; i++) {
      const viewBounds = {
        minX: sim.player.x - 10,
        maxX: sim.player.x + 40,
        minY: sim.player.y - 12,
        maxY: sim.player.y + 16,
      };
      sim.step(
        {
          left: false,
          right: true,
          jump: i % 75 === 15,
          down: false,
        },
        viewBounds,
      );
      if (sim.player.isShopOpen) break;
    }

    const chasingWaves = sim.entities.filter((e) => e.chasingWave != null && e.alive);
    expect(chasingWaves.length).toBeGreaterThan(0);
    const leadWaveX = Math.max(...chasingWaves.map((w) => w.x));
    expect(sim.player.isShopOpen).toBe(false);
    expect(sim.player.x - leadWaveX).toBeGreaterThan(10);
  });
});
