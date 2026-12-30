import { describe, expect, it } from 'vitest';
import { createSim } from '../src/sim/world';
import type { Input } from '../src/sim/entities';
import type { Entity, LevelData, PickupKind } from '../src/data/types';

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

function makeFloor(): Entity {
  return {
    id: 1,
    kind: 'ground',
    x: 0,
    y: -1,
    rotationDeg: 0,
    body: 'static',
    mass: 0,
    hazard: false,
    shapes: [{ kind: 'box', sensor: false, oneWay: false, offset: [0, 0], size: [200, 2] }],
  };
}

function makePickup(id: number, pickupKind: PickupKind, x: number, y = 1.4): Entity {
  return {
    id,
    kind: pickupKind,
    pickupKind,
    x,
    y,
    rotationDeg: 0,
    body: 'static',
    mass: 0,
    hazard: false,
    shapes: [{ kind: 'box', sensor: true, oneWay: false, offset: [0, 0], size: [1.5, 1.5] }],
  };
}

describe('pickups', () => {
  it('collects coin once, increments coin count, emits coin event, and removes entity', () => {
    const level: LevelData = {
      gravity: -9.81,
      viewHalfHeight: 10.584,
      waveControllers: [],
      entities: [makeFloor(), makePlayerEntity(0, 1.4), makePickup(10, 'coin', 0, 1.4)],
    };
    const sim = createSim(level);
    let coinEvents = 0;
    for (let i = 0; i < 10; i++) {
      const ev = sim.step(NO_INPUT);
      coinEvents += ev.filter((e) => e.type === 'coin').length;
    }
    expect(coinEvents).toBe(1);
    expect(sim.player.coins).toBe(1);
    expect(sim.shop.coins).toBe(1);
    expect(sim.getEntity(10)!.alive).toBe(false);
  });

  it('speed pickup grants 12.75 u/s for 5s then returns cleanly to 8.5 u/s', () => {
    const sim = createSim({
      gravity: -9.81,
      viewHalfHeight: 10.584,
      waveControllers: [],
      entities: [makeFloor(), makePlayerEntity(0, 1.4), makePickup(11, 'speed', 0, 1.4)],
    });
    const ev = sim.step(NO_INPUT);
    expect(ev.some((e) => e.type === 'powerup' && e.kind === 'speed')).toBe(true);
    expect(sim.player.speed).toBeCloseTo(12.75, 6);
    expect(sim.player.speedBoostRemaining).toBeCloseTo(5.0, 5);

    for (let i = 0; i < 299; i++) {
      sim.step(NO_INPUT);
    }
    expect(sim.player.speed).toBeCloseTo(12.75, 6);

    sim.step(NO_INPUT);
    expect(sim.player.speed).toBeCloseTo(8.5, 6);
    expect(sim.player.speedBoostRemaining).toBe(0);
  });

  it('overlapping speed pickups 1s apart refresh timer and end back at 8.5 (no stuck boost)', () => {
    const sim = createSim({
      gravity: -9.81,
      viewHalfHeight: 10.584,
      waveControllers: [],
      entities: [
        makeFloor(),
        makePlayerEntity(0, 1.4),
        makePickup(11, 'speed', 0, 1.4),
        makePickup(12, 'speed', 12.75, 1.4),
      ],
    });
    sim.step(NO_INPUT);
    expect(sim.player.speed).toBeCloseTo(12.75, 6);

    // Run right for 1 second (60 steps) to hit second speed pickup
    let secondPicked = false;
    for (let i = 0; i < 65; i++) {
      const ev = sim.step({ left: false, right: true, jump: false, down: false });
      if (ev.some((e) => e.type === 'powerup' && e.entityId === 12)) {
        secondPicked = true;
      }
    }
    expect(secondPicked).toBe(true);
    expect(sim.player.speed).toBeCloseTo(12.75, 6); // never stacks to 19.125!
    expect(sim.player.speedBoostRemaining).toBeGreaterThan(4.5);

    // Wait 5 full seconds (300 steps)
    for (let i = 0; i < 300; i++) {
      sim.step(NO_INPUT);
    }
    expect(sim.player.speed).toBeCloseTo(8.5, 6);
    expect(sim.player.speedBoostRemaining).toBe(0);
  });

  it('jump pickup grants 16.8 jumpForce for 5s then returns cleanly to 11.2', () => {
    const sim = createSim({
      gravity: -9.81,
      viewHalfHeight: 10.584,
      waveControllers: [],
      entities: [makeFloor(), makePlayerEntity(0, 1.4), makePickup(13, 'jump', 0, 1.4)],
    });
    sim.step(NO_INPUT);
    expect(sim.player.jumpForce).toBeCloseTo(16.8, 6);
    for (let i = 0; i < 300; i++) {
      sim.step(NO_INPUT);
    }
    expect(sim.player.jumpForce).toBeCloseTo(11.2, 6);
    expect(sim.player.jumpBoostRemaining).toBe(0);
  });

  it('shield pickup blocks hazard damage for 5s then expires', () => {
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
    const sim = createSim({
      gravity: -9.81,
      viewHalfHeight: 10.584,
      waveControllers: [],
      entities: [makeFloor(), makePlayerEntity(0, 1.4), makePickup(14, 'shield', 0, 1.4), hazard],
    });
    sim.step(NO_INPUT);
    expect(sim.player.shieldActive).toBe(true);
    expect(sim.player.invulnerable).toBe(true);

    // 299 steps still shielded -> no damage
    for (let i = 0; i < 299; i++) {
      sim.step(NO_INPUT);
    }
    expect(sim.player.health).toBe(100);
    expect(sim.player.shieldActive).toBe(true);

    // Step 300 expires shield -> hazard immediately damages player
    sim.step(NO_INPUT);
    expect(sim.player.shieldActive).toBe(false);
    expect(sim.player.health).toBe(90);
  });

  it('touching a pickup mid-air does NOT ground the player', () => {
    const sim = createSim({
      gravity: -9.81,
      viewHalfHeight: 10.584,
      waveControllers: [],
      entities: [makePlayerEntity(0, 10), makePickup(15, 'coin', -0.2161, 8.6762)],
    });
    const ev = sim.step(NO_INPUT);
    expect(ev.some((e) => e.type === 'coin')).toBe(true);
    expect(sim.player.grounded).toBe(false);
  });

  it('magnetizes nearby coin (3.5u away) into player without grounding a mid-air player', () => {
    const sim = createSim({
      gravity: -9.81,
      viewHalfHeight: 10.584,
      waveControllers: [],
      entities: [makePlayerEntity(0, 10), makePickup(16, 'coin', 3.5, 10)],
    });
    let collected = false;
    for (let i = 0; i < 15 && !collected; i++) {
      const ev = sim.step(NO_INPUT);
      if (ev.some((e) => e.type === 'coin' && e.entityId === 16)) {
        collected = true;
      }
      expect(sim.player.grounded).toBe(false);
    }
    expect(collected).toBe(true);
    expect(sim.player.coins).toBe(1);
    expect(sim.getEntity(16)!.alive).toBe(false);
  });
});
