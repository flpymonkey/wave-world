import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import type {
  AnimationClipData,
  AuraSpriteMeta,
  Entity,
  LevelData,
  PickupKind,
  Shape,
  SpriteMeta,
  WaveControllerData,
} from '../src/data/types.js';

// Shared deterministic filename key rule (coordinated with art-artisan).
export function sanitizeSpriteKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

export interface ConvertOptions {
  outDir?: string;
  customArtDir?: string;
  skipAudio?: boolean;
  forceAudio?: boolean;
  maxSpriteDim?: number;
}

export interface ConvertSummary {
  entities: number;
  waveControllers: number;
  hazards: number;
  wavebits: number;
  coins: number;
  matchedArt: number;
  customArt: number;
  placeholderArt: number;
  totalArtFiles: number;
  audioClips: number;
  levelJsonBytes: number;
}

interface Vec2Obj {
  x: number;
  y: number;
  z?: number;
}

interface RawRef {
  m_FileID: number;
  m_PathID: number;
}

interface RawComponent {
  pathId: number;
  [key: string]: unknown;
}

interface RawObject {
  id: number;
  name: string;
  tag: number;
  layer: number;
  active: boolean;
  world?: {
    x: number;
    y: number;
    rotationDeg: number;
    scaleX: number;
    scaleY: number;
  };
  components: Record<string, RawComponent[]>;
}

interface RawMeta {
  orthographicSize: number;
  tags: string[];
  gravity: { x: number; y: number };
  layerCollisionMatrix: number[];
}

interface RawAnimClip {
  m_Name?: string;
  m_SampleRate?: number;
  m_MuscleClip?: {
    m_StopTime?: number;
    m_LoopTime?: boolean;
  };
  m_ClipBindingConstant?: {
    pptrCurveMapping?: unknown[];
  };
}

const DEFAULT_EXTRACTED_DIR = '/home/antigravity/sources/extracted';
const DEFAULT_ASSETS_DIR = '/home/antigravity/sources/WaveWorld/Assets';
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_SPRITE_DIM = 512;
const MAX_LARGE_SPRITE_DIM = 1024;
export const LARGE_SPRITE_KEYS = new Set([
  'back_2',
  'mountains_back',
  'middle_mountains',
  'hill',
  'clouds',
  'wave_large_basic_3',
  'wave_2_0000_layer_6',
  'wave_2_0001_layer_4',
  'wave_2_0002_layer_2',
  'ground_1',
  'housetall',
  'house_2',
  'tree',
  'snorlax_asleep',
]);

const BUILTIN_SPRITES = new Set(['UISprite', 'InputFieldBackground']);

// Exact duplicate overrides (Assets/sprites/player/run_000 & run_011 are from the wrong 1519x1827 export).
const CANONICAL_ASSET_OVERRIDES: Record<string, string> = {
  run_000: 'MyAssets/Assets/sprites/player/run_000.png',
  run_011: 'MyAssets/Assets/sprites/player/run_011.png',
};

// Resolved clip frame sequences from sharedassets0.assets / sharedassets1.assets (verified in docs/research-art-and-audio.md).
const ANIMATION_FRAME_MAP: Record<string, string[]> = {
  humanAnim: Array.from({ length: 18 }, (_, i) => `run_${String(i).padStart(3, '0')}`),
  wave: ['wave-2_0000_Layer-6', 'wave-2_0001_Layer-4', 'wave-2_0002_Layer-2'],
  chickenAnim: [
    'chicken-1',
    'chicken-2 - Copy',
    ...Array.from({ length: 9 }, (_, i) => `chicken-2 - Copy (${i + 2})`),
  ],
  coinAnim: ['coin_0000_Layer-5', 'coin_0001_Layer-3', 'coin_0002_Layer-4', 'coin_0003_Layer-2'],
  armAnim: Array.from({ length: 18 }, (_, i) => `animation_${String(i).padStart(3, '0')}`),
  sawAnim: Array.from({ length: 8 }, (_, i) => `saw_${i + 1}`),
  sharkAnim: ['shark_0', 'shark_1', 'shark_2', 'shark_4', 'shark_6', 'shark_7'],
  shieldAnim: Array.from({ length: 7 }, (_, i) => `shield ${i + 1}`),
  jumpAnim: ['jump_0000_Layer-2-copy', 'jump_0001_Layer-2'],
  speedAnim: ['speed 1', 'speed 2', 'speed 3'],
};

const ANIMATOR_CONTROLLER_TO_CLIP: Record<string, string> = {
  '3:37': 'humanAnim',
  '2:124': 'wave',
  '2:125': 'chickenAnim',
  '2:126': 'coinAnim',
  '2:127': 'armAnim',
  '2:128': 'sawAnim',
  '2:129': 'sharkAnim',
  '2:130': 'shieldAnim',
  '2:131': 'jumpAnim',
  '2:132': 'speedAnim',
};

// Resolved ShopOptionScript.stateImages names from sharedassets1.assets (docs/research-scene-and-data.md §8).
const SHOP_OPTION_STATE_IMAGES: Record<number, string[]> = {
  0: ['shop exit'],
  1: ['shop jump level 1', 'shop jump level 2', 'shop jump level 3', 'shop jump level 4', 'shop jump level 5'],
  2: ['shop health lvl 1', 'shop health lvl 2', 'shop health lvl 3', 'shop health lvl 4', 'shop health lvl 5'],
  3: ['shop speed lvl 1', 'shop speed lvl 2', 'shop speed lvl 3', 'shop speed lvl 4', 'shop speed lvl 5'],
};

// Resolved Player.cs external sprite refs (sharedassets1.assets).
const PLAYER_SPRITE_REFS = {
  jump: 'jump_stationary_008',
  falling: 'jump_stationary_009',
  return: 'jump_stationary_000',
};

// Resolved AudioClip mapping for all 8 extracted WAVs.
const AUDIO_FILES: Array<{ unityName: string; wav: string; stem: string; isMusic: boolean }> = [
  { unityName: 'Wave song', wav: 'Wave song.wav', stem: 'wave-song', isMusic: true },
  { unityName: 'Wave happy song', wav: 'Wave happy song.wav', stem: 'wave-happy-song', isMusic: true },
  { unityName: 'wilhelm-scream', wav: 'wilhelm-scream.wav', stem: 'wilhelm-scream', isMusic: false },
  { unityName: 'buy', wav: 'buy.wav', stem: 'buy', isMusic: false },
  { unityName: 'nobuy', wav: 'nobuy.wav', stem: 'nobuy', isMusic: false },
  { unityName: 'coinpickup', wav: 'coinpickup.wav', stem: 'coinpickup', isMusic: false },
  { unityName: 'Powerup', wav: 'Powerup.wav', stem: 'powerup', isMusic: false },
  { unityName: 'grunt', wav: 'grunt.wav', stem: 'grunt', isMusic: false },
];

// Aura children order on `char` (`id=358`, transforms [2357, 2180, 2741]).
const AURA_CONFIG_BY_ID: Record<number, { slot: 'shield' | 'jump' | 'speed'; color: string }> = {
  740: { slot: 'shield', color: '#00FFFF' },
  552: { slot: 'jump', color: '#FF00FF' },
  1098: { slot: 'speed', color: '#FFFF00' },
};

// Aspect-matched placeholder dimensions & tint colors for missing sprites (used only when custom art is absent).
function getPlaceholderSpec(spriteName: string): { w: number; h: number; fill: string; label: string } {
  if (spriteName.startsWith('animation_')) return { w: 256, h: 176, fill: '#E8A87C', label: spriteName };
  if (spriteName.startsWith('chicken')) return { w: 185, h: 256, fill: '#F8F9FA', label: spriteName };
  if (spriteName.startsWith('saw_')) return { w: 248, h: 256, fill: '#8A929A', label: spriteName };
  if (spriteName.startsWith('shark_')) return { w: 256, h: 192, fill: '#5F778D', label: spriteName };
  if (spriteName.startsWith('jump_stationary_')) return { w: 133, h: 256, fill: '#4FC3F7', label: spriteName };
  if (spriteName === 'shop exit') return { w: 212, h: 256, fill: '#C84B31', label: 'EXIT' };
  if (spriteName.startsWith('shop health')) return { w: 212, h: 256, fill: '#D63838', label: spriteName };
  if (spriteName.startsWith('shop jump')) return { w: 212, h: 256, fill: '#7B2482', label: spriteName };
  if (spriteName.startsWith('shop speed')) return { w: 212, h: 256, fill: '#E6C229', label: spriteName };
  if (spriteName.startsWith('wave-2_0000')) return { w: 193, h: 256, fill: '#464D5B', label: spriteName };
  if (spriteName.startsWith('wave-2_0001')) return { w: 231, h: 256, fill: '#464D5B', label: spriteName };
  if (spriteName.startsWith('wave-2_0002')) return { w: 214, h: 256, fill: '#464D5B', label: spriteName };

  const fixed: Record<string, { w: number; h: number; fill: string; label: string }> = {
    anvil: { w: 256, h: 144, fill: '#3D4047', label: 'ANVIL' },
    'back (2)': { w: 256, h: 192, fill: '#6CB6E6', label: 'SKY' },
    barrel: { w: 256, h: 256, fill: '#8B5A2B', label: 'BARREL' },
    crate: { w: 256, h: 256, fill: '#C2935A', label: 'CRATE' },
    'green purplegreengreen red': { w: 256, h: 192, fill: '#5B8C5A', label: 'NPC GP' },
    'greengreen red': { w: 256, h: 192, fill: '#4CAF50', label: 'NPC G' },
    'purplegreen purplegreengreen red': { w: 256, h: 192, fill: '#7E57C2', label: 'NPC P' },
    red: { w: 256, h: 192, fill: '#EF6C00', label: 'NPC O' },
    joel: { w: 256, h: 192, fill: '#5C9EAD', label: 'BYSTANDER' },
    'house 2': { w: 256, h: 148, fill: '#D7D4D0', label: 'HOUSE 2' },
    'rock 1 spikescloud platform': { w: 256, h: 114, fill: '#E8EFF5', label: 'CLOUD' },
    snorlax_asleep: { w: 256, h: 243, fill: '#6A8E4E', label: 'SLEEPY' },
    'toxic cloud': { w: 256, h: 158, fill: '#8FA842', label: 'TOXIC' },
    tree: { w: 207, h: 256, fill: '#4C7A34', label: 'TREE' },
    InputFieldBackground: { w: 256, h: 256, fill: '#2B303A', label: 'SHOP' },
  };
  return fixed[spriteName] ?? { w: 128, h: 128, fill: '#90A4AE', label: spriteName };
}

function roundNum(value: number, digits = 6): number {
  const f = 10 ** digits;
  const r = Math.round(value * f) / f;
  return r === 0 ? 0 : r;
}

function stripInstanceSuffix(name: string): string {
  return name.replace(/ \(\d+\)$/, '');
}

function escapeXml(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function cross(a: [number, number], b: [number, number], c: [number, number]): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function signedArea(pts: [number, number][]): number {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    area += x1 * y2 - x2 * y1;
  }
  return area / 2;
}

function dist(a: [number, number], b: [number, number]): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

/**
 * Computes a strictly convex CCW hull (<= 8 vertices, edge lengths >= 0.02) suitable for planck.js Polygon.
 */
function buildConvexHullCCW(rawPoints: [number, number][], maxVerts = 8, minEdge = 0.02): [number, number][] {
  const sorted = [...rawPoints].sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
  const unique: [number, number][] = [];
  for (const pt of sorted) {
    if (unique.length === 0 || dist(unique[unique.length - 1], pt) >= minEdge) {
      unique.push(pt);
    }
  }
  if (unique.length < 3) {
    throw new Error(`Polygon degenerate after deduplication (${unique.length} points)`);
  }

  const lower: [number, number][] = [];
  for (const p of unique) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 1e-6) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: [number, number][] = [];
  for (let i = unique.length - 1; i >= 0; i--) {
    const p = unique[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 1e-6) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  let hull: [number, number][] = lower.concat(upper);

  // Simplify by dropping the vertex contributing the least area until <= maxVerts.
  while (hull.length > maxVerts) {
    let minIdx = 0;
    let minArea = Infinity;
    for (let i = 0; i < hull.length; i++) {
      const prev = hull[(i - 1 + hull.length) % hull.length];
      const curr = hull[i];
      const next = hull[(i + 1) % hull.length];
      const triArea = Math.abs(cross(prev, curr, next)) / 2;
      if (triArea < minArea) {
        minArea = triArea;
        minIdx = i;
      }
    }
    hull.splice(minIdx, 1);
  }

  // Enforce strict convexity and minimum edge length >= minEdge.
  let changed = true;
  while (changed && hull.length > 3) {
    changed = false;
    for (let i = 0; i < hull.length; i++) {
      const prev = hull[(i - 1 + hull.length) % hull.length];
      const curr = hull[i];
      const next = hull[(i + 1) % hull.length];
      if (dist(curr, next) < minEdge || cross(prev, curr, next) <= 1e-5) {
        hull.splice(i, 1);
        changed = true;
        break;
      }
    }
  }

  if (signedArea(hull) < 0) {
    hull = hull.reverse();
  }
  return hull.map(([x, y]) => [roundNum(x), roundNum(y)]);
}

function rgbToHex(r: number, g: number, b: number): string {
  const hex = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`.toUpperCase();
}

function indexSourceAssets(assetsDir: string): Map<string, string> {
  const map = new Map<string, string>();
  function walk(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name.toLowerCase().endsWith('.png')) {
        const base = entry.name.slice(0, -4);
        if (!map.has(base)) {
          map.set(base, full);
        }
      }
    }
  }
  if (fs.existsSync(assetsDir)) {
    walk(assetsDir);
  }
  for (const [name, relPath] of Object.entries(CANONICAL_ASSET_OVERRIDES)) {
    const abs = path.join(assetsDir, relPath);
    if (fs.existsSync(abs)) {
      map.set(name, abs);
    }
  }
  return map;
}

async function copyOrDownscalePng(srcPath: string, dstPath: string, maxDim: number): Promise<{ w: number; h: number }> {
  const meta = await sharp(srcPath).metadata();
  const srcW = meta.width ?? maxDim;
  const srcH = meta.height ?? maxDim;
  if (Math.max(srcW, srcH) > maxDim) {
    const info = await sharp(srcPath)
      .resize({ width: maxDim, height: maxDim, fit: 'inside', withoutEnlargement: true })
      .png()
      .toFile(dstPath);
    return { w: info.width, h: info.height };
  }
  // Ensure PNG output even if caller passes another format, otherwise copy fast.
  if (meta.format === 'png' && srcPath.toLowerCase().endsWith('.png')) {
    fs.copyFileSync(srcPath, dstPath);
    return { w: srcW, h: srcH };
  }
  const info = await sharp(srcPath).png().toFile(dstPath);
  return { w: info.width, h: info.height };
}

async function writePlaceholderPng(
  spriteName: string,
  dstPath: string,
): Promise<{ w: number; h: number }> {
  const spec = getPlaceholderSpec(spriteName);
  const { w, h, fill, label } = spec;
  const fontSize = Math.max(10, Math.min(22, Math.floor(Math.min(w, h) / 7)));
  const shortLabel = label.length > 14 ? `${label.slice(0, 12)}..` : label;

  let svg: string;
  if (spriteName === 'back (2)') {
    svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#6CB6E6"/>
          <stop offset="100%" stop-color="#DCEEF8"/>
        </linearGradient>
      </defs>
      <rect width="${w}" height="${h}" fill="url(#sky)"/>
    </svg>`;
  } else if (spriteName === 'InputFieldBackground') {
    svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
      <rect x="6" y="6" width="${w - 12}" height="${h - 12}" rx="20" fill="${fill}" fill-opacity="0.92" stroke="#F4D35E" stroke-width="6"/>
    </svg>`;
  } else {
    svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
      <rect x="4" y="4" width="${w - 8}" height="${h - 8}" rx="12" fill="${fill}" fill-opacity="0.9" stroke="#1B1E23" stroke-width="5"/>
      <text x="${w / 2}" y="${h / 2}" text-anchor="middle" dominant-baseline="central"
        font-family="sans-serif" font-weight="700" font-size="${fontSize}" fill="#1B1E23" stroke="#FFFFFF" stroke-width="3" paint-order="stroke">${escapeXml(shortLabel)}</text>
    </svg>`;
  }

  await sharp(Buffer.from(svg)).png().toFile(dstPath);
  return { w, h };
}

function encodeAudioFile(srcWav: string, dstPath: string, isMusic: boolean, format: 'm4a' | 'ogg'): void {
  const args =
    format === 'm4a'
      ? [
          '-y',
          '-loglevel',
          'error',
          '-i',
          srcWav,
          '-ar',
          '44100',
          '-c:a',
          'aac',
          '-b:a',
          isMusic ? '112k' : '96k',
          '-movflags',
          '+faststart',
          dstPath,
        ]
      : ['-y', '-loglevel', 'error', '-i', srcWav, '-ar', '44100', '-c:a', 'libvorbis', '-q:a', '4', dstPath];

  execFileSync('ffmpeg', args, { stdio: 'inherit' });
}

function needsAudioEncode(srcWav: string, dstPath: string, force: boolean): boolean {
  if (force || !fs.existsSync(dstPath)) return true;
  const dstStat = fs.statSync(dstPath);
  if (dstStat.size < 512) return true;
  return fs.statSync(srcWav).mtimeMs > dstStat.mtimeMs;
}

export async function convert(
  extractedDir = DEFAULT_EXTRACTED_DIR,
  assetsDir = DEFAULT_ASSETS_DIR,
  options: ConvertOptions = {},
): Promise<ConvertSummary> {
  const outDir = options.outDir ?? path.join(REPO_ROOT, 'public');
  const customArtDir = options.customArtDir ?? path.join(REPO_ROOT, 'tools/custom-art');
  const maxDim = options.maxSpriteDim ?? MAX_SPRITE_DIM;
  const maxLargeDim = options.maxSpriteDim ?? MAX_LARGE_SPRITE_DIM;

  const dataOutDir = path.join(outDir, 'data');
  const artOutDir = path.join(outDir, 'art');
  const audioOutDir = path.join(outDir, 'audio');
  fs.mkdirSync(dataOutDir, { recursive: true });
  fs.mkdirSync(artOutDir, { recursive: true });
  fs.mkdirSync(audioOutDir, { recursive: true });

  const meta = JSON.parse(fs.readFileSync(path.join(extractedDir, 'meta.json'), 'utf8')) as RawMeta;
  const rawObjects = JSON.parse(fs.readFileSync(path.join(extractedDir, 'level1.json'), 'utf8')) as RawObject[];
  const rawAnims = JSON.parse(fs.readFileSync(path.join(extractedDir, 'animations.json'), 'utf8')) as Record<
    string,
    RawAnimClip
  >;

  // Build Transform lookup tables for parent/child relationships and world Z coordinates.
  const transformByPathId = new Map<number, RawComponent>();
  const goByTransformPathId = new Map<number, RawObject>();
  const goById = new Map<number, RawObject>();

  for (const obj of rawObjects) {
    goById.set(obj.id, obj);
    const tr = obj.components.Transform?.[0];
    if (tr) {
      transformByPathId.set(tr.pathId, tr);
      goByTransformPathId.set(tr.pathId, obj);
    }
  }

  function computeWorldZ(obj: RawObject): number {
    let z = 0;
    let tr: RawComponent | undefined = obj.components.Transform?.[0];
    const visited = new Set<number>();
    while (tr && !visited.has(tr.pathId)) {
      visited.add(tr.pathId);
      const localPos = tr.m_LocalPosition as Vec2Obj | undefined;
      z += localPos?.z ?? 0;
      const father = tr.m_Father as RawRef | undefined;
      if (!father || father.m_PathID === 0) break;
      tr = transformByPathId.get(father.m_PathID);
    }
    return roundNum(z, 4);
  }

  // Extract Parallaxing metadata (`scripts`, id=1037).
  const scriptsObj = rawObjects.find((o) => o.components.Parallaxing?.length);
  const parallaxComp = scriptsObj?.components.Parallaxing?.[0];
  const parallaxSmoothing = Number(parallaxComp?.smoothing ?? 0.5);
  const parallaxContainerZByTransformId = new Map<number, number>();
  for (const ref of (parallaxComp?.backgrounds as RawRef[] | undefined) ?? []) {
    const containerObj = goByTransformPathId.get(ref.m_PathID);
    if (containerObj) {
      // Parallaxing.cs uses `backgrounds[i].position.z` (the container's world Z).
      parallaxContainerZByTransformId.set(ref.m_PathID, computeWorldZ(containerObj));
    }
  }

  // Extract ShopScript wiggle settings (`shope`, id=57).
  const shopRootObj = rawObjects.find((o) => o.components.ShopScript?.length);
  const shopScript = shopRootObj?.components.ShopScript?.[0];
  const shopWiggle = {
    height: roundNum(Number(shopScript?.wiggleHeight ?? 0.01), 6),
    speed: roundNum(Number(shopScript?.wiggleSpeed ?? 3), 6),
  };

  // Build animations dictionary and track all referenced sprite names.
  const animations: Record<string, AnimationClipData> = {};
  const referencedSpriteNames = new Set<string>();
  const spriteKeys: Record<string, string> = {};

  function trackSpriteName(rawName: string): string {
    const key = sanitizeSpriteKey(rawName);
    if (!BUILTIN_SPRITES.has(rawName)) {
      referencedSpriteNames.add(rawName);
      spriteKeys[rawName] = key;
    }
    return key;
  }

  for (const [clipName, frameNames] of Object.entries(ANIMATION_FRAME_MAP)) {
    const rawClip = rawAnims[clipName];
    if (!rawClip) {
      throw new Error(`Missing animation clip "${clipName}" in animations.json`);
    }
    const bindingsCount = rawClip.m_ClipBindingConstant?.pptrCurveMapping?.length ?? frameNames.length;
    if (bindingsCount !== frameNames.length) {
      throw new Error(
        `Animation clip "${clipName}" frame count mismatch: map has ${frameNames.length}, extracted has ${bindingsCount}`,
      );
    }
    const sampleRate = Number(rawClip.m_SampleRate ?? 12);
    const loop = Boolean(rawClip.m_MuscleClip?.m_LoopTime ?? true);
    const duration = roundNum(Number(rawClip.m_MuscleClip?.m_StopTime ?? frameNames.length / sampleRate), 4);
    animations[clipName] = {
      name: clipName,
      sampleRate,
      loop,
      duration,
      frames: frameNames.map((rawName, idx) => ({
        time: roundNum(idx / sampleRate, 4),
        sprite: trackSpriteName(rawName),
        rawName,
      })),
    };
  }

  // Track player state sprite refs and shop state image refs.
  const playerSprites = {
    jump: trackSpriteName(PLAYER_SPRITE_REFS.jump),
    falling: trackSpriteName(PLAYER_SPRITE_REFS.falling),
    return: trackSpriteName(PLAYER_SPRITE_REFS.return),
  };
  for (const names of Object.values(SHOP_OPTION_STATE_IMAGES)) {
    for (const n of names) trackSpriteName(n);
  }

  // Extract char aura child sprites before skipping them as standalone entities.
  const charAuraSprites: AuraSpriteMeta[] = [];
  const charObj = rawObjects.find((o) => o.tag === 6);
  if (charObj) {
    const childRefs = (charObj.components.Transform?.[0]?.m_Children as RawRef[] | undefined) ?? [];
    for (const ref of childRefs) {
      const child = goByTransformPathId.get(ref.m_PathID);
      if (!child) continue;
      const cfg = AURA_CONFIG_BY_ID[child.id];
      const sr = child.components.SpriteRenderer?.[0];
      if (!cfg || !sr || !sr.spriteName) continue;
      const sName = String(sr.spriteName);
      const sKey = trackSpriteName(sName);
      const sSize = (sr.spriteSize as [number, number] | undefined) ?? [8, 8];
      const sx = child.world?.scaleX ?? 0.6;
      const sy = child.world?.scaleY ?? 0.6;
      charAuraSprites.push({
        slot: cfg.slot,
        color: cfg.color,
        sprite: {
          name: sName,
          key: sKey,
          w: roundNum(sSize[0] * Math.abs(sx), 4),
          h: roundNum(sSize[1] * Math.abs(sy), 4),
          pivot: (sr.spritePivot as [number, number] | undefined) ?? [0.5, 0.5],
          order: Number(sr.m_SortingOrder ?? 1),
          flipX: Boolean(sr.m_FlipX) !== (sx < 0),
          flipY: Boolean(sr.m_FlipY) !== (sy < 0),
          enabled: false,
          color: cfg.color,
        },
      });
    }
  }

  // Gather shop UI IDs (`shope` and its 4 children).
  const shopIds = new Set<number>();
  if (shopRootObj) {
    shopIds.add(shopRootObj.id);
    const childRefs = (shopRootObj.components.Transform?.[0]?.m_Children as RawRef[] | undefined) ?? [];
    for (const ref of childRefs) {
      const child = goByTransformPathId.get(ref.m_PathID);
      if (child) shopIds.add(child.id);
    }
  }

  // Convert entities and extract waveControllers.
  const waveControllers: WaveControllerData[] = [];
  const entities: Entity[] = [];
  const pickupComponentToKind: Record<string, PickupKind> = {
    Coin: 'coin',
    SpeedPowerUp: 'speed',
    JumpPowerUp: 'jump',
    ShieldPowerUp: 'shield',
  };

  for (const obj of rawObjects) {
    const kind = stripInstanceSuffix(obj.name);
    const tr = obj.components.Transform?.[0];
    const w = obj.world ?? { x: 0, y: 0, rotationDeg: 0, scaleX: 1, scaleY: 1 };

    // Wave controllers -> level.waveControllers (no physics body, not in entities).
    if (obj.components.WaveControlScript?.length) {
      const wcs = obj.components.WaveControlScript[0];
      const cm = obj.components.contMotion?.[0];
      waveControllers.push({
        x: roundNum(w.x, 4),
        y: roundNum(w.y, 4),
        id: obj.id,
        waveHeight: Number(wcs.waveHeight ?? 5),
        waveWidth: Number(wcs.waveWidth ?? 5),
        velocity: Number(wcs.velocity ?? 10),
        baseHeight: roundNum(Number(wcs.baseHeight ?? -4.52), 4),
        levelLength: Number(cm?.levelLength ?? 1500),
      });
      continue;
    }

    // Skip UI layer (Canvas/Text/healthBar) — crucially excludes mis-tagged Canvas id=1434!
    if (obj.layer === 5) continue;

    // Skip char's 3 aura children (attached to char.auraSprites).
    if (AURA_CONFIG_BY_ID[obj.id]) continue;

    const sr = obj.components.SpriteRenderer?.[0];
    const hasCollider = Boolean(
      obj.components.BoxCollider2D?.length ||
        obj.components.CircleCollider2D?.length ||
        obj.components.CapsuleCollider2D?.length ||
        obj.components.EdgeCollider2D?.length ||
        obj.components.PolygonCollider2D?.length,
    );

    // Skip pure container / script-only GameObjects.
    if (!sr && !hasCollider) continue;

    const isShopUi = shopIds.has(obj.id);
    const isKillZone = Boolean(obj.components.killCol?.length);
    const isChasingWave = Boolean(obj.components.waveXmotion?.length);
    const isWaveBit = Boolean(obj.components.WaveMotion?.length);
    const awr = obj.components.activateWhenRender?.[0];
    const rb = obj.components.Rigidbody2D?.[0];
    const effector = obj.components.PlatformEffector2D?.[0];
    const oneWayEffector = Boolean(effector && Number(effector.m_UseOneWay ?? 0) === 1);

    let pickupKind: PickupKind | undefined;
    for (const [compName, pKind] of Object.entries(pickupComponentToKind)) {
      if (obj.components[compName]?.length) {
        pickupKind = pKind;
        break;
      }
    }

    // Body type determination.
    let body: Entity['body'] = 'none';
    if (isShopUi || isKillZone) {
      body = 'none';
    } else if (isChasingWave) {
      body = 'kinematic';
    } else if (awr) {
      // Per port requirement: ALL 16 activateWhenRender objects (incl. HOUSE2 5/6/7) start static until rendered.
      body = 'static';
    } else if (rb) {
      const bt = Number(rb.m_BodyType ?? 0);
      body = bt === 0 ? 'dynamic' : bt === 1 ? 'kinematic' : 'static';
    } else if (hasCollider) {
      body = 'static';
    }

    // Build scaled shapes.
    const sx = w.scaleX;
    const sy = w.scaleY;
    const absSx = Math.abs(sx);
    const absSy = Math.abs(sy);
    const shapes: Shape[] = [];

    for (const box of obj.components.BoxCollider2D ?? []) {
      const off = (box.m_Offset as Vec2Obj) ?? { x: 0, y: 0 };
      const sz = (box.m_Size as Vec2Obj) ?? { x: 1, y: 1 };
      shapes.push({
        kind: 'box',
        sensor: Boolean(box.m_IsTrigger),
        oneWay: Boolean(box.m_UsedByEffector) && oneWayEffector,
        offset: [roundNum(off.x * sx), roundNum(off.y * sy)],
        size: [roundNum(Math.abs(sz.x * absSx)), roundNum(Math.abs(sz.y * absSy))],
      });
    }

    for (const circ of obj.components.CircleCollider2D ?? []) {
      const off = (circ.m_Offset as Vec2Obj) ?? { x: 0, y: 0 };
      const r = Number(circ.m_Radius ?? 0.5);
      shapes.push({
        kind: 'circle',
        sensor: Boolean(circ.m_IsTrigger),
        oneWay: Boolean(circ.m_UsedByEffector) && oneWayEffector,
        offset: [roundNum(off.x * sx), roundNum(off.y * sy)],
        radius: roundNum(Math.abs(r * Math.max(absSx, absSy))),
      });
    }

    for (const cap of obj.components.CapsuleCollider2D ?? []) {
      const off = (cap.m_Offset as Vec2Obj) ?? { x: 0, y: 0 };
      const sz = (cap.m_Size as Vec2Obj) ?? { x: 1, y: 2 };
      const dir = Number(cap.m_Direction ?? 0);
      const sensor = Boolean(cap.m_IsTrigger);
      const oneWay = Boolean(cap.m_UsedByEffector) && oneWayEffector;
      const cx = off.x * sx;
      const cy = off.y * sy;
      const cw = sz.x * absSx;
      const ch = sz.y * absSy;

      if (dir === 0) {
        // Vertical capsule: width = diameter, height = total tip-to-tip height.
        const radius = cw / 2;
        const innerH = ch - 2 * radius;
        if (innerH > 0.005) {
          shapes.push({
            kind: 'box',
            sensor,
            oneWay,
            offset: [roundNum(cx), roundNum(cy)],
            size: [roundNum(cw), roundNum(innerH)],
          });
          shapes.push({
            kind: 'circle',
            sensor,
            oneWay,
            offset: [roundNum(cx), roundNum(cy + innerH / 2)],
            radius: roundNum(radius),
          });
          shapes.push({
            kind: 'circle',
            sensor,
            oneWay,
            offset: [roundNum(cx), roundNum(cy - innerH / 2)],
            radius: roundNum(radius),
          });
        } else {
          shapes.push({
            kind: 'circle',
            sensor,
            oneWay,
            offset: [roundNum(cx), roundNum(cy)],
            radius: roundNum(Math.max(cw, ch) / 2),
          });
        }
      } else {
        // Horizontal capsule: height = diameter, width = total tip-to-tip width.
        const radius = ch / 2;
        const innerW = cw - 2 * radius;
        if (innerW > 0.005) {
          shapes.push({
            kind: 'box',
            sensor,
            oneWay,
            offset: [roundNum(cx), roundNum(cy)],
            size: [roundNum(innerW), roundNum(ch)],
          });
          shapes.push({
            kind: 'circle',
            sensor,
            oneWay,
            offset: [roundNum(cx + innerW / 2), roundNum(cy)],
            radius: roundNum(radius),
          });
          shapes.push({
            kind: 'circle',
            sensor,
            oneWay,
            offset: [roundNum(cx - innerW / 2), roundNum(cy)],
            radius: roundNum(radius),
          });
        } else {
          shapes.push({
            kind: 'circle',
            sensor,
            oneWay,
            offset: [roundNum(cx), roundNum(cy)],
            radius: roundNum(Math.max(cw, ch) / 2),
          });
        }
      }
    }

    for (const edge of obj.components.EdgeCollider2D ?? []) {
      const off = (edge.m_Offset as Vec2Obj) ?? { x: 0, y: 0 };
      const rawPts = (edge.m_Points as Vec2Obj[] | undefined) ?? [];
      if (rawPts.length >= 2) {
        shapes.push({
          kind: 'edge',
          sensor: Boolean(edge.m_IsTrigger),
          oneWay: Boolean(edge.m_UsedByEffector) && oneWayEffector,
          offset: [0, 0],
          points: rawPts.map((p) => [roundNum((p.x + off.x) * sx), roundNum((p.y + off.y) * sy)]),
        });
      }
    }

    for (const poly of obj.components.PolygonCollider2D ?? []) {
      const off = (poly.m_Offset as Vec2Obj) ?? { x: 0, y: 0 };
      const paths = (poly.m_Points as { m_Paths?: Vec2Obj[][] } | undefined)?.m_Paths ?? [];
      const scaledPts: [number, number][] = [];
      for (const p of paths) {
        for (const v of p) {
          scaledPts.push([(v.x + off.x) * sx, (v.y + off.y) * sy]);
        }
      }
      if (scaledPts.length < 3) continue;

      const sensor = Boolean(poly.m_IsTrigger);
      const oneWay = Boolean(poly.m_UsedByEffector) && oneWayEffector;

      if (pickupKind) {
        // PowerUp sensors: replace dense concave polygons with a clean bounding AABB box sensor.
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        for (const [px, py] of scaledPts) {
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
        }
        shapes.push({
          kind: 'box',
          sensor: true,
          oneWay: false,
          offset: [roundNum((minX + maxX) / 2), roundNum((minY + maxY) / 2)],
          size: [roundNum(maxX - minX), roundNum(maxY - minY)],
        });
      } else {
        // Houses & solid polygons: convex CCW hull simplified to <= 8 vertices with edges >= 0.02.
        const hull = buildConvexHullCCW(scaledPts, 8, 0.02);
        shapes.push({
          kind: 'polygon',
          sensor,
          oneWay,
          offset: [0, 0],
          points: hull,
        });
      }
    }

    // Build SpriteMeta.
    let sprite: SpriteMeta | undefined;
    if (sr && sr.spriteName) {
      const sName = String(sr.spriteName);
      const sKey = trackSpriteName(sName);
      const sSize = (sr.spriteSize as [number, number] | undefined) ?? [1, 1];
      const piv = (sr.spritePivot as [number, number] | undefined) ?? [0.5, 0.5];
      const color = sr.m_Color as { r: number; g: number; b: number; a: number } | undefined;
      const isWhite = !color || (color.r >= 0.999 && color.g >= 0.999 && color.b >= 0.999);
      const alpha = color?.a ?? 1;

      sprite = {
        name: sName,
        key: sKey,
        w: roundNum(sSize[0] * absSx, 4),
        h: roundNum(sSize[1] * absSy, 4),
        pivot: [roundNum(piv[0], 4), roundNum(piv[1], 4)],
        order: Number(sr.m_SortingOrder ?? 0),
        flipX: Boolean(sr.m_FlipX) !== (sx < 0),
      };
      if (Boolean(sr.m_FlipY) !== (sy < 0)) sprite.flipY = true;
      if (sr.m_Enabled === false) sprite.enabled = false;
      if (!isWhite && color) sprite.color = rgbToHex(color.r, color.g, color.b);
      if (alpha < 0.999) sprite.alpha = roundNum(alpha, 4);
    }

    // Parent ID lookup (for chasing wave killzones, armAnimation overlays, shop options).
    const fatherRef = tr?.m_Father as RawRef | undefined;
    const parentGo = fatherRef && fatherRef.m_PathID !== 0 ? goByTransformPathId.get(fatherRef.m_PathID) : undefined;

    // Parallax scale from Parallaxing container parent Z.
    const parallaxScale =
      fatherRef && parallaxContainerZByTransformId.has(fatherRef.m_PathID)
        ? parallaxContainerZByTransformId.get(fatherRef.m_PathID)
        : undefined;

    const worldZ = computeWorldZ(obj);
    const hazard = obj.tag === 20000 && obj.layer !== 5 && hasCollider;

    const entity: Entity = {
      id: obj.id,
      kind,
      x: roundNum(w.x, 4),
      y: roundNum(w.y, 4),
      rotationDeg: roundNum(w.rotationDeg, 4),
      body,
      mass: rb ? Number(rb.m_Mass ?? 1) : 0,
      hazard,
      shapes,
    };

    if (sprite) entity.sprite = sprite;
    if (awr) entity.eventualMass = Number(awr.eventualMass ?? 1);
    if (obj.tag !== 0) entity.tag = obj.tag;
    if (obj.layer !== 0) entity.layer = obj.layer;
    if (worldZ !== 0) entity.z = worldZ;
    if (parentGo && (isKillZone || isShopUi || kind === 'armAnimation')) entity.parentId = parentGo.id;
    if (rb) {
      entity.gravityScale = Number(rb.m_GravityScale ?? 1);
      const lDrag = Number(rb.m_LinearDrag ?? 0);
      const aDrag = Number(rb.m_AngularDrag ?? 0.05);
      if (lDrag !== 0) entity.linearDrag = roundNum(lDrag, 4);
      if (aDrag !== 0.05 || obj.tag === 6) entity.angularDrag = roundNum(aDrag, 4);
      const cons = Number(rb.m_Constraints ?? 0);
      if (cons & 1) entity.freezeX = true;
      if (cons & 2) entity.freezeY = true;
      if (cons & 4) entity.freezeRotation = true;
    }
    if (isWaveBit) entity.isWaveBit = true;
    if (pickupKind) entity.pickupKind = pickupKind;
    if (isChasingWave) {
      const wxm = obj.components.waveXmotion?.[0];
      entity.chasingWave = {
        vx: 8,
        vyAmp: 0.5,
        animSpeed: roundNum(Number(wxm?.animSpeed ?? 0), 4),
      };
    }
    if (isKillZone) entity.killZone = true;
    if (parallaxScale !== undefined) entity.parallaxScale = parallaxScale;

    const ignoreComps = obj.components.ignoreCol ?? [];
    if (ignoreComps.length > 0) {
      const ignoreIds = ignoreComps
        .map((c) => (c.wave as RawRef | undefined)?.m_PathID ?? 0)
        .filter((id) => id > 0 && goById.has(id));
      if (ignoreIds.length > 0) entity.ignoreIds = ignoreIds;
    }

    const animComp = obj.components.Animator?.[0];
    if (animComp) {
      const ctrl = animComp.m_Controller as RawRef | undefined;
      if (ctrl) {
        const clipName = ANIMATOR_CONTROLLER_TO_CLIP[`${ctrl.m_FileID}:${ctrl.m_PathID}`];
        if (clipName) {
          entity.animClip = clipName;
          if (clipName === 'wave') {
            entity.animSpeed = roundNum(Number(obj.components.waveXmotion?.[0]?.animSpeed ?? 0), 4);
          } else if (clipName === 'jumpAnim') {
            entity.animSpeed = 0.2;
          } else {
            entity.animSpeed = 1;
          }
        }
      }
    }

    const shopOpt = obj.components.ShopOptionScript?.[0];
    if (shopOpt) {
      const optType = Number(shopOpt.type ?? 0) as 0 | 1 | 2 | 3;
      const stateNames = SHOP_OPTION_STATE_IMAGES[optType] ?? [];
      entity.shopOption = {
        type: optType,
        maxPurchases: Number(shopOpt.maxPurchases ?? 5),
        stateImages: stateNames.map((n) => sanitizeSpriteKey(n)),
      };
    }

    if (obj.tag === 6) {
      entity.playerSprites = playerSprites;
      entity.auraSprites = charAuraSprites;
    }

    if (Math.abs(sx - 1) > 1e-4 || Math.abs(sy - 1) > 1e-4) {
      entity.scaleX = roundNum(sx, 5);
      entity.scaleY = roundNum(sy, 5);
    }
    if (obj.name !== kind) entity.rawName = obj.name;
    if (isShopUi) entity.isShopUi = true;

    entities.push(entity);
  }

  // Sort waveControllers by x for readability.
  waveControllers.sort((a, b) => a.x - b.x);

  // Audio conversion (all 8 extracted WAVs -> .m4a + .ogg).
  const audioMap: Record<string, string> = {};
  for (const clip of AUDIO_FILES) {
    audioMap[clip.unityName] = clip.stem;
    if (options.skipAudio) continue;
    const srcWav = path.join(extractedDir, 'audio', clip.wav);
    if (!fs.existsSync(srcWav)) {
      throw new Error(`Missing extracted audio file: ${srcWav}`);
    }
    const dstM4a = path.join(audioOutDir, `${clip.stem}.m4a`);
    const dstOgg = path.join(audioOutDir, `${clip.stem}.ogg`);
    if (needsAudioEncode(srcWav, dstM4a, Boolean(options.forceAudio))) {
      encodeAudioFile(srcWav, dstM4a, clip.isMusic, 'm4a');
    }
    if (needsAudioEncode(srcWav, dstOgg, Boolean(options.forceAudio))) {
      encodeAudioFile(srcWav, dstOgg, clip.isMusic, 'ogg');
    }
  }

  // Art asset resolution: custom-art override > matched source PNG > placeholder PNG.
  const sourceAssetMap = indexSourceAssets(assetsDir);
  const manifest: Record<
    string,
    {
      name: string;
      key: string;
      source: 'custom' | 'matched' | 'placeholder';
      builtin?: boolean;
      width: number;
      height: number;
      pivot?: [number, number];
    }
  > = {};

  let matchedArt = 0;
  let customArt = 0;
  let placeholderArt = 0;

  const allArtNames = [...referencedSpriteNames, 'InputFieldBackground'].sort((a, b) => a.localeCompare(b));
  for (const rawName of allArtNames) {
    const key = sanitizeSpriteKey(rawName);
    const dstPng = path.join(artOutDir, `${key}.png`);
    const customPng = path.join(customArtDir, `${key}.png`);
    const matchedPng = sourceAssetMap.get(rawName);
    const isBuiltin = BUILTIN_SPRITES.has(rawName);

    let source: 'custom' | 'matched' | 'placeholder';
    let dims: { w: number; h: number };

    const targetMaxDim = LARGE_SPRITE_KEYS.has(key) ? maxLargeDim : maxDim;
    if (fs.existsSync(customPng)) {
      dims = await copyOrDownscalePng(customPng, dstPng, targetMaxDim);
      source = 'custom';
      customArt++;
    } else if (matchedPng) {
      dims = await copyOrDownscalePng(matchedPng, dstPng, targetMaxDim);
      source = 'matched';
      matchedArt++;
    } else {
      dims = await writePlaceholderPng(rawName, dstPng);
      source = 'placeholder';
      placeholderArt++;
    }

    manifest[key] = {
      name: rawName,
      key,
      source,
      ...(isBuiltin ? { builtin: true } : {}),
      width: dims.w,
      height: dims.h,
      ...(rawName === 'jump_stationary_000' ? { pivot: [0.5, 0.4063] } : {}),
    };
  }

  const levelData: LevelData = {
    gravity: roundNum(meta.gravity.y, 4),
    viewHalfHeight: roundNum(meta.orthographicSize, 6),
    waveControllers,
    entities,
    waveParams: {
      waveHeight: 5,
      waveWidth: 5,
      k: 10,
      baseHeight: -4.52,
      controllerSpeed: 10,
      levelLength: 1500,
      wrapX: -20,
    },
    layerCollisionMatrix: meta.layerCollisionMatrix,
    animations,
    audioMap,
    parallaxSmoothing,
    shopWiggle,
    spriteKeys,
  };

  const levelJsonPath = path.join(dataOutDir, 'level.json');
  const levelJsonContent = JSON.stringify(levelData);
  fs.writeFileSync(levelJsonPath, levelJsonContent);
  fs.writeFileSync(path.join(artOutDir, 'manifest.json'), JSON.stringify(manifest, null, 2));

  return {
    entities: entities.length,
    waveControllers: waveControllers.length,
    hazards: entities.filter((e) => e.hazard).length,
    wavebits: entities.filter((e) => e.kind === 'wavebit').length,
    coins: entities.filter((e) => e.kind === 'coin').length,
    matchedArt,
    customArt,
    placeholderArt,
    totalArtFiles: allArtNames.length,
    audioClips: AUDIO_FILES.length,
    levelJsonBytes: Buffer.byteLength(levelJsonContent, 'utf8'),
  };
}

// Run as CLI via `npm run convert` (`tsx tools/convert.ts`).
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const forceAudio = process.argv.includes('--force-audio');
  convert(DEFAULT_EXTRACTED_DIR, DEFAULT_ASSETS_DIR, { forceAudio })
    .then((summary) => {
      console.log('WaveWorld convert complete:', JSON.stringify(summary));
    })
    .catch((err) => {
      console.error('Convert failed:', err);
      process.exit(1);
    });
}
