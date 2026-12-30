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
  it('moves 8.5 +/- 0.2 units right when holding right for 60 steps', () => {
    const sim = createSim(makeLevel());
    settle(sim);
    const startX = sim.player.x;
    for (let i = 0; i < 60; i++) {
      sim.step({ left: false, right: true, jump: false, down: false });
    }
    expect(sim.player.x - startX).toBeCloseTo(8.5, 1);
    expect(Math.abs(sim.player.x - startX - 8.5)).toBeLessThanOrEqual(0.2);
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
    expect(maxY - startY).toBeLessThan(9); // mass=1, jumpForce=11.2, lift=0.65 (~7.04u)
  });

  it('allows coyote-time jump within ~100ms of leaving a ledge and rejects after ~200ms', () => {
    const ledge: Entity = {
      id: 2,
      kind: 'ground',
      x: 0,
      y: -1,
      rotationDeg: 0,
      body: 'static',
      mass: 0,
      hazard: false,
      shapes: [{ kind: 'box', sensor: false, oneWay: false, offset: [0, 0], size: [10, 2] }],
    };

    // Case A: jump ~100ms after leaving ledge -> succeeds
    const simOk = createSim({
      gravity: -9.81,
      viewHalfHeight: 10.584,
      waveControllers: [],
      entities: [ledge, makePlayerEntity({ x: 4.5, y: 1.3561 })],
    });
    settle(simOk, 15);
    expect(simOk.player.grounded).toBe(true);

    let leftLedge = false;
    for (let i = 0; i < 30; i++) {
      simOk.step({ left: false, right: true, jump: false, down: false });
      if (!simOk.player.grounded) {
        leftLedge = true;
        break;
      }
    }
    expect(leftLedge).toBe(true);

    // Wait 5 more steps (~100ms total since last grounded contact)
    for (let i = 0; i < 5; i++) {
      simOk.step({ left: false, right: true, jump: false, down: false });
    }
    const evOk = simOk.step({ left: false, right: true, jump: true, down: false });
    expect(evOk.some((e) => e.type === 'jump')).toBe(true);
    expect(simOk.player.vy).toBeGreaterThan(8);

    // Case B: jump ~200ms after leaving ledge -> rejected
    const simLate = createSim({
      gravity: -9.81,
      viewHalfHeight: 10.584,
      waveControllers: [],
      entities: [ledge, makePlayerEntity({ x: 4.5, y: 1.3561 })],
    });
    settle(simLate, 15);
    for (let i = 0; i < 30; i++) {
      simLate.step({ left: false, right: true, jump: false, down: false });
      if (!simLate.player.grounded) break;
    }
    for (let i = 0; i < 12; i++) {
      simLate.step({ left: false, right: true, jump: false, down: false });
    }
    const evLate = simLate.step({ left: false, right: true, jump: true, down: false });
    expect(evLate.some((e) => e.type === 'jump')).toBe(false);
  });

  it('buffers a jump pressed ~80ms before landing and auto-jumps on touch', () => {
    const sim = createSim(makeLevel([], { x: 0, y: 4.0 }));
    // Touchdown occurs on step 44 (first post-landing pre-step is step 45);
    // press jump on step 40 (5 steps = ~83ms before step 45).
    for (let i = 0; i < 39; i++) {
      sim.step(NO_INPUT);
    }
    expect(sim.player.grounded).toBe(false);

    // Single-frame jump press in mid-air before landing
    const pressEv = sim.step({ left: false, right: false, jump: true, down: false });
    expect(pressEv.some((e) => e.type === 'jump')).toBe(false);

    // Release jump and wait up to 10 steps for touchdown -> auto-jump fires!
    let autoJumped = false;
    for (let i = 0; i < 12; i++) {
      const ev = sim.step(NO_INPUT);
      if (ev.some((e) => e.type === 'jump')) {
        autoJumped = true;
        break;
      }
    }
    expect(autoJumped).toBe(true);
    expect(sim.player.vy).toBeGreaterThan(8);
  });

  it('grants a higher jump apex off a rising kinematic platform than a static floor', () => {
    // Baseline static floor jump
    const staticSim = createSim(makeLevel());
    settle(staticSim);
    const staticStartY = staticSim.player.y;
    staticSim.step({ left: false, right: false, jump: true, down: false });
    let staticMaxY = staticSim.player.y;
    for (let i = 0; i < 90; i++) {
      staticSim.step(NO_INPUT);
      staticMaxY = Math.max(staticMaxY, staticSim.player.y);
    }
    const staticApex = staticMaxY - staticStartY;

    // Rising kinematic platform (wave-crest analogue)
    const risingPlat: Entity = {
      id: 3,
      kind: 'rising_wave',
      x: 0,
      y: -1,
      rotationDeg: 0,
      body: 'kinematic',
      mass: 0,
      hazard: false,
      shapes: [{ kind: 'box', sensor: false, oneWay: false, offset: [0, 0], size: [20, 2] }],
    };
    const waveSim = createSim({
      gravity: -9.81,
      viewHalfHeight: 10.584,
      waveControllers: [],
      entities: [risingPlat, makePlayerEntity({ x: 0, y: 1.4 })],
    });
    let platBody = null;
    for (let b = waveSim.world.getBodyList(); b; b = b.getNext()) {
      const ud = b.getUserData() as { def?: { id?: number } } | null;
      if (ud?.def?.id === 3) platBody = b;
    }
    expect(platBody).not.toBeNull();
    platBody!.setLinearVelocity({ x: 0, y: 5 } as never);
    for (let i = 0; i < 15; i++) {
      waveSim.step(NO_INPUT);
    }
    expect(waveSim.player.grounded).toBe(true);
    const waveStartY = waveSim.player.y;
    const jumpEv = waveSim.step({ left: false, right: false, jump: true, down: false });
    expect(jumpEv.some((e) => e.type === 'jump')).toBe(true);
    // Stop platform motion after launch so apex comparison measures pure jump height
    platBody!.setLinearVelocity({ x: 0, y: 0 } as never);
    let waveMaxY = waveSim.player.y;
    for (let i = 0; i < 120; i++) {
      waveSim.step(NO_INPUT);
      waveMaxY = Math.max(waveMaxY, waveSim.player.y);
    }
    const waveApex = waveMaxY - waveStartY;
    expect(waveApex).toBeGreaterThan(staticApex + 1.0);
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

  it('self-rights rotation > 10 deg by 4 deg/step and grants 0.30s crush grace when |rot| > 86 deg', () => {
    const sim = createSim(makeLevel([], { x: 0, y: 5, rotationDeg: 25 }));
    sim.step(NO_INPUT);
    expect(sim.player.rotationDeg).toBeCloseTo(21, 0);
    expect(sim.player.health).toBe(100);

    // Stay pinned beyond 86 deg: first 17 steps (0.283s) deal 0 damage, step 18 (0.30s) deals 1 HP.
    const simCrushed = createSim(makeLevel([], { x: 0, y: 5, rotationDeg: 175 }));
    for (let i = 0; i < 17; i++) {
      simCrushed.step(NO_INPUT);
    }
    expect(simCrushed.player.rotationDeg).toBeCloseTo(175 - 17 * 4, 0);
    expect(simCrushed.player.health).toBe(100);

    simCrushed.step(NO_INPUT);
    expect(simCrushed.player.rotationDeg).toBeCloseTo(175 - 18 * 4, 0);
    expect(simCrushed.player.health).toBe(99);
  });

  it('clamps and decays excessive horizontal recoil velocity while preserving gravity', () => {
    const sim = createSim(makeLevel([], { x: 0, y: 8 }));
    let playerBody = null;
    for (let b = sim.world.getBodyList(); b; b = b.getNext()) {
      const ud = b.getUserData() as { isPlayer?: boolean } | null;
      if (ud?.isPlayer) playerBody = b;
    }
    expect(playerBody).not.toBeNull();
    playerBody!.setLinearVelocity({ x: -25, y: 0 } as never);

    sim.step(NO_INPUT);
    expect(sim.player.vx).toBeGreaterThanOrEqual(-4.5);
    expect(sim.player.vx).toBeLessThan(0);
    expect(sim.player.vy).toBeLessThan(-0.1);

    for (let i = 0; i < 29; i++) {
      sim.step(NO_INPUT);
    }
    expect(sim.player.vx).toBe(0);
  });

  it('emits superhop alongside jump when launching off a rising wavebit/platform', () => {
    const risingPlat: Entity = {
      id: 21,
      kind: 'rising_wave',
      x: 0,
      y: -1,
      rotationDeg: 0,
      body: 'kinematic',
      mass: 0,
      hazard: false,
      shapes: [{ kind: 'box', sensor: false, oneWay: false, offset: [0, 0], size: [10, 2] }],
    };
    const sim = createSim({
      gravity: -9.81,
      viewHalfHeight: 10.584,
      waveControllers: [],
      entities: [risingPlat, makePlayerEntity({ x: 0, y: 1.4 })],
    });
    let platBody = null;
    for (let b = sim.world.getBodyList(); b; b = b.getNext()) {
      const ud = b.getUserData() as { def?: { id?: number } } | null;
      if (ud?.def?.id === 21) platBody = b;
    }
    expect(platBody).not.toBeNull();
    platBody!.setLinearVelocity({ x: 0, y: 5 } as never);
    for (let i = 0; i < 15; i++) {
      sim.step(NO_INPUT);
    }
    const ev = sim.step({ left: false, right: false, jump: true, down: false });
    const jumpEv = ev.find((e) => e.type === 'jump');
    const superhopEv = ev.find((e) => e.type === 'superhop');
    expect(jumpEv).toBeDefined();
    expect(superhopEv).toBeDefined();
    expect(jumpEv!.x).toBeDefined();
    expect(jumpEv!.y).toBeDefined();
    expect(superhopEv!.intensity).toBeGreaterThan(0);
    expect(superhopEv!.intensity).toBeLessThanOrEqual(1);
  });

  it('emits land event with intensity > 0 when landing from a jump', () => {
    const sim = createSim(makeLevel());
    settle(sim);
    sim.step({ left: false, right: false, jump: true, down: false });
    let landEv = null;
    for (let i = 0; i < 150 && !landEv; i++) {
      const ev = sim.step(NO_INPUT);
      landEv = ev.find((e) => e.type === 'land') ?? null;
    }
    expect(landEv).not.toBeNull();
    expect(landEv!.intensity).toBeGreaterThan(0);
    expect(landEv!.x).toBeCloseTo(0, 1);
    expect(landEv!.y).toBeLessThan(0.5);
  });

  it('tracks airTime, groundedTime, hurtAnimTimer, bumpTimer, and clears bumpTimer on jump', () => {
    const prop: Entity = {
      id: 601,
      kind: 'crate',
      x: 2.2,
      y: 0.9,
      rotationDeg: 0,
      body: 'dynamic',
      mass: 2,
      hazard: false,
      shapes: [{ kind: 'box', sensor: false, oneWay: false, offset: [0, 0], size: [1.2, 1.2] }],
    };
    const sim = createSim(makeLevel([prop]));
    settle(sim);
    expect(sim.player.grounded).toBe(true);
    expect(sim.player.airTime).toBe(0);
    expect(sim.player.groundedTime).toBeGreaterThan(0.2);

    // Run right into lightweight prop to trigger direct bumpTimer
    let bumped = false;
    for (let i = 0; i < 40; i++) {
      sim.step({ left: false, right: true, jump: false, down: false });
      if (sim.player.bumpTimer > 0) {
        bumped = true;
        break;
      }
    }
    expect(bumped).toBe(true);
    expect(sim.player.bumpTimer).toBeGreaterThan(0);
    expect(sim.player.moveDir).toBe(1);

    // Jump immediately clears bumpTimer and starts airTime
    const jumpEv = sim.step({ left: false, right: true, jump: true, down: false });
    expect(jumpEv.some((e) => e.type === 'jump')).toBe(true);
    expect(sim.player.bumpTimer).toBe(0);
    expect(sim.player.grounded).toBe(false);
    expect(sim.player.groundedTime).toBe(0);
    expect(sim.player.airTime).toBeGreaterThan(0);

    // Hazard sets hurtAnimTimer and decrements it cleanly
    const hazard: Entity = {
      id: 602,
      kind: 'saw',
      x: 0.2,
      y: 1.0,
      rotationDeg: 0,
      body: 'static',
      mass: 0,
      hazard: true,
      shapes: [{ kind: 'box', sensor: false, oneWay: false, offset: [0, 0], size: [2, 2] }],
    };
    const hurtSim = createSim(makeLevel([hazard], { x: 0, y: 1.5 }));
    for (let i = 0; i < 10 && hurtSim.player.health === 100; i++) {
      hurtSim.step(NO_INPUT);
    }
    expect(hurtSim.player.hurtAnimTimer).toBeGreaterThan(0.3);
    for (let i = 0; i < 25; i++) {
      hurtSim.step(NO_INPUT);
    }
    expect(hurtSim.player.hurtAnimTimer).toBe(0);
  });
});
