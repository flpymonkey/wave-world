import { describe, expect, it } from 'vitest';
import {
  MAX_PURCHASES,
  SAVE_KEY,
  buy,
  emptySave,
  load,
  price,
  save,
  type StorageLike,
} from '../src/sim/shop';
import { createSim } from '../src/sim/world';
import type { LevelData } from '../src/data/types';

function makeMemoryStorage(initial?: Record<string, string>): StorageLike & { data: Record<string, string> } {
  const data: Record<string, string> = { ...initial };
  return {
    data,
    getItem(k: string) {
      return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null;
    },
    setItem(k: string, v: string) {
      data[k] = v;
    },
  };
}

function makeMinimalLevel(): LevelData {
  return {
    gravity: -9.81,
    viewHalfHeight: 10.584,
    waveControllers: [],
    entities: [
      {
        id: 358,
        kind: 'char',
        tag: 6,
        layer: 9,
        x: 0,
        y: 5,
        rotationDeg: 0,
        body: 'dynamic',
        mass: 1,
        hazard: false,
        angularDrag: 50,
        gravityScale: 1,
        shapes: [
          { kind: 'box', sensor: false, oneWay: false, offset: [0.1569, 0], size: [1.9054, 2.7123] },
          { kind: 'box', sensor: true, oneWay: false, offset: [-0.2161, -1.3238], size: [1.0202, 0.3339] },
        ],
      },
    ],
  };
}

describe('shop', () => {
  it('computes exponential prices 10, 20, 40, 80, 160', () => {
    expect([0, 1, 2, 3, 4].map(price)).toEqual([10, 20, 40, 80, 160]);
    expect(MAX_PURCHASES).toBe(5);
  });

  it('rejects purchase when coins are too low without mutating state', () => {
    const state = emptySave();
    state.coins = 9;
    expect(buy(state, 'speed')).toBe(false);
    expect(state.coins).toBe(9);
    expect(state.bought.speed).toBe(0);
  });

  it('allows 5 purchases deducting exact prices and rejects the 6th', () => {
    const state = emptySave();
    state.coins = 1000;
    const expectedCosts = [10, 20, 40, 80, 160];
    let remaining = 1000;
    for (let i = 0; i < 5; i++) {
      expect(buy(state, 'jump')).toBe(true);
      remaining -= expectedCosts[i];
      expect(state.coins).toBe(remaining);
      expect(state.bought.jump).toBe(i + 1);
    }
    expect(buy(state, 'jump')).toBe(false);
    expect(state.coins).toBe(remaining);
    expect(state.bought.jump).toBe(5);
  });

  it('applies compounded upgrades on next run (2 speed purchases -> 8.5 * 1.5625)', () => {
    const state = emptySave();
    state.coins = 100;
    expect(buy(state, 'speed')).toBe(true);
    expect(buy(state, 'speed')).toBe(true);
    expect(buy(state, 'health')).toBe(true);
    expect(buy(state, 'jump')).toBe(true);

    const sim = createSim(makeMinimalLevel(), state);
    expect(sim.player.baseSpeed).toBeCloseTo(8.5 * 1.5625, 6);
    expect(sim.player.speed).toBeCloseTo(8.5 * 1.5625, 6);
    expect(sim.player.maxHealth).toBeCloseTo(100 * 1.25, 6);
    expect(sim.player.health).toBeCloseTo(100 * 1.25, 6);
    expect(sim.player.baseJumpForce).toBeCloseTo(11.2 * 1.25, 6);
    expect(sim.player.jumpForce).toBeCloseTo(11.2 * 1.25, 6);
    expect(sim.player.coins).toBe(state.coins);
  });

  it('updates stats when buying upgrades through sim.buyUpgrade', () => {
    const state = emptySave();
    state.coins = 50;
    const sim = createSim(makeMinimalLevel(), state);
    expect(sim.buyUpgrade('speed')).toBe(true);
    expect(sim.player.coins).toBe(40);
    expect(sim.shop.coins).toBe(40);
    expect(sim.player.baseSpeed).toBeCloseTo(8.5 * 1.25, 6);
    expect(sim.buyUpgrade('health')).toBe(true);
    expect(sim.player.maxHealth).toBeCloseTo(125, 6);
    expect(sim.player.coins).toBe(30);
    expect(sim.buyUpgrade('speed')).toBe(true);
    expect(sim.player.coins).toBe(10);
    expect(sim.buyUpgrade('speed')).toBe(false);
  });

  it('handles missing, null, corrupt JSON, wrong shape, and negative values safely', () => {
    expect(load(null)).toEqual(emptySave());
    expect(load(undefined)).toEqual(emptySave());
    expect(load(makeMemoryStorage())).toEqual(emptySave());
    expect(load(makeMemoryStorage({ [SAVE_KEY]: '{bad' }))).toEqual(emptySave());
    expect(load(makeMemoryStorage({ [SAVE_KEY]: 'null' }))).toEqual(emptySave());
    expect(load(makeMemoryStorage({ [SAVE_KEY]: '[]' }))).toEqual(emptySave());
    expect(load(makeMemoryStorage({ [SAVE_KEY]: JSON.stringify({ coins: 50, bought: 'nope' }) }))).toEqual(emptySave());
    expect(
      load(makeMemoryStorage({ [SAVE_KEY]: JSON.stringify({ coins: -10, bought: { jump: 1, health: 0, speed: 0 } }) })),
    ).toEqual(emptySave());
    expect(
      load(makeMemoryStorage({ [SAVE_KEY]: JSON.stringify({ coins: 10, bought: { jump: -1, health: 0, speed: 0 } }) })),
    ).toEqual(emptySave());
  });

  it('saves and loads valid save data and ignores throwing storage', () => {
    const store = makeMemoryStorage();
    const s = { coins: 42, bought: { jump: 2, health: 1, speed: 9 } };
    save(store, s);
    expect(load(store)).toEqual({ coins: 42, bought: { jump: 2, health: 1, speed: 5 } });

    const throwing: StorageLike = {
      getItem() {
        throw new Error('blocked');
      },
      setItem() {
        throw new Error('quota');
      },
    };
    expect(() => save(throwing, s)).not.toThrow();
    expect(load(throwing)).toEqual(emptySave());
  });
});
