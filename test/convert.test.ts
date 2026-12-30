import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import type { Entity, LevelData, Shape } from '../src/data/types.js';
import { convert, LARGE_SPRITE_KEYS, sanitizeSpriteKey } from '../tools/convert.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const LEVEL_JSON = path.join(REPO_ROOT, 'public/data/level.json');
const ART_DIR = path.join(REPO_ROOT, 'public/art');
const AUDIO_DIR = path.join(REPO_ROOT, 'public/audio');
const MANIFEST_JSON = path.join(ART_DIR, 'manifest.json');
const EXTRACTED_DIR = '/home/antigravity/sources/extracted';
const ASSETS_DIR = '/home/antigravity/sources/WaveWorld/Assets';

function signedArea(pts: [number, number][]): number {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    area += x1 * y2 - x2 * y1;
  }
  return area / 2;
}

function cross(a: [number, number], b: [number, number], c: [number, number]): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function dist(a: [number, number], b: [number, number]): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

function loadLevel(): LevelData {
  expect(fs.existsSync(LEVEL_JSON), 'public/data/level.json must exist (run npm run convert)').toBe(true);
  return JSON.parse(fs.readFileSync(LEVEL_JSON, 'utf8')) as LevelData;
}

function countByKind(entities: Entity[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const e of entities) {
    counts[e.kind] = (counts[e.kind] ?? 0) + 1;
  }
  return counts;
}

describe('sanitizeSpriteKey', () => {
  it('normalizes spaces, hyphens, parens, and casing to safe filename stems', () => {
    expect(sanitizeSpriteKey('chicken-2 - Copy (9)')).toBe('chicken_2_copy_9');
    expect(sanitizeSpriteKey('rock 1 spikescloud platform')).toBe('rock_1_spikescloud_platform');
    expect(sanitizeSpriteKey('houseTall')).toBe('housetall');
    expect(sanitizeSpriteKey('run_000')).toBe('run_000');
    expect(sanitizeSpriteKey('shop jump level 1')).toBe('shop_jump_level_1');
  });
});

describe('converted level.json', () => {
  it('has expected global physics, camera, wave, and parallax metadata', () => {
    const level = loadLevel();
    expect(level.gravity).toBeCloseTo(-9.81, 2);
    expect(level.viewHalfHeight).toBeCloseTo(10.584, 3);
    expect(level.waveControllers).toHaveLength(91);
    expect(level.waveParams).toEqual({
      waveHeight: 5,
      waveWidth: 5,
      k: 10,
      baseHeight: -4.52,
      controllerSpeed: 10,
      levelLength: 1500,
      wrapX: -20,
    });
    expect(level.parallaxSmoothing).toBeCloseTo(0.5, 5);
    expect(level.layerCollisionMatrix).toHaveLength(32);
    expect(level.layerCollisionMatrix?.[8]).toBe(0xfffffdff);
    expect(level.layerCollisionMatrix?.[9]).toBe(0xfffffcff);
    expect(level.shopWiggle?.height).toBeCloseTo(0.01, 5);
    expect(level.shopWiggle?.speed).toBeCloseTo(3, 5);
  });

  it('has exact entity counts for wavebits, coins, hazards, clouds, and chasing waves', () => {
    const level = loadLevel();
    const counts = countByKind(level.entities);

    expect(counts['wavebit']).toBe(960);
    expect(counts['coin']).toBe(69);
    expect(counts['controller']).toBeUndefined();
    expect(counts['Canvas']).toBeUndefined();
    expect(counts['Text']).toBeUndefined();
    expect(counts['healthBar']).toBeUndefined();
    expect(counts['aura']).toBeUndefined();

    const hazards = level.entities.filter((e) => e.hazard);
    expect(hazards).toHaveLength(40);
    expect(countByKind(hazards)).toEqual({
      'spike rock': 14,
      saw: 12,
      shark: 9,
      'assasin rock': 5,
    });
    expect(hazards.some((e) => e.id === 1434 || e.layer === 5)).toBe(false);

    const clouds = level.entities.filter((e) => e.kind === 'cloud platform');
    expect(clouds).toHaveLength(10);
    for (const c of clouds) {
      expect(c.shapes[0]?.oneWay).toBe(true);
    }

    const chasing = level.entities.filter((e) => e.chasingWave);
    expect(chasing).toHaveLength(3);
    for (const w of chasing) {
      expect(w.body).toBe('kinematic');
      expect(w.chasingWave?.vx).toBe(8);
      expect(w.chasingWave?.vyAmp).toBe(0.5);
    }

    const killZones = level.entities.filter((e) => e.killZone);
    expect(killZones).toHaveLength(3);
    const chasingIds = new Set(chasing.map((w) => w.id));
    for (const k of killZones) {
      expect(k.body).toBe('none');
      expect(chasingIds.has(k.parentId ?? -1)).toBe(true);
    }
  });

  it('preserves player (char) physics, 2 shapes (solid + sensor), sprites, and auras', () => {
    const level = loadLevel();
    const players = level.entities.filter((e) => e.tag === 6);
    expect(players).toHaveLength(1);
    const player = players[0];

    expect(player.id).toBe(358);
    expect(player.kind).toBe('char');
    expect(player.layer).toBe(9);
    expect(player.body).toBe('dynamic');
    expect(player.mass).toBeCloseTo(1, 5);
    expect(player.angularDrag).toBeCloseTo(50, 5);
    expect(player.gravityScale).toBeCloseTo(1, 5);
    expect(player.shapes).toHaveLength(2);
    expect(player.shapes.filter((s) => s.sensor)).toHaveLength(1);
    expect(player.shapes.filter((s) => !s.sensor)).toHaveLength(1);
    expect(player.playerSprites).toEqual({
      jump: 'jump_stationary_008',
      falling: 'jump_stationary_009',
      return: 'jump_stationary_000',
    });
    expect(player.auraSprites?.map((a) => [a.slot, a.color, a.sprite.w, a.sprite.h])).toEqual([
      ['shield', '#00FFFF', 4.8, 4.8],
      ['jump', '#FF00FF', 4.8, 4.8],
      ['speed', '#FFFF00', 4.8, 4.8],
    ]);
  });

  it('mirrors negative-scale offsets while keeping positive sizes and handles activateWhenRender', () => {
    const level = loadLevel();
    const shark4 = level.entities.find((e) => e.id === 620);
    expect(shark4).toBeDefined();
    expect(shark4?.sprite?.flipX).toBe(true);
    expect(shark4?.shapes[0]?.offset[0]).toBeCloseTo(-1.8004703521728516 * 0.15233807265758514, 4);
    expect(shark4?.shapes[0]?.size?.[0]).toBeGreaterThan(0);
    expect(shark4?.shapes[0]?.size?.[1]).toBeGreaterThan(0);

    const falling = level.entities.filter((e) => e.eventualMass !== undefined);
    expect(falling).toHaveLength(16);
    for (const f of falling) {
      expect(f.body).toBe('static');
      expect(f.eventualMass).toBeGreaterThan(0);
    }
    const house2Five = level.entities.find((e) => e.id === 1589);
    expect(house2Five?.body).toBe('static');
    expect(house2Five?.eventualMass).toBe(200);
  });

  it('marks shop UI entities non-simulated and records parallax container Z scales', () => {
    const level = loadLevel();
    const shop = level.entities.filter((e) => e.isShopUi);
    expect(shop).toHaveLength(5);
    for (const s of shop) {
      expect(s.body).toBe('none');
    }
    const options = shop.filter((s) => s.shopOption);
    expect(options).toHaveLength(4);
    expect(options.find((o) => o.shopOption?.type === 0)?.shopOption?.stateImages).toEqual(['shop_exit']);
    expect(options.find((o) => o.shopOption?.type === 1)?.shopOption?.stateImages).toHaveLength(5);
    expect(options.find((o) => o.shopOption?.type === 2)?.shopOption?.stateImages).toHaveLength(5);
    expect(options.find((o) => o.shopOption?.type === 3)?.shopOption?.stateImages).toHaveLength(5);

    expect(level.entities.filter((e) => e.kind === 'mountains back').every((e) => e.parallaxScale === 30)).toBe(true);
    expect(level.entities.filter((e) => e.kind === 'middle mountains').every((e) => e.parallaxScale === 25)).toBe(true);
    expect(level.entities.filter((e) => e.kind === 'hill').every((e) => e.parallaxScale === 20)).toBe(true);
    expect(level.entities.filter((e) => e.kind === 'clouds').every((e) => e.parallaxScale === 0)).toBe(true);
    expect(level.entities.filter((e) => e.kind === 'back').every((e) => e.z === 100)).toBe(true);
  });

  it('produces strictly valid physics shapes across all entities', () => {
    const level = loadLevel();
    const allShapes: Array<{ entity: Entity; shape: Shape }> = [];
    for (const e of level.entities) {
      for (const s of e.shapes) allShapes.push({ entity: e, shape: s });
    }
    expect(allShapes.length).toBeGreaterThan(1200);

    for (const { entity, shape } of allShapes) {
      if (shape.kind === 'box') {
        expect(shape.size, `${entity.rawName} box size`).toBeDefined();
        expect(shape.size![0], `${entity.rawName} box w`).toBeGreaterThan(0);
        expect(shape.size![1], `${entity.rawName} box h`).toBeGreaterThan(0);
      } else if (shape.kind === 'circle') {
        expect(shape.radius, `${entity.rawName} circle radius`).toBeGreaterThan(0);
      } else if (shape.kind === 'polygon') {
        const pts = shape.points ?? [];
        expect(pts.length, `${entity.rawName} poly verts`).toBeGreaterThanOrEqual(3);
        expect(pts.length, `${entity.rawName} poly verts <= 8`).toBeLessThanOrEqual(8);
        expect(signedArea(pts), `${entity.rawName} poly CCW area`).toBeGreaterThan(0);
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i];
          const b = pts[(i + 1) % pts.length];
          const c = pts[(i + 2) % pts.length];
          expect(dist(a, b), `${entity.rawName} poly edge len`).toBeGreaterThanOrEqual(0.02);
          expect(cross(a, b, c), `${entity.rawName} poly convexity`).toBeGreaterThan(0);
        }
      } else if (shape.kind === 'edge') {
        expect((shape.points ?? []).length, `${entity.rawName} edge pts`).toBeGreaterThanOrEqual(2);
      }
    }

    // CapsuleCollider2D entities (7 tree + 1 snorlax_asleep) must decompose to 1 box + 2 circles (+ tree's edge)
    const snorlax = level.entities.find((e) => e.kind === 'snorlax_asleep');
    expect(snorlax?.shapes.filter((s) => s.kind === 'box')).toHaveLength(1);
    expect(snorlax?.shapes.filter((s) => s.kind === 'circle')).toHaveLength(2);
    const trees = level.entities.filter((e) => e.kind === 'tree');
    expect(trees).toHaveLength(7);
    for (const t of trees) {
      expect(t.shapes.filter((s) => s.kind === 'box')).toHaveLength(1);
      expect(t.shapes.filter((s) => s.kind === 'circle')).toHaveLength(2);
      expect(t.shapes.filter((s) => s.kind === 'edge')).toHaveLength(1);
    }
  });
});

describe('converted art and audio assets', () => {
  it('writes all referenced sprites (non-builtin) within tiered size caps and uses canonical run_000/run_011', async () => {
    const level = loadLevel();
    expect(fs.existsSync(MANIFEST_JSON), 'public/art/manifest.json must exist').toBe(true);

    const builtins = new Set(['UISprite', 'InputFieldBackground']);
    const keys = new Set<string>();
    for (const e of level.entities) {
      if (e.sprite && !builtins.has(e.sprite.name)) {
        expect(e.sprite.key, `missing sprite.key on ${e.rawName}`).toBeTruthy();
        keys.add(e.sprite.key!);
      }
      for (const aura of e.auraSprites ?? []) {
        if (aura.sprite.key) keys.add(aura.sprite.key);
      }
      for (const st of e.shopOption?.stateImages ?? []) {
        keys.add(st);
      }
      if (e.playerSprites?.jump) keys.add(e.playerSprites.jump);
      if (e.playerSprites?.falling) keys.add(e.playerSprites.falling);
      if (e.playerSprites?.return) keys.add(e.playerSprites.return);
    }
    for (const clip of Object.values(level.animations ?? {})) {
      for (const f of clip.frames) keys.add(f.sprite);
    }

    expect(keys.size).toBe(123);
    for (const key of keys) {
      const fp = path.join(ART_DIR, `${key}.png`);
      expect(fs.existsSync(fp), `missing art file ${fp}`).toBe(true);
    }

    // Check max dimension <= 1024px for LARGE_SPRITE_KEYS and <= 512px for all other PNGs
    for (const fn of fs.readdirSync(ART_DIR)) {
      if (!fn.endsWith('.png')) continue;
      const key = fn.slice(0, -4);
      const cap = LARGE_SPRITE_KEYS.has(key) ? 1024 : 512;
      const meta = await sharp(path.join(ART_DIR, fn)).metadata();
      expect(Math.max(meta.width ?? 0, meta.height ?? 0), `${fn} long side <= ${cap}`).toBeLessThanOrEqual(cap);
    }

    for (const frame of ['run_000', 'run_011']) {
      const meta = await sharp(path.join(ART_DIR, `${frame}.png`)).metadata();
      const ar = (meta.width ?? 0) / (meta.height ?? 1);
      // Assets/MyAssets/Assets/sprites/player is 1502x1670 (AR ~0.8994), wrong copy is 1519x1827 (AR ~0.8314)
      expect(ar, `${frame} must come from MyAssets 1502x1670`).toBeCloseTo(1502 / 1670, 2);
    }
  });

  it('encodes all 8 audio clips in both .m4a and .ogg and populates audioMap', () => {
    const level = loadLevel();
    const expectedEntries: Record<string, string> = {
      'Wave song': 'wave-song',
      'Wave happy song': 'wave-happy-song',
      'wilhelm-scream': 'wilhelm-scream',
      buy: 'buy',
      nobuy: 'nobuy',
      coinpickup: 'coinpickup',
      Powerup: 'powerup',
      grunt: 'grunt',
    };
    expect(level.audioMap).toEqual(expectedEntries);
    for (const stem of Object.values(expectedEntries)) {
      const m4a = path.join(AUDIO_DIR, `${stem}.m4a`);
      const ogg = path.join(AUDIO_DIR, `${stem}.ogg`);
      expect(fs.existsSync(m4a), `missing ${m4a}`).toBe(true);
      expect(fs.existsSync(ogg), `missing ${ogg}`).toBe(true);
      expect(fs.statSync(m4a).size).toBeGreaterThan(1000);
      expect(fs.statSync(ogg).size).toBeGreaterThan(1000);
    }
  });

  it('overrides fallback placeholders when custom art exists in customArtDir', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ww-convert-test-'));
    try {
      const customArtDir = path.join(tmpRoot, 'custom-art');
      const outDir = path.join(tmpRoot, 'public');
      fs.mkdirSync(customArtDir, { recursive: true });
      // Unique solid red 600x400 image (must be downscaled to <= 512px long side)
      const markerPath = path.join(customArtDir, 'anvil.png');
      await sharp({
        create: { width: 600, height: 400, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } },
      })
        .png()
        .toFile(markerPath);

      await convert(EXTRACTED_DIR, ASSETS_DIR, {
        outDir,
        customArtDir,
        skipAudio: true,
      });

      const outAnvil = path.join(outDir, 'art/anvil.png');
      const meta = await sharp(outAnvil).metadata();
      expect(meta.width).toBe(512);
      expect(meta.height).toBeLessThanOrEqual(512);
      const { data } = await sharp(outAnvil).raw().toBuffer({ resolveWithObject: true });
      expect(data[0]).toBeGreaterThan(240);
      expect(data[1]).toBeLessThan(20);
      expect(data[2]).toBeLessThan(20);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
