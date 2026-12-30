import { describe, expect, it } from 'vitest';
import { waveGoal } from '../src/sim/waves';
import { FIXED_DT, createSim } from '../src/sim/world';
import type { Input } from '../src/sim/entities';
import type { LevelData } from '../src/data/types';

const NO_INPUT: Input = { left: false, right: false, jump: false, down: false };

function makeWaveLevel(controllerXs: number[], wavebitXs: number[] = [0], wavebitY = -4.4056): LevelData {
  return {
    gravity: -9.81,
    viewHalfHeight: 10.584,
    waveParams: {
      waveHeight: 5,
      waveWidth: 5,
      k: 10,
      baseHeight: -4.52,
      controllerSpeed: 10,
      levelLength: 1500,
      wrapX: -20,
    },
    waveControllers: controllerXs.map((x, i) => ({
      id: 100 + i,
      x,
      y: -8.47,
      waveHeight: 5,
      waveWidth: 5,
      velocity: 10,
      baseHeight: -4.52,
      levelLength: 1500,
    })),
    entities: wavebitXs.map((x, i) => ({
      id: 1000 + i,
      kind: 'wavebit',
      isWaveBit: true,
      x,
      y: wavebitY,
      rotationDeg: 0,
      body: 'kinematic',
      mass: 100,
      hazard: false,
      gravityScale: 0,
      freezeX: true,
      freezeRotation: true,
      shapes: [{ kind: 'box', sensor: false, oneWay: false, offset: [0, 0], size: [1.3918, 10.2387] }],
    })),
  };
}

describe('waves', () => {
  it('computes pure Lorentzian waveGoal without baseHeight', () => {
    expect(waveGoal(0, [0])).toBe(5);
    expect(waveGoal(Math.sqrt(5), [0])).toBeCloseTo(2.5, 6);
    expect(waveGoal(0, [0, 0])).toBe(10);
    expect(waveGoal(100, [])).toBe(0);
    expect(waveGoal(2, [2], 8, 4)).toBe(8);
    expect(waveGoal(4, [2], 8, 4)).toBeCloseTo(4, 6);
  });

  it('moves wave controllers at 10 u/s and wraps controller past 1500 to -20', () => {
    const sim = createSim(makeWaveLevel([0, 1500.1], [0]));
    sim.step(NO_INPUT);
    expect(sim.waveControllers[0].x).toBeCloseTo(10 * FIXED_DT, 6);
    expect(sim.waveControllers[1].x).toBe(-20);

    for (let i = 0; i < 59; i++) {
      sim.step(NO_INPUT);
    }
    expect(sim.waveControllers[0].x).toBeCloseTo(10, 4);
  });

  it('settles a wavebit with no nearby controller within 0.05 of y = -4.52', () => {
    const sim = createSim(makeWaveLevel([-1000], [0], 2.0));
    for (let i = 0; i < 120; i++) {
      sim.step(NO_INPUT);
    }
    const wb = sim.getEntity(1000);
    expect(wb).toBeDefined();
    expect(Math.abs(wb!.y - -4.52)).toBeLessThan(0.05);
  });

  it('lifts a wavebit when a controller passes directly underneath it', () => {
    const sim = createSim(makeWaveLevel([0], [0], -4.52));
    for (let i = 0; i < 10; i++) {
      sim.step(NO_INPUT);
    }
    const wb = sim.getEntity(1000);
    expect(wb).toBeDefined();
    expect(wb!.y).toBeGreaterThan(-4.52 + 1.5);
  });

  it('pauses controller and wavebit motion when shop is open', () => {
    const sim = createSim(makeWaveLevel([0], [0], 0));
    sim.openShop();
    const startCtrlX = sim.waveControllers[0].x;
    const startWbY = sim.getEntity(1000)!.y;
    for (let i = 0; i < 30; i++) {
      sim.step({ left: true, right: false, jump: true, down: false });
    }
    expect(sim.waveControllers[0].x).toBe(startCtrlX);
    expect(sim.getEntity(1000)!.y).toBe(startWbY);
  });
});
