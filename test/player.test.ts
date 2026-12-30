import { describe, expect, it } from 'vitest';
import { createSim } from '../src/sim/world';
import type { Input } from '../src/sim/entities';
import type { Entity, LevelData } from '../src/data/types';

const NO_INPUT: Input = { left: false, right: false, jump: false, down: false };

function makePlayerEntity(overrides: Partial<Entity> = {}): Entity {
  return {
    id: 358,
    kind: 'char',
    tag: 6,
    layer: 9,
    x: 0,
    y: 1.3561,
    rotationDeg: 0,
    body: 'dynamic',
    mass: 1,
    hazard: false,
    gravityScale: 1,
    linearDrag: 0,
    angularDrag: 50,
    shapes: [
      { kind: 'box', sensor: false, oneWay: false, offset: [0.1569, 0], size: [1.9054, 2.7123] },
      { kind: 'box', sensor: true, oneWay: false, offset: [-0.2161, -1.3238], size: [1.0202, 0.3339] },
    ],
    ...overrides,
  };
}

function makeFloorEntity(id = 1, y = -1): Entity {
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

function makeLevel(extraEntities: Entity[] = [], playerOverrides: Partial<Entity> = {}): LevelData {
  return {
    gravity: -9.81,
    viewHalfHeight: 10.584,
    waveControllers: [],
    entities: [makeFloorEntity(), makePlayerEntity(playerOverrides), ...extraEntities],
  };
}

function settle(sim: ReturnType<typeof createSim>, steps = 30) {
  for (let i = 0; i < steps; i++) {
    sim.step(NO_INPUT);
  }
}

describe('player', () => {
  it('moves 5 +/- 0.2 units right when holding right for 60 steps', () => {
    const sim = createSim(makeLevel());
    settle(sim);
    const startX = sim.player.x;
    for (let i = 0; i < 60; i++) {
      sim.step({ left: false, right: true, jump: false, down: false });
    }
    expect(sim.player.x - startX).toBeCloseTo(5, 1);
    expect(Math.abs(sim.player.x - startX - 5)).toBeLessThanOrEqual(0.2);
    expect(sim.player.facingRight).toBe(true);
    expect(sim.player.running).toBe(true);
    expect(sim.player.state).toBe('run');
  });

  it('keeps moving right after releasing left while right is still held', () => {
    const sim = createSim(makeLevel());
    settle(sim);
    // Press right first, then press left too -> most recent direction is left
    sim.step({ left: false, right: true, jump: false, down: false });
    const xAfterRight = sim.player.x;
    sim.step({ left: true, right: true, jump: false, down: false });
    expect(sim.player.x).toBeLessThan(xAfterRight);
    expect(sim.player.facingRight).toBe(false);

    // Release left while keeping right held -> must keep moving right!
    const xBeforeRelease = sim.player.x;
    for (let i = 0; i < 30; i++) {
      sim.step({ left: false, right: true, jump: false, down: false });
    }
    expect(sim.player.x).toBeGreaterThan(xBeforeRelease + 2.0);
    expect(sim.player.facingRight).toBe(true);
  });

  it('jumps > 4 units from grounded (mass=1) and ignores mid-air second jump', () => {
    const sim = createSim(makeLevel());
    settle(sim);
    expect(sim.player.grounded).toBe(true);
    const startY = sim.player.y;

    const events = sim.step({ left: false, right: false, jump: true, down: false });
    expect(events.some((e) => e.type === 'jump')).toBe(true);
    expect(sim.player.grounded).toBe(false);

    let maxY = sim.player.y;
    let vyAtMidAir = 0;
    for (let i = 0; i < 20; i++) {
      sim.step({ left: false, right: false, jump: false, down: false });
      maxY = Math.max(maxY, sim.player.y);
      vyAtMidAir = sim.player.vy;
    }

    // Attempt a second jump while mid-air
    const midAirEvents = sim.step({ left: false, right: false, jump: true, down: false });
    expect(midAirEvents.some((e) => e.type === 'jump')).toBe(false);
    expect(sim.player.vy).toBeLessThan(vyAtMidAir); // gravity continued, no impulse added

    for (let i = 0; i < 60; i++) {
      sim.step(NO_INPUT);
      maxY = Math.max(maxY, sim.player.y);
    }
    expect(maxY - startY).toBeGreaterThan(4);
    expect(maxY - startY).toBeLessThan(8); // exact mass=1 check (~6.1u)
  });

  it('takes 10 HP on hazard contact, stays 90 after 2s, drops to 80 after 3s', () => {
    const hazard: Entity = {
      id: 500,
      kind: 'saw',
      x: 0.2,
      y: 1.0,
      rotationDeg: 0,
      body: 'static',
      mass: 0,
      hazard: true,
      shapes: [{ kind: 'box', sensor: false, oneWay: false, offset: [0, 0], size: [2, 2] }],
    };
    const sim = createSim(makeLevel([hazard], { x: 0, y: 1.5 }));

    // Step until initial contact registers damage
    let hitEvents = 0;
    for (let i = 0; i < 10 && sim.player.health === 100; i++) {
      const ev = sim.step(NO_INPUT);
      hitEvents += ev.filter((e) => e.type === 'hurt').length;
    }
    expect(hitEvents).toBe(1);
    expect(sim.player.health).toBe(90);
    expect(sim.player.hurtImmune).toBe(true);
    expect(sim.player.alpha).toBeCloseTo(0.3, 5);

    // 2 seconds (120 steps) -> still hurt immune, HP still 90
    for (let i = 0; i < 120; i++) {
      sim.step(NO_INPUT);
    }
    expect(sim.player.health).toBe(90);
    expect(sim.player.hurtImmune).toBe(true);
    expect(sim.player.alpha).toBeCloseTo(0.3, 5);

    // Remaining 1s (60 steps + 1 buffer) -> cooldown expires, staying in hazard deals another 10
    for (let i = 0; i < 61; i++) {
      sim.step(NO_INPUT);
    }
    expect(sim.player.health).toBe(80);
  });

  it('restores alpha to 1.0 after 3s cooldown when no longer touching hazard', () => {
    const hazard: Entity = {
      id: 501,
      kind: 'spike rock',
      x: 5,
      y: 1.0,
      rotationDeg: 0,
      body: 'static',
      mass: 0,
      hazard: true,
      shapes: [{ kind: 'circle', sensor: false, oneWay: false, offset: [0, 0], radius: 1 }],
    };
    const sim = createSim(makeLevel([hazard], { x: 3.1, y: 1.4 }));
    for (let i = 0; i < 10 && sim.player.health === 100; i++) {
      sim.step(NO_INPUT);
    }
    expect(sim.player.health).toBe(90);
    // Run left away from the hazard
    for (let i = 0; i < 185; i++) {
      sim.step({ left: true, right: false, jump: false, down: false });
    }
    expect(sim.player.health).toBe(90);
    expect(sim.player.hurtImmune).toBe(false);
    expect(sim.player.alpha).toBe(1);
  });

  it('opens shop when health drops to 0 from hazard damage', () => {
    const hazard: Entity = {
      id: 502,
      kind: 'saw',
      x: 0.2,
      y: 1.0,
      rotationDeg: 0,
      body: 'static',
      mass: 0,
      hazard: true,
      shapes: [{ kind: 'box', sensor: false, oneWay: false, offset: [0, 0], size: [2, 2] }],
    };
    const sim = createSim(makeLevel([hazard], { x: 0, y: 1.5 }));
    let shopEmitted = false;
    for (let i = 0; i < 2000 && !sim.player.isShopOpen; i++) {
      const ev = sim.step(NO_INPUT);
      if (ev.some((e) => e.type === 'shop')) shopEmitted = true;
    }
    expect(sim.player.health).toBe(0);
    expect(sim.player.isShopOpen).toBe(true);
    expect(shopEmitted).toBe(true);
  });

  it('self-rights rotation > 10 deg by 3 deg/step and deals crush damage when |rot| > 86 deg', () => {
    const sim = createSim(makeLevel([], { x: 0, y: 5, rotationDeg: 25 }));
    sim.step(NO_INPUT);
    expect(sim.player.rotationDeg).toBeCloseTo(22, 0);
    expect(sim.player.health).toBe(100);

    const simCrushed = createSim(makeLevel([], { x: 0, y: 5, rotationDeg: 95 }));
    const ev1 = simCrushed.step(NO_INPUT);
    expect(ev1).toBeDefined();
    expect(simCrushed.player.health).toBe(99);
    expect(simCrushed.player.rotationDeg).toBeCloseTo(92, 0);
  });
});
