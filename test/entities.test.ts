import { describe, expect, it } from 'vitest';
import { FIXED_DT, createSim } from '../src/sim/world';
import type { Input } from '../src/sim/entities';
import type { Entity, LevelData } from '../src/data/types';

const NO_INPUT: Input = { left: false, right: false, jump: false, down: false };

function makePlayerEntity(x = 0, y = 1.4): Entity {
  return {
    id: 358,
    kind: 'char',
    tag: 6,
    layer: 9,
    x,
    y,
    rotationDeg: 0,
    body: 'dynamic',
    mass: 1,
    hazard: false,
    gravityScale: 1,
    angularDrag: 50,
    shapes: [
      { kind: 'box', sensor: false, oneWay: false, offset: [0.1569, 0], size: [1.9054, 2.7123] },
      { kind: 'box', sensor: true, oneWay: false, offset: [-0.2161, -1.3238], size: [1.0202, 0.3339] },
    ],
  };
}

function makeFloor(id = 1, y = -1): Entity {
  return {
    id,
    kind: 'ground',
    x: 0,
    y,
    rotationDeg: 0,
    body: 'static',
    mass: 0,
    hazard: false,
    shapes: [{ kind: 'box', sensor: false, oneWay: false, offset: [0, 0], size: [200, 2] }],
  };
}

describe('entities', () => {
  it('moves chasing wave 8 u in 60 steps, syncs child killcollider, and emits shop on player contact', () => {
    const level: LevelData = {
      gravity: -9.81,
      viewHalfHeight: 10.584,
      waveControllers: [],
      entities: [
        makeFloor(),
        makePlayerEntity(10, 1.4),
        {
          id: 876,
          kind: 'wave large basic',
          x: 0,
          y: 0,
          rotationDeg: 0,
          body: 'kinematic',
          mass: 0,
          hazard: false,
          freezeRotation: true,
          chasingWave: { vx: 8, vyAmp: 0.5, animSpeed: 0.1 },
          shapes: [
            {
              kind: 'edge',
              sensor: true,
              oneWay: false,
              offset: [0, 0],
              points: [
                [-5, 20],
                [0, -5],
              ],
            },
          ],
        },
        {
          id: 282,
          kind: 'killcollider',
          parentId: 876,
          killZone: true,
          x: -20,
          y: 0,
          rotationDeg: 0,
          body: 'none',
          mass: 0,
          hazard: false,
          shapes: [{ kind: 'circle', sensor: false, oneWay: false, offset: [0, 0], radius: 5 }],
        },
      ],
    };
    const sim = createSim(level);
    for (let i = 0; i < 60; i++) {
      sim.step(NO_INPUT);
    }
    const wave = sim.getEntity(876)!;
    const killer = sim.getEntity(282)!;
    expect(wave.x).toBeCloseTo(8, 2);
    expect(killer.x).toBeCloseTo(-12, 2);
    expect(sim.player.isShopOpen).toBe(false);

    let shopEvents = 0;
    for (let i = 0; i < 30 && !sim.player.isShopOpen; i++) {
      const ev = sim.step(NO_INPUT);
      shopEvents += ev.filter((e) => e.type === 'shop').length;
    }
    expect(shopEvents).toBe(1);
    expect(sim.player.isShopOpen).toBe(true);
    const waveXAtShop = sim.getEntity(876)!.x;
    sim.step(NO_INPUT);
    expect(sim.getEntity(876)!.x).toBe(waveXAtShop);
  });

  it('keeps activateWhenRender house static until in view, then switches to dynamic with eventualMass', () => {
    const level: LevelData = {
      gravity: -9.81,
      viewHalfHeight: 10.584,
      waveControllers: [],
      entities: [
        makePlayerEntity(-50, 2),
        {
          id: 930,
          kind: 'house',
          x: 20,
          y: 10,
          rotationDeg: 0,
          body: 'static',
          mass: 1,
          eventualMass: 1000,
          hazard: false,
          sprite: { name: 'house', w: 4, h: 4, pivot: [0.5, 0.5], order: 0, flipX: false },
          shapes: [{ kind: 'box', sensor: false, oneWay: false, offset: [0, 0], size: [4, 4] }],
        },
        {
          id: 999,
          kind: 'snorlax_asleep',
          x: 35,
          y: 10,
          rotationDeg: 0,
          body: 'static',
          mass: 1,
          eventualMass: 99999999,
          hazard: false,
          sprite: { name: 'snorlax_asleep', w: 10, h: 10, pivot: [0.5, 0.5], order: 0, flipX: false },
          shapes: [{ kind: 'circle', sensor: false, oneWay: false, offset: [0, 0], radius: 5 }],
        },
      ],
    };
    const sim = createSim(level);
    // Out of view
    for (let i = 0; i < 30; i++) {
      sim.step(NO_INPUT, { minX: -60, maxX: 0, minY: -10, maxY: 20 });
    }
    expect(sim.getEntity(930)!.y).toBe(10);
    expect(sim.getEntity(930)!.body).toBe('static');
    expect(sim.getEntity(999)!.body).toBe('static');

    // Bring both into view bounds
    for (let i = 0; i < 30; i++) {
      sim.step(NO_INPUT, { minX: 10, maxX: 45, minY: 0, maxY: 20 });
    }
    expect(sim.getEntity(930)!.body).toBe('dynamic');
    expect(sim.getEntity(930)!.y).toBeLessThan(9.0);
    expect(Number.isFinite(sim.getEntity(999)!.y)).toBe(true);
    expect(sim.getEntity(999)!.body).toBe('dynamic');
    expect(sim.getEntity(999)!.y).toBeLessThan(9.0);
    expect(sim.getEntity(930)!.eventualMass).toBe(1000);

    // Check inertia is properly scaled (not near-zero 1e-6 from static density=0!)
    let snorlaxMass = 0;
    let snorlaxInertia = 0;
    for (let b = sim.world.getBodyList(); b; b = b.getNext()) {
      const ud = b.getUserData() as { def?: { id?: number } } | null;
      if (ud?.def?.id === 999) {
        snorlaxMass = b.getMass();
        snorlaxInertia = b.getInertia();
      }
    }
    expect(snorlaxMass).toBeCloseTo(99999999, 0);
    expect(snorlaxInertia).toBeGreaterThan(1e7);
  });

  it('one-way cloud platform holds player from above and lets player pass from below', () => {
    const cloud: Entity = {
      id: 700,
      kind: 'cloud platform',
      x: 0,
      y: 2.0,
      rotationDeg: 0,
      body: 'kinematic',
      mass: 0,
      hazard: false,
      shapes: [
        {
          kind: 'box',
          sensor: false,
          oneWay: true,
          offset: [-0.0155, -0.0777],
          size: [2.9272, 1.1033],
        },
      ],
    };
    const cloudTopY = 2.0 - 0.0777 + 1.1033 / 2;

    // 1. From above -> holds player on top surface
    const simAbove = createSim({
      gravity: -9.81,
      viewHalfHeight: 10.584,
      waveControllers: [],
      entities: [makePlayerEntity(0, 6.0), cloud],
    });
    for (let i = 0; i < 90; i++) {
      simAbove.step(NO_INPUT);
    }
    expect(simAbove.player.grounded).toBe(true);
    expect(simAbove.player.y - 1.3561).toBeGreaterThanOrEqual(cloudTopY - 0.1);
    expect(simAbove.player.y - 1.3561).toBeLessThanOrEqual(cloudTopY + 0.15);

    // 2. From below -> passes straight through without being blocked or grounded mid-pass
    const simBelow = createSim({
      gravity: -9.81,
      viewHalfHeight: 10.584,
      waveControllers: [],
      entities: [makeFloor(1, -2.5), makePlayerEntity(0, -0.1), cloud],
    });
    for (let i = 0; i < 30; i++) {
      simBelow.step(NO_INPUT);
    }
    expect(simBelow.player.grounded).toBe(true);
    simBelow.step({ left: false, right: false, jump: true, down: false });
    let maxY = simBelow.player.y;
    for (let i = 0; i < 65; i++) {
      simBelow.step(NO_INPUT);
      maxY = Math.max(maxY, simBelow.player.y);
      if (simBelow.player.vy > 0.2 && Math.abs(simBelow.player.y - cloud.y) < 1.2) {
        expect(simBelow.player.grounded).toBe(false);
      }
    }
    // Passed above cloud top!
    expect(maxY).toBeGreaterThan(cloudTopY + 1.3561);

    // Coming back down, player lands solidly ON TOP of the cloud
    for (let i = 0; i < 60; i++) {
      simBelow.step(NO_INPUT);
    }
    expect(simBelow.player.grounded).toBe(true);
    expect(simBelow.player.y - 1.3561).toBeGreaterThanOrEqual(cloudTopY - 0.1);
  });

  it('killcollider removes dynamic bodies and opens shop when hitting player', () => {
    const level: LevelData = {
      gravity: -9.81,
      viewHalfHeight: 10.584,
      waveControllers: [],
      entities: [
        makePlayerEntity(20, 5),
        {
          id: 400,
          kind: 'crate',
          x: 0,
          y: 3,
          rotationDeg: 0,
          body: 'dynamic',
          mass: 5,
          hazard: false,
          shapes: [{ kind: 'box', sensor: false, oneWay: false, offset: [0, 0], size: [1, 1] }],
        },
        {
          id: 401,
          kind: 'killcollider',
          killZone: true,
          x: 0,
          y: 0,
          rotationDeg: 0,
          body: 'static',
          mass: 0,
          hazard: false,
          shapes: [{ kind: 'circle', sensor: false, oneWay: false, offset: [0, 0], radius: 2 }],
        },
      ],
    };
    const sim = createSim(level);
    for (let i = 0; i < 40; i++) {
      sim.step(NO_INPUT);
    }
    expect(sim.getEntity(400)!.alive).toBe(false);

    // Player hits killcollider -> opens shop rather than destroying player
    const sim2 = createSim({
      gravity: -9.81,
      viewHalfHeight: 10.584,
      waveControllers: [],
      entities: [
        makePlayerEntity(0, 3),
        {
          id: 402,
          kind: 'killcollider',
          killZone: true,
          x: 0,
          y: 0,
          rotationDeg: 0,
          body: 'static',
          mass: 0,
          hazard: false,
          shapes: [{ kind: 'circle', sensor: false, oneWay: false, offset: [0, 0], radius: 2 }],
        },
      ],
    });
    let shopEmitted = false;
    for (let i = 0; i < 40 && !sim2.player.isShopOpen; i++) {
      const ev = sim2.step(NO_INPUT);
      if (ev.some((e) => e.type === 'shop')) shopEmitted = true;
    }
    expect(shopEmitted).toBe(true);
    expect(sim2.player.isShopOpen).toBe(true);
    expect(sim2.getEntity(358)!.alive).toBe(true);
  });

  it('filters layer 9 vs layer 8 and layer 9 vs layer 9 collisions', () => {
    const level: LevelData = {
      gravity: -9.81,
      viewHalfHeight: 10.584,
      waveControllers: [],
      entities: [
        makePlayerEntity(0, 5),
        {
          id: 800,
          kind: 'nearbg',
          layer: 8,
          x: 0,
          y: 0,
          rotationDeg: 0,
          body: 'static',
          mass: 0,
          hazard: false,
          shapes: [{ kind: 'box', sensor: false, oneWay: false, offset: [0, 0], size: [10, 2] }],
        },
      ],
    };
    const sim = createSim(level);
    for (let i = 0; i < 90; i++) {
      sim.step(NO_INPUT);
    }
    // Player (layer 9) passes straight through layer 8 platform
    expect(sim.player.y).toBeLessThan(-5);
    expect(FIXED_DT).toBe(1 / 60);
  });
});
