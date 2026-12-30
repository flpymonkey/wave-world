import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { LevelData } from '../src/data/types';
import { createSim } from '../src/sim';
import { HERO_SPRITE_KEYS } from '../src/view/heroAnims';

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

describe('Level 2 (Volcanic Lagoon) integration', () => {
  const level1 = JSON.parse(readFileSync(LEVEL_PATH, 'utf8')) as LevelData;
  const level2Path = path.join(ROOT, 'public/data/level2.json');
  const level2ArtDir = path.join(ROOT, 'public/art/level2');
  const level2 = JSON.parse(readFileSync(level2Path, 'utf8')) as LevelData;
  const HOUSE_KINDS = new Set(['house', 'house 2', 'HOUSE2', 'houseTall']);

  it('has expected metadata and entity counts', () => {
    expect(level2.id).toBe('level2');
    expect(level2.artBasePath).toBe('./art/level2');
    expect(level2.entities.filter((e) => e.isWaveBit)).toHaveLength(960);
    expect(level2.waveControllers).toHaveLength(91);
    expect(level2.entities.filter((e) => e.pickupKind === 'coin')).toHaveLength(69);
    expect(level2.entities.filter((e) => e.hazard)).toHaveLength(40);
    expect(level2.entities.filter((e) => e.kind === 'cloud platform')).toHaveLength(10);
    expect(level2.entities.filter((e) => HOUSE_KINDS.has(e.kind))).toHaveLength(15);
  });

  it('has every referenced sprite, aura sprite, and animation frame on disk under public/art/level2', () => {
    const missingArt = new Set<string>();
    const missingSharedShopArt = new Set<string>();

    for (const ent of level2.entities) {
      if (ent.isShopUi) {
        if (ent.sprite?.key && !existsSync(path.join(ART_DIR, `${ent.sprite.key}.png`))) {
          missingSharedShopArt.add(ent.sprite.key);
        }
        continue;
      }
      if (ent.sprite?.key && !existsSync(path.join(level2ArtDir, `${ent.sprite.key}.png`))) {
        missingArt.add(ent.sprite.key);
      }
      if (ent.playerSprites) {
        for (const key of Object.values(ent.playerSprites)) {
          if (key && !existsSync(path.join(level2ArtDir, `${key}.png`))) {
            missingArt.add(key);
          }
        }
      }
      for (const aura of ent.auraSprites ?? []) {
        if (aura.sprite.key && !existsSync(path.join(level2ArtDir, `${aura.sprite.key}.png`))) {
          missingArt.add(aura.sprite.key);
        }
      }
    }
    for (const clip of Object.values(level2.animations ?? {})) {
      for (const frame of clip.frames) {
        if (!existsSync(path.join(level2ArtDir, `${frame.sprite}.png`))) {
          missingArt.add(frame.sprite);
        }
      }
    }

    expect([...missingArt]).toEqual([]);
    expect([...missingSharedShopArt]).toEqual([]);
  });

  it('meaningfully rearranges hazards, houses, and coins relative to Level 1', () => {
    const checkMoved = (label: string, filterFn: (e: LevelData['entities'][number]) => boolean) => {
      const l1ById = new Map(level1.entities.filter(filterFn).map((e) => [e.id, e]));
      const l2List = level2.entities.filter(filterFn);
      expect(l2List.length, `${label} count`).toBe(l1ById.size);

      let movedCount = 0;
      let totalDist = 0;
      for (const e2 of l2List) {
        const e1 = l1ById.get(e2.id);
        expect(e1, `${label} id ${e2.id} present in Level 1`).toBeDefined();
        const dist = Math.hypot(e2.x - e1!.x, e2.y - e1!.y);
        if (dist > 0.5) movedCount += 1;
        totalDist += dist;
      }
      expect(movedCount / l2List.length, `${label} moved ratio`).toBeGreaterThan(0.8);
      expect(totalDist / l2List.length, `${label} avg delta`).toBeGreaterThan(10);
    };

    checkMoved('hazards', (e) => e.hazard);
    checkMoved('houses', (e) => HOUSE_KINDS.has(e.kind));
    checkMoved('coins', (e) => e.pickupKind === 'coin');
  });

  it('runs 600 steps (10s) with zero NaNs, active waves, and lets Run-1 survive ahead of the wave', () => {
    const sim = createSim(level2);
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
          jump: i % 75 === 15,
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

    const chasingWaves = sim.entities.filter((e) => e.chasingWave != null && e.alive);
    expect(chasingWaves.length).toBeGreaterThan(0);
    const leadWaveX = Math.max(...chasingWaves.map((w) => w.x));
    expect(sim.player.isShopOpen).toBe(false);
    expect(sim.player.x - leadWaveX).toBeGreaterThan(10);
  });

  it('ships all 32 HERO_SPRITE_KEYS on disk and in manifest.json for both levels', () => {
    expect(HERO_SPRITE_KEYS).toHaveLength(32);

    const l1Manifest = JSON.parse(
      readFileSync(path.join(ART_DIR, 'manifest.json'), 'utf8'),
    ) as Record<string, unknown>;
    const l2Manifest = JSON.parse(
      readFileSync(path.join(level2ArtDir, 'manifest.json'), 'utf8'),
    ) as Record<string, unknown>;

    for (const key of HERO_SPRITE_KEYS) {
      expect(existsSync(path.join(ART_DIR, `${key}.png`)), `L1 disk ${key}`).toBe(true);
      expect(existsSync(path.join(level2ArtDir, `${key}.png`)), `L2 disk ${key}`).toBe(true);
      expect(key in l1Manifest, `L1 manifest ${key}`).toBe(true);
      expect(key in l2Manifest, `L2 manifest ${key}`).toBe(true);
    }
  });
});
