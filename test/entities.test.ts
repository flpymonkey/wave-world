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
  it('moves chasing wave from ~6.8 u/s start ramp, syncs child killcollider, and emits shop on player contact', () => {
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
    expect(wave.x).toBeGreaterThan(6.7);
    expect(wave.x).toBeLessThan(7.0);
    expect(killer.x).toBeGreaterThan(-13.3);
    expect(killer.x).toBeLessThan(-13.0);
    expect(sim.player.isShopOpen).toBe(false);

    let shopEvents = 0;
    for (let i = 0; i < 40 && !sim.player.isShopOpen; i++) {
      const ev = sim.step(NO_INPUT);
      shopEvents += ev.filter((e) => e.type === 'shop').length;
    }
    expect(shopEvents).toBe(1);
    expect(sim.player.isShopOpen).toBe(true);
    const waveXAtShop = sim.getEntity(876)!.x;
    sim.step(NO_INPUT);
    expect(sim.getEntity(876)!.x).toBe(waveXAtShop);
  });

  it('ramps chasing wave speed toward 9.4 u/s over 45s and rubber-bands gently when gap > 45', () => {
    const makeWaveLevel = (playerX: number): LevelData => ({
      gravity: -9.81,
      viewHalfHeight: 10.584,
      waveControllers: [],
      entities: [
        {
          id: 1,
          kind: 'ground',
          x: playerX,
          y: -1,
          rotationDeg: 0,
          body: 'static',
          mass: 0,
          hazard: false,
          shapes: [{ kind: 'box', sensor: false, oneWay: false, offset: [0, 0], size: [1200, 2] }],
        },
        makePlayerEntity(playerX, 1.4),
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
          chasingWave: { vx: 8, vyAmp: 0, animSpeed: 0.1 },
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
      ],
    });

    const getBodyById = (sim: ReturnType<typeof createSim>, id: number) => {
      for (let b = sim.world.getBodyList(); b; b = b.getNext()) {
        const ud = b.getUserData() as { def?: { id?: number } } | null;
        if (ud?.def?.id === id) return b;
      }
      return null;
    };

    // 1. Rubber-band test at t=0 with gap=100 (>45 -> capped at +2.2 -> vx=9.0)
    const simGap = createSim(makeWaveLevel(100));
    simGap.step(NO_INPUT);
    expect(getBodyById(simGap, 876)!.getLinearVelocity().x).toBeCloseTo(9.0, 2);

    // 2. Ramp test over 45s (2700 steps) keeping player ahead within 45u gap
    const simRamp = createSim(makeWaveLevel(20));
    const playerBody = getBodyById(simRamp, 358)!;
    const waveBody = getBodyById(simRamp, 876)!;
    for (let i = 0; i < 2700; i++) {
      playerBody.setTransform({ x: waveBody.getPosition().x + 20, y: 1.4 } as never, 0);
      simRamp.step(NO_INPUT);
    }
    expect(waveBody.getLinearVelocity().x).toBeCloseTo(9.4, 2);
  });

  it('knocks lightweight dynamic props (mass <= 15) on contact but ignores heavy props (mass > 15)', () => {
    const simLight = createSim({
      gravity: -9.81,
      viewHalfHeight: 10.584,
      waveControllers: [],
      entities: [
        makeFloor(),
        makePlayerEntity(0, 1.4),
        {
          id: 400,
          kind: 'crate',
          x: 2.0,
          y: 0.6,
          rotationDeg: 0,
          body: 'dynamic',
          mass: 5,
          hazard: false,
          shapes: [{ kind: 'box', sensor: false, oneWay: false, offset: [0, 0], size: [1.2, 1.2] }],
        },
      ],
    });
    let knockEventSeen = false;
    for (let i = 0; i < 30 && !knockEventSeen; i++) {
      const ev = simLight.step({ left: false, right: true, jump: false, down: false });
      if (ev.some((e) => e.type === 'knock' && e.entityId === 400)) knockEventSeen = true;
    }
    expect(knockEventSeen).toBe(true);
    let crateBody = null;
    for (let b = simLight.world.getBodyList(); b; b = b.getNext()) {
      const ud = b.getUserData() as { def?: { id?: number } } | null;
      if (ud?.def?.id === 400) crateBody = b;
    }
    expect(crateBody).not.toBeNull();
    expect(crateBody!.getLinearVelocity().x).toBeGreaterThan(2);
    expect(crateBody!.getAngularVelocity()).toBeLessThan(0);

    const simHeavy = createSim({
      gravity: -9.81,
      viewHalfHeight: 10.584,
      waveControllers: [],
      entities: [
        makeFloor(),
        makePlayerEntity(0, 1.4),
        {
          id: 401,
          kind: 'house',
          x: 3.2,
          y: 2.0,
          rotationDeg: 0,
          body: 'dynamic',
          mass: 1000,
          hazard: false,
          shapes: [{ kind: 'box', sensor: false, oneWay: false, offset: [0, 0], size: [4, 4] }],
        },
      ],
    });
    let heavyKnockSeen = false;
    for (let i = 0; i < 30; i++) {
      const ev = simHeavy.step({ left: false, right: true, jump: false, down: false });
      if (ev.some((e) => e.type === 'knock' && e.entityId === 401)) heavyKnockSeen = true;
    }
    expect(heavyKnockSeen).toBe(false);
    let houseBody = null;
    for (let b = simHeavy.world.getBodyList(); b; b = b.getNext()) {
      const ud = b.getUserData() as { def?: { id?: number } } | null;
      if (ud?.def?.id === 401) houseBody = b;
    }
    expect(houseBody).not.toBeNull();
    expect(Math.abs(houseBody!.getLinearVelocity().x)).toBeLessThan(0.5);

    const simTree = createSim({
      gravity: -9.81,
      viewHalfHeight: 10.584,
      waveControllers: [],
      entities: [
        makeFloor(),
        makePlayerEntity(0, 1.4),
        {
          id: 402,
          kind: 'tree',
          x: 2.0,
          y: 1.5,
          rotationDeg: 0,
          body: 'dynamic',
          mass: 1,
          hazard: false,
          shapes: [{ kind: 'box', sensor: false, oneWay: false, offset: [0, 0], size: [1.0, 3.0] }],
        },
      ],
    });
    let treeKnockSeen = false;
    for (let i = 0; i < 30; i++) {
      const ev = simTree.step({ left: false, right: true, jump: false, down: false });
      if (ev.some((e) => e.type === 'knock' && e.entityId === 402)) treeKnockSeen = true;
    }
    expect(treeKnockSeen).toBe(false);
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

  it('syncs armAnimation visual child with moving/rotating parent and kills child when parent dies', () => {
    const level: LevelData = {
      gravity: 0,
      viewHalfHeight: 10.584,
      waveControllers: [],
      entities: [
        makePlayerEntity(-30, 0),
        {
          id: 109,
          kind: 'greenPurplePerson',
          x: 0,
          y: 2,
          rotationDeg: 0,
          body: 'dynamic',
          mass: 1,
          hazard: false,
          shapes: [{ kind: 'box', sensor: false, oneWay: false, offset: [0, 0], size: [1, 2] }],
        },
        {
          id: 407,
          kind: 'armAnimation',
          parentId: 109,
          animClip: 'armAnim',
          x: 0.5,
          y: 2.25,
          rotationDeg: 10,
          body: 'none',
          mass: 0,
          hazard: false,
          shapes: [],
        },
        {
          id: 700,
          kind: 'killcollider',
          killZone: true,
          x: 20,
          y: 2,
          rotationDeg: 0,
          body: 'static',
          mass: 0,
          hazard: false,
          shapes: [{ kind: 'circle', sensor: false, oneWay: false, offset: [0, 0], radius: 2 }],
        },
      ],
    };
    const sim = createSim(level);
    let parentBody = null;
    for (let b = sim.world.getBodyList(); b; b = b.getNext()) {
      const ud = b.getUserData() as { def?: { id?: number } } | null;
      if (ud?.def?.id === 109) parentBody = b;
    }
    expect(parentBody).not.toBeNull();

    // Move and rotate parent +90 deg CCW: local (0.5, 0.25) -> world (-0.25, 0.5)
    parentBody!.setTransform({ x: 4, y: 6 } as never, Math.PI / 2);
    sim.step(NO_INPUT);
    const arm = sim.getEntity(407)!;
    expect(arm.alive).toBe(true);
    expect(arm.x).toBeCloseTo(3.75, 2);
    expect(arm.y).toBeCloseTo(6.5, 2);
    expect(arm.rotationDeg).toBeCloseTo(100, 1);

    // Move parent into killcollider -> both parent and attached child become dead
    parentBody!.setTransform({ x: 20, y: 2 } as never, 0);
    for (let i = 0; i < 5 && sim.getEntity(109)!.alive; i++) {
      sim.step(NO_INPUT);
    }
    expect(sim.getEntity(109)!.alive).toBe(false);
    expect(sim.getEntity(407)!.alive).toBe(false);
  });

  it('emits impact event with intensity > 0 when a heavy falling house lands on the floor', () => {
    const level: LevelData = {
      gravity: -9.81,
      viewHalfHeight: 10.584,
      waveControllers: [],
      entities: [
        makeFloor(),
        makePlayerEntity(-30, 1.4),
        {
          id: 930,
          kind: 'house',
          x: 0,
          y: 12,
          rotationDeg: 0,
          body: 'dynamic',
          mass: 1000,
          hazard: false,
          shapes: [{ kind: 'box', sensor: false, oneWay: false, offset: [0, 0], size: [4, 4] }],
        },
      ],
    };
    const sim = createSim(level);
    let impactEvent = null;
    for (let i = 0; i < 120 && !impactEvent; i++) {
      const ev = sim.step(NO_INPUT);
      impactEvent = ev.find((e) => e.type === 'impact' && e.entityId === 930) ?? null;
    }
    expect(impactEvent).not.toBeNull();
    expect(impactEvent!.intensity).toBeGreaterThan(0);
    expect(impactEvent!.x).toBeCloseTo(0, 1);
    expect(impactEvent!.y).toBeCloseTo(0, 0);
  });

  it('triggers a chain knock event when a fast barrel bowls into a neighboring crate', () => {
    const level: LevelData = {
      gravity: -9.81,
      viewHalfHeight: 10.584,
      waveControllers: [],
      entities: [
        makeFloor(),
        makePlayerEntity(-30, 1.4),
        {
          id: 601,
          kind: 'BARREL',
          x: 0,
          y: 0.6,
          rotationDeg: 0,
          body: 'dynamic',
          mass: 5,
          hazard: false,
          shapes: [{ kind: 'box', sensor: false, oneWay: false, offset: [0, 0], size: [1.2, 1.2] }],
        },
        {
          id: 602,
          kind: 'CRATE',
          x: 1.6,
          y: 0.6,
          rotationDeg: 0,
          body: 'dynamic',
          mass: 15,
          hazard: false,
          shapes: [{ kind: 'box', sensor: false, oneWay: false, offset: [0, 0], size: [1.2, 1.2] }],
        },
      ],
    };
    const sim = createSim(level);
    let barrelBody = null;
    let crateBody = null;
    for (let b = sim.world.getBodyList(); b; b = b.getNext()) {
      const ud = b.getUserData() as { def?: { id?: number } } | null;
      if (ud?.def?.id === 601) barrelBody = b;
      if (ud?.def?.id === 602) crateBody = b;
    }
    expect(barrelBody).not.toBeNull();
    expect(crateBody).not.toBeNull();

    // Launch barrel rightward into neighboring crate
    barrelBody!.setLinearVelocity({ x: 10, y: 0 } as never);
    let chainKnock = null;
    for (let i = 0; i < 30 && !chainKnock; i++) {
      const ev = sim.step(NO_INPUT);
      chainKnock = ev.find((e) => e.type === 'knock' && e.entityId === 602) ?? null;
    }
    expect(chainKnock).not.toBeNull();
    expect(chainKnock!.intensity).toBeCloseTo(0.7, 2);
    expect(crateBody!.getLinearVelocity().x).toBeGreaterThan(2);
    expect(crateBody!.getLinearVelocity().y).toBeGreaterThan(1);
  });
});
