import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Entity, LevelData } from '../src/data/types';

type Point = { x: number; y: number };

const ROOT = process.cwd();
const SRC_PATH = path.resolve(ROOT, 'public/data/level.json');
const OUT_PATH = path.resolve(ROOT, 'public/data/level2.json');

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function moveTo(ent: Entity, x: number, y: number): void {
  ent.x = round4(x);
  ent.y = round4(y);
}

function mustTake(list: Entity[], label: string): Entity {
  const ent = list.shift();
  if (!ent) {
    throw new Error(`Ran out of entities for group "${label}"`);
  }
  return ent;
}

function placeList(entities: Entity[], points: Point[], label: string): void {
  if (entities.length !== points.length) {
    throw new Error(
      `Count mismatch for "${label}": have ${entities.length} entities, ${points.length} slots`,
    );
  }
  for (let i = 0; i < entities.length; i += 1) {
    moveTo(entities[i], points[i].x, points[i].y);
  }
}

function sortById(a: Entity, b: Entity): number {
  return a.id - b.id;
}

function sortBySpriteWidthAsc(a: Entity, b: Entity): number {
  return (a.sprite?.w ?? 0) - (b.sprite?.w ?? 0) || a.id - b.id;
}

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(`Validation failed: ${msg}`);
}

function main(): void {
  const template = JSON.parse(readFileSync(SRC_PATH, 'utf8')) as LevelData;

  // Deep-clone so we never mutate template references.
  const level2: LevelData = JSON.parse(JSON.stringify(template)) as LevelData;
  level2.id = 'level2';
  level2.name = 'Volcanic Lagoon';
  level2.artBasePath = './art/level2';
  level2.themeBgColor = '#2B1B2E';

  const byId = new Map<number, Entity>();
  for (const ent of level2.entities) {
    byId.set(ent.id, ent);
  }

  // Record exact relative offsets for villager paired armAnimations before moving villagers.
  const armOffsets = new Map<number, { parentId: number; dx: number; dy: number }>();
  const arms = level2.entities.filter((e) => e.kind === 'armAnimation');
  for (const arm of arms) {
    assert(arm.parentId !== undefined, `armAnimation #${arm.id} missing parentId`);
    const parent = byId.get(arm.parentId!);
    assert(parent !== undefined, `armAnimation #${arm.id} parent #${arm.parentId} missing`);
    armOffsets.set(arm.id, {
      parentId: arm.parentId!,
      dx: arm.x - parent!.x,
      dy: arm.y - parent!.y,
    });
  }

  // Collect interactive entity groups (preserving every entity ID, shape, collider, and ignoreIds).
  const coins = level2.entities.filter((e) => e.pickupKind === 'coin').sort(sortById);
  const speeds = level2.entities.filter((e) => e.pickupKind === 'speed').sort(sortById);
  const jumps = level2.entities.filter((e) => e.pickupKind === 'jump').sort(sortById);
  const shields = level2.entities.filter((e) => e.pickupKind === 'shield').sort(sortById);
  const clouds = level2.entities.filter((e) => e.kind === 'cloud platform').sort(sortById);
  const chickens = level2.entities.filter((e) => e.kind === 'chicken').sort(sortById);
  const crates = level2.entities
    .filter((e) => e.kind === 'crate' || e.kind === 'CRATE')
    .sort(sortById);
  const barrels = level2.entities
    .filter((e) => e.kind === 'barrel' || e.kind === 'BARREL')
    .sort(sortById);
  const trees = level2.entities.filter((e) => e.kind === 'tree').sort(sortById);
  const toxics = level2.entities.filter((e) => e.kind === 'toxic cloud').sort(sortById);
  const anvils = level2.entities.filter((e) => e.kind === 'anvil').sort(sortById);
  const snorlaxes = level2.entities.filter((e) => e.kind === 'snorlax_asleep').sort(sortById);

  const spikeRocks = level2.entities
    .filter((e) => e.kind === 'spike rock')
    .sort(sortBySpriteWidthAsc); // 12 small first, 2 giant last
  const saws = level2.entities.filter((e) => e.kind === 'saw').sort(sortById);
  const sharks = level2.entities
    .filter((e) => e.kind === 'shark')
    .sort(sortBySpriteWidthAsc); // 5 small/mid first, 4 giant last
  const assassinRocks = level2.entities
    .filter((e) => e.kind === 'assasin rock')
    .sort(sortBySpriteWidthAsc); // 3 small first, 2 large last

  const house2Single = level2.entities.filter((e) => e.kind === 'house 2');
  const houseTallSingle = level2.entities.filter((e) => e.kind === 'houseTall');
  const house2Multi = level2.entities.filter((e) => e.kind === 'HOUSE2').sort(sortById);
  const houses = level2.entities
    .filter((e) => e.kind === 'house')
    .sort(sortBySpriteWidthAsc); // 4 standard first, 1 giant last

  // ---------------------------------------------------------------------------
  // Spawn Runway (x = -15..12): clean, scenic, zero lethal hazards, no clumping
  // ---------------------------------------------------------------------------
  const villagerPositions = new Map<number, Point>([
    [575, { x: -4.2, y: 2.34 }], // greenPerson (runway left)
    [109, { x: 4.8, y: 2.2716 }], // greenPurplePerson (runway right)
    [525, { x: 104.0, y: 2.2716 }], // purplePerson (Zone 1 village overlook)
    [209, { x: 268.0, y: 2.95 }], // orangePerson (Zone 2 lagoon overlook)
    [1156, { x: 696.0, y: 2.95 }], // orangePerson (Zone 4 finish celebration)
  ]);
  for (const [id, pt] of villagerPositions.entries()) {
    const v = byId.get(id);
    assert(v !== undefined, `villager #${id} missing`);
    moveTo(v!, pt.x, pt.y);
  }
  // Lock every paired armAnimation at its exact original relative offset (dx, dy).
  for (const arm of arms) {
    const off = armOffsets.get(arm.id)!;
    const parent = byId.get(off.parentId)!;
    moveTo(arm, parent.x + off.dx, parent.y + off.dy);
  }

  // Keep player spawn untouched (-15.008) and giant finish landmark joel (#1383) at 741.
  const joels = level2.entities.filter((e) => e.kind === 'joel').sort(sortBySpriteWidthAsc);
  placeList(
    joels,
    [
      { x: 112.0, y: 3.3 }, // small joel prop at end of Zone 1
      { x: 741.0, y: 13.7 }, // giant volcanic lagoon finish landmark
    ],
    'joel',
  );

  // ---------------------------------------------------------------------------
  // Cloud Platforms (10) — vertical bypasses & Zone 2 escalating chain
  // ---------------------------------------------------------------------------
  placeList(
    clouds,
    [
      // Zone 1: 2 accessible low cloud platforms above spaced obsidian spike vents
      { x: 46.0, y: 8.0 },
      { x: 82.0, y: 9.5 },
      // Zone 2: escalating 4-platform one-way tropical cloud chain (8.4 -> 10.8 -> 12.8 -> 10.0)
      { x: 134.0, y: 8.4 },
      { x: 150.0, y: 10.8 },
      { x: 166.0, y: 12.8 },
      { x: 184.0, y: 10.0 },
      // Zone 3: Snorlax bypass right above/before snorlax_asleep (x=325) + reef platform
      { x: 316.0, y: 11.2 },
      { x: 412.0, y: 9.6 },
      // Zone 4: Caldera gauntlet bypass platforms
      { x: 528.0, y: 9.8 },
      { x: 606.0, y: 10.8 },
    ],
    'cloud platform',
  );

  // ---------------------------------------------------------------------------
  // Power-ups: 6 speed, 3 jump, 4 shield
  // ---------------------------------------------------------------------------
  placeList(
    speeds,
    [
      { x: 22.0, y: 4.5 }, // Zone 1 early Speed charm
      { x: 122.0, y: 4.6 }, // Zone 2 lagoon entry
      { x: 362.0, y: 4.6 }, // Zone 3 reef sprint
      { x: 476.0, y: 4.8 }, // Zone 4 entry
      { x: 566.0, y: 5.0 }, // Zone 4 mid
      { x: 648.0, y: 5.0 }, // Zone 4 final push
    ],
    'speed',
  );

  placeList(
    jumps,
    [
      { x: 76.0, y: 5.5 }, // Zone 1 Jump totem (launches toward cloud 2!)
      { x: 292.0, y: 4.8 }, // Zone 3 Jump totem right before Snorlax!
      { x: 518.0, y: 5.2 }, // Zone 4 Jump totem before gauntlet cloud
    ],
    'jump',
  );

  placeList(
    shields,
    [
      { x: 168.0, y: 5.4 }, // Zone 2 Shield orb
      { x: 392.0, y: 5.2 }, // Zone 3 Shield orb
      { x: 496.0, y: 5.2 }, // Zone 4 alternating Shield orb
      { x: 612.0, y: 13.0 }, // Zone 4 high cloud Shield orb reward
    ],
    'shield',
  );

  // ---------------------------------------------------------------------------
  // Falling Houses (15, spaced >= 32 u apart) + snorlax_asleep + anvil
  // ---------------------------------------------------------------------------
  const houseSlots: Array<{ ent: Entity; x: number; y: number }> = [
    // Zone 2: bamboo tiki huts under/around cloud chain (>= 34 u apart)
    { ent: mustTake(house2Single, 'house 2'), x: 138.0, y: 3.8 },
    { ent: mustTake(houseTallSingle, 'houseTall'), x: 176.0, y: 8.6 },
    { ent: mustTake(house2Multi, 'HOUSE2'), x: 212.0, y: 4.2 },
    { ent: mustTake(house2Multi, 'HOUSE2'), x: 248.0, y: 4.8 },
    // Zone 3: spaced around snorlax_asleep at x=325
    { ent: mustTake(house2Multi, 'HOUSE2'), x: 282.0, y: 4.4 },
    { ent: mustTake(house2Multi, 'HOUSE2'), x: 362.0, y: 4.5 },
    { ent: mustTake(houses, 'house'), x: 398.0, y: 8.6 },
    { ent: mustTake(houses, 'house'), x: 434.0, y: 8.6 },
    // Zone 4: Caldera falling watchtowers (>= 36 u apart)
    { ent: mustTake(house2Multi, 'HOUSE2'), x: 472.0, y: 13.5 },
    { ent: mustTake(house2Multi, 'HOUSE2'), x: 508.0, y: 13.0 },
    { ent: mustTake(houses, 'house'), x: 544.0, y: 8.8 },
    { ent: mustTake(house2Multi, 'HOUSE2'), x: 580.0, y: 15.0 },
    { ent: mustTake(houses, 'house'), x: 618.0, y: 8.8 },
    { ent: mustTake(house2Multi, 'HOUSE2'), x: 656.0, y: 14.2 },
    { ent: mustTake(houses, 'house'), x: 692.0, y: 10.6 }, // grand temple before joel
  ];
  for (const slot of houseSlots) {
    moveTo(slot.ent, slot.x, slot.y);
  }
  assert(
    house2Single.length === 0 &&
      houseTallSingle.length === 0 &&
      house2Multi.length === 0 &&
      houses.length === 0,
    'unplaced house entities remain',
  );

  // Slumbering Magma Golem in Zone 3 with clear bypass cloud at (316, 11.2)
  placeList(snorlaxes, [{ x: 325.0, y: 8.8 }], 'snorlax_asleep');

  // Heavy anvil drop in Zone 4 finale
  placeList(anvils, [{ x: 558.0, y: 16.5 }], 'anvil');

  // ---------------------------------------------------------------------------
  // Hazards (40: 14 spike rocks, 12 saws, 9 sharks, 5 assasin rocks)
  // ---------------------------------------------------------------------------
  placeList(
    spikeRocks,
    [
      // Small obsidian spike vents (12)
      // Zone 1: 2 spaced vents (38 u apart, >= 22 u rule) under clouds C0 & C1
      { x: 46.0, y: 2.3 },
      { x: 84.0, y: 2.3 },
      // Zone 2: 4 spaced vents
      { x: 144.0, y: 2.3 },
      { x: 196.0, y: 2.3 },
      { x: 224.0, y: 2.3 },
      { x: 258.0, y: 2.3 },
      // Zone 3: 3 vents
      { x: 308.0, y: 2.3 },
      { x: 372.0, y: 2.3 },
      { x: 418.0, y: 2.3 },
      // Zone 4: 3 vents
      { x: 486.0, y: 2.3 },
      { x: 536.0, y: 2.3 },
      { x: 594.0, y: 2.3 },
      // Giant falling obsidian spikes (2) — Zone 3 & Zone 4 spectacle
      { x: 438.0, y: 26.0 },
      { x: 634.0, y: 26.5 },
    ],
    'spike rock',
  );

  placeList(
    saws,
    [
      // Zone 1 (1 spinning tiki buzzsaw)
      { x: 64.0, y: 2.1 },
      // Zone 2 (4)
      { x: 158.0, y: 2.2 },
      { x: 186.0, y: 2.2 },
      { x: 236.0, y: 2.1 },
      { x: 266.0, y: 2.1 },
      // Zone 3 (3)
      { x: 342.0, y: 2.1 },
      { x: 408.0, y: 2.1 },
      { x: 456.0, y: 2.1 },
      // Zone 4 (4)
      { x: 498.0, y: 2.1 },
      { x: 548.0, y: 2.1 },
      { x: 622.0, y: 2.1 },
      { x: 668.0, y: 2.1 },
    ],
    'saw',
  );

  placeList(
    sharks,
    [
      // Small/mid hammerhead sharks (5)
      { x: 98.0, y: 14.5 }, // Zone 1 overhead leap preview
      { x: 172.0, y: 2.5 }, // Zone 2 near Shield orb
      { x: 242.0, y: 11.5 }, // Zone 2 aerial shark
      { x: 298.0, y: 2.4 }, // Zone 3 reef entry
      { x: 348.0, y: 2.4 }, // Zone 3 post-Snorlax
      // Giant hammerhead sharks (4) — dramatic reef & caldera threats
      { x: 382.0, y: 14.8 }, // Zone 3
      { x: 448.0, y: 15.2 }, // Zone 3 finale
      { x: 572.0, y: 15.6 }, // Zone 4
      { x: 646.0, y: 15.2 }, // Zone 4
    ],
    'shark',
  );

  placeList(
    assassinRocks,
    [
      // Small (3)
      { x: 204.0, y: 2.2 }, // Zone 2
      { x: 355.0, y: 2.2 }, // Zone 3
      { x: 514.0, y: 10.5 }, // Zone 4 drop
      // Large heavy mass=25 (2)
      { x: 426.0, y: 15.8 }, // Zone 3
      { x: 676.0, y: 15.6 }, // Zone 4
    ],
    'assasin rock',
  );

  // ---------------------------------------------------------------------------
  // Bowling props: 10 crates, 6 barrels, 7 palm trees, 3 toxic clouds, 72 parrots
  // ---------------------------------------------------------------------------
  placeList(
    crates,
    [
      // Zone 1 bowling pyramid
      { x: 32.0, y: 2.2 },
      { x: 34.4, y: 2.2 },
      { x: 33.2, y: 4.3 },
      // Zone 2
      { x: 154.0, y: 2.2 },
      { x: 156.2, y: 2.2 },
      // Zone 3
      { x: 338.0, y: 2.2 },
      { x: 340.2, y: 2.2 },
      { x: 390.0, y: 2.2 },
      // Zone 4
      { x: 500.0, y: 2.2 },
      { x: 560.0, y: 2.2 },
    ],
    'crate/CRATE',
  );

  placeList(
    barrels,
    [
      // Zone 1 rum barrel pair
      { x: 68.0, y: 2.3 },
      { x: 70.6, y: 2.3 },
      // Zone 2
      { x: 218.0, y: 2.3 },
      { x: 220.6, y: 2.3 },
      // Zone 3
      { x: 404.0, y: 2.3 },
      // Zone 4
      { x: 628.0, y: 2.3 },
    ],
    'barrel/BARREL',
  );

  placeList(
    trees,
    [
      // Zone 1 palms
      { x: 58.0, y: 4.9 },
      { x: 96.0, y: 4.9 },
      // Zone 2 palm
      { x: 228.0, y: 4.9 },
      // Zone 3 jungle reef
      { x: 310.0, y: 4.9 },
      { x: 386.0, y: 5.0 },
      { x: 444.0, y: 5.1 },
      // Zone 4 volcanic palm
      { x: 602.0, y: 5.0 },
    ],
    'tree',
  );

  placeList(
    toxics,
    [
      { x: 24.0, y: 1.6 }, // Zone 1 vent steam
      { x: 328.0, y: 1.8 }, // Zone 3 sulfur fume near Magma Golem
      { x: 540.0, y: 1.7 }, // Zone 4 caldera plume
    ],
    'toxic cloud',
  );

  // 72 chickens (parrots) arranged in playful bowling clusters across all 4 zones
  const chickenPoints: Point[] = [];
  const addFlock = (startX: number, count: number, stepX: number, stackedIdx: number[] = []) => {
    for (let i = 0; i < count; i += 1) {
      const isStacked = stackedIdx.includes(i);
      const x = isStacked ? startX + (i - 0.5) * stepX * 0.5 : startX + i * stepX;
      const y = isStacked ? 4.35 : 2.15 + (i % 2) * 0.25;
      chickenPoints.push({ x, y });
    }
  };
  // Zone 1: 18 parrots (3 fun bowling alleys)
  addFlock(26.0, 5, 1.5, [2]);
  addFlock(52.0, 6, 1.4, [3]);
  addFlock(89.0, 7, 1.4, [2, 5]);
  // Zone 2: 18 parrots
  addFlock(126.0, 6, 1.4, [2]);
  addFlock(160.0, 5, 1.5, [2]);
  addFlock(206.0, 7, 1.4, [3, 5]);
  // Zone 3: 18 parrots
  addFlock(284.0, 6, 1.4, [2]);
  addFlock(344.0, 6, 1.5, [3]);
  addFlock(414.0, 6, 1.4, [2]);
  // Zone 4: 18 parrots
  addFlock(480.0, 6, 1.4, [2]);
  addFlock(546.0, 6, 1.4, [3]);
  addFlock(616.0, 6, 1.5, [2]);
  assert(chickenPoints.length === 72, `expected 72 chicken points, got ${chickenPoints.length}`);
  placeList(chickens, chickenPoints, 'chicken');

  // ---------------------------------------------------------------------------
  // Coins (69 total: 49 at y <= 9.5 u = 71% for rich Run-1 coin feel!)
  // ---------------------------------------------------------------------------
  const coinPoints: Point[] = [
    // Zone 1 (22 coins, ALL low y = 3.4..6.8)
    // Arc 1: sweeping right across Speed charm
    { x: 15.0, y: 3.5 },
    { x: 18.0, y: 4.1 },
    { x: 21.0, y: 4.7 },
    { x: 24.5, y: 4.7 },
    { x: 27.5, y: 4.1 },
    { x: 30.5, y: 3.5 },
    // Arc 2: over obsidian spike vent #1 / inviting jump toward Cloud 1
    { x: 40.0, y: 4.8 },
    { x: 43.0, y: 5.9 },
    { x: 46.0, y: 6.6 },
    { x: 49.0, y: 5.9 },
    { x: 52.0, y: 4.8 },
    // Arc 3: tiki village run into Jump totem (x=76)
    { x: 60.0, y: 3.6 },
    { x: 63.5, y: 4.6 },
    { x: 67.0, y: 5.2 },
    { x: 71.0, y: 5.8 },
    { x: 74.5, y: 6.4 },
    // Arc 4: smooth post-cloud sweeping arc
    { x: 89.0, y: 3.6 },
    { x: 92.5, y: 4.4 },
    { x: 96.0, y: 5.2 },
    { x: 100.0, y: 5.2 },
    { x: 104.0, y: 4.4 },
    { x: 108.0, y: 3.6 },

    // Zone 2 (18 coins: 10 low lagoon coins + 8 golden sun-idol coins lining cloud chain!)
    // Low line
    { x: 124.0, y: 3.8 },
    { x: 129.0, y: 4.6 },
    { x: 140.0, y: 4.2 },
    { x: 155.0, y: 4.4 },
    { x: 192.0, y: 4.0 },
    { x: 200.0, y: 5.0 },
    { x: 214.0, y: 4.4 },
    { x: 228.0, y: 5.4 },
    { x: 244.0, y: 4.2 },
    { x: 256.0, y: 4.6 },
    // Cloud chain reward line (C2: 134,8.4 -> C3: 150,10.8 -> C4: 166,12.8 -> C5: 184,10.0)
    { x: 132.0, y: 9.8 },
    { x: 136.0, y: 9.8 },
    { x: 148.0, y: 12.2 },
    { x: 152.0, y: 12.2 },
    { x: 164.0, y: 14.2 },
    { x: 168.0, y: 14.2 },
    { x: 182.0, y: 11.4 },
    { x: 186.0, y: 11.4 },

    // Zone 3 (16 coins: 10 low + 6 elevated bypass rewards)
    // Low line
    { x: 280.0, y: 3.8 },
    { x: 285.0, y: 4.6 },
    { x: 300.0, y: 4.8 },
    { x: 344.0, y: 3.8 },
    { x: 352.0, y: 4.6 },
    { x: 366.0, y: 4.2 },
    { x: 378.0, y: 5.0 },
    { x: 404.0, y: 4.4 },
    { x: 422.0, y: 4.8 },
    { x: 446.0, y: 4.2 },
    // High line (Snorlax bypass C6 + Reef cloud C7)
    { x: 312.0, y: 12.8 },
    { x: 316.0, y: 13.4 },
    { x: 320.0, y: 13.4 },
    { x: 326.0, y: 13.0 },
    { x: 410.0, y: 11.4 },
    { x: 414.0, y: 11.4 },

    // Zone 4 (13 coins: 7 low + 6 high gauntlet rewards)
    // Low line
    { x: 478.0, y: 4.0 },
    { x: 490.0, y: 4.8 },
    { x: 504.0, y: 4.4 },
    { x: 522.0, y: 5.0 },
    { x: 554.0, y: 4.6 },
    { x: 588.0, y: 4.4 },
    { x: 618.0, y: 4.6 },
    // High line (C8 + C9 + temple finale)
    { x: 526.0, y: 11.6 },
    { x: 530.0, y: 11.6 },
    { x: 604.0, y: 12.6 },
    { x: 608.0, y: 12.6 },
    { x: 656.0, y: 11.8 },
    { x: 672.0, y: 12.0 },
  ];
  assert(coinPoints.length === 69, `expected 69 coins, got ${coinPoints.length}`);
  placeList(coins, coinPoints, 'coin');

  // ---------------------------------------------------------------------------
  // Validation invariants
  // ---------------------------------------------------------------------------
  const count = (fn: (e: Entity) => boolean) => level2.entities.filter(fn).length;
  const counts = {
    wavebits: count((e) => Boolean(e.isWaveBit)),
    waveControllers: level2.waveControllers.length,
    coins: count((e) => e.pickupKind === 'coin'),
    hazards: count((e) => e.hazard),
    clouds: count((e) => e.kind === 'cloud platform'),
    chickens: count((e) => e.kind === 'chicken'),
    houses: count((e) => ['house', 'houseTall', 'house 2', 'HOUSE2'].includes(e.kind)),
    snorlax: count((e) => e.kind === 'snorlax_asleep'),
    speed: count((e) => e.pickupKind === 'speed'),
    jump: count((e) => e.pickupKind === 'jump'),
    shield: count((e) => e.pickupKind === 'shield'),
    crates: count((e) => e.kind === 'crate' || e.kind === 'CRATE'),
    barrels: count((e) => e.kind === 'barrel' || e.kind === 'BARREL'),
    trees: count((e) => e.kind === 'tree'),
    toxics: count((e) => e.kind === 'toxic cloud'),
    anvils: count((e) => e.kind === 'anvil'),
    villagers: count((e) =>
      ['greenPerson', 'greenPurplePerson', 'purplePerson', 'orangePerson'].includes(e.kind),
    ),
    arms: count((e) => e.kind === 'armAnimation'),
    joels: count((e) => e.kind === 'joel'),
  };

  assert(counts.wavebits === 960, `wavebits=${counts.wavebits}`);
  assert(counts.waveControllers === 91, `waveControllers=${counts.waveControllers}`);
  assert(counts.coins === 69, `coins=${counts.coins}`);
  assert(counts.hazards === 40, `hazards=${counts.hazards}`);
  assert(counts.clouds === 10, `clouds=${counts.clouds}`);
  assert(counts.chickens === 72, `chickens=${counts.chickens}`);
  assert(counts.houses === 15, `houses=${counts.houses}`);
  assert(counts.snorlax === 1, `snorlax=${counts.snorlax}`);
  assert(counts.speed === 6, `speed=${counts.speed}`);
  assert(counts.jump === 3, `jump=${counts.jump}`);
  assert(counts.shield === 4, `shield=${counts.shield}`);
  assert(counts.crates === 10, `crates=${counts.crates}`);
  assert(counts.barrels === 6, `barrels=${counts.barrels}`);
  assert(counts.trees === 7, `trees=${counts.trees}`);
  assert(counts.toxics === 3, `toxics=${counts.toxics}`);
  assert(counts.anvils === 1, `anvils=${counts.anvils}`);
  assert(counts.villagers === 5, `villagers=${counts.villagers}`);
  assert(counts.arms === 5, `arms=${counts.arms}`);
  assert(counts.joels === 2, `joels=${counts.joels}`);

  // Spawn runway free of lethal hazards
  const spawnHazards = level2.entities.filter((e) => e.hazard && e.x >= -20 && e.x <= 12);
  assert(spawnHazards.length === 0, `spawn hazards found: ${spawnHazards.map((h) => h.id)}`);

  // Low coin reachability rule (>= 38 of 69 coins at y <= 9.5 u)
  const lowCoins = coins.filter((c) => c.y <= 9.5).length;
  assert(lowCoins >= 38, `lowCoins=${lowCoins} < 38`);

  // Houses spaced >= 32 u apart
  const sortedHouses = level2.entities
    .filter((e) => ['house', 'houseTall', 'house 2', 'HOUSE2'].includes(e.kind))
    .sort((a, b) => a.x - b.x);
  for (let i = 1; i < sortedHouses.length; i += 1) {
    const gap = sortedHouses[i].x - sortedHouses[i - 1].x;
    assert(gap >= 32, `house gap ${gap.toFixed(2)} u between #${sortedHouses[i - 1].id} and #${sortedHouses[i].id}`);
  }

  // Exact armAnimation offsets
  for (const arm of arms) {
    const off = armOffsets.get(arm.id)!;
    const parent = byId.get(off.parentId)!;
    assert(Math.abs(arm.x - parent.x - off.dx) < 1e-3, `arm #${arm.id} dx drifted`);
    assert(Math.abs(arm.y - parent.y - off.dy) < 1e-3, `arm #${arm.id} dy drifted`);
  }

  // Verify all ignoreIds point to valid existing entity IDs
  for (const ent of level2.entities) {
    if (!ent.ignoreIds) continue;
    for (const targetId of ent.ignoreIds) {
      assert(byId.has(targetId), `entity #${ent.id} ignoreIds references missing #${targetId}`);
    }
  }

  // Verify all non-shop sprite keys exist in public/art/level2/manifest.json
  const l2Manifest = JSON.parse(
    readFileSync(path.resolve(ROOT, 'public/art/level2/manifest.json'), 'utf8'),
  ) as Record<string, string>;
  const usedKeys = new Set<string>();
  for (const ent of level2.entities) {
    if (ent.isShopUi) continue;
    if (ent.sprite?.key) usedKeys.add(ent.sprite.key);
    if (ent.playerSprites) {
      if (ent.playerSprites.jump) usedKeys.add(ent.playerSprites.jump);
      if (ent.playerSprites.falling) usedKeys.add(ent.playerSprites.falling);
      if (ent.playerSprites.return) usedKeys.add(ent.playerSprites.return);
    }
    if (ent.auraSprites) {
      for (const a of ent.auraSprites) {
        if (a.sprite.key) usedKeys.add(a.sprite.key);
      }
    }
  }
  if (level2.animations) {
    for (const clip of Object.values(level2.animations)) {
      for (const frame of clip.frames) {
        if (frame.sprite) usedKeys.add(frame.sprite);
      }
    }
  }
  const missingKeys = [...usedKeys].filter((k) => !l2Manifest[k]);
  assert(missingKeys.length === 0, `missing level2 manifest keys: ${missingKeys.join(', ')}`);

  writeFileSync(OUT_PATH, `${JSON.stringify(level2)}\n`, 'utf8');

  console.log(`Generated ${OUT_PATH}`);
  console.log('Counts:', JSON.stringify(counts));
  console.log(
    `Coins: ${coins.length} total | ${lowCoins} at y <= 9.5 u (${((lowCoins / coins.length) * 100).toFixed(1)}%)`,
  );
  console.log(`Sprite keys verified: ${usedKeys.size} / ${Object.keys(l2Manifest).length}`);
  console.log(
    `Min house X spacing: ${Math.min(...sortedHouses.slice(1).map((h, i) => h.x - sortedHouses[i].x)).toFixed(2)} u`,
  );
}

main();
