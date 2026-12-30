import { describe, expect, it } from 'vitest';
import { BASE_RUN_SPEED, type PlayerState } from '../src/sim';
import { PlayerAnimator } from '../src/view/PlayerAnimator';
import { HERO_ANIM_CLIPS, HERO_SPRITE_KEYS } from '../src/view/heroAnims';

const DT = 1 / 60;

function makePlayer(overrides: Partial<PlayerState> = {}): PlayerState {
  return {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    rotationDeg: 0,
    health: 100,
    maxHealth: 100,
    speed: BASE_RUN_SPEED,
    jumpForce: 11.2,
    baseSpeed: BASE_RUN_SPEED,
    baseJumpForce: 11.2,
    grounded: true,
    facingRight: true,
    invulnerable: false,
    hurtImmune: false,
    alpha: 1,
    shieldActive: false,
    speedBoostRemaining: 0,
    jumpBoostRemaining: 0,
    shieldRemaining: 0,
    hurtCooldownRemaining: 0,
    coins: 0,
    isShopOpen: false,
    running: false,
    state: 'idle',
    airTime: 0,
    groundedTime: 1,
    moveDir: 0,
    bumpTimer: 0,
    hurtAnimTimer: 0,
    ...overrides,
  };
}

describe('heroAnims manifest', () => {
  it('defines 32 unique hero sprite keys and 9 matching clips', () => {
    expect(HERO_SPRITE_KEYS).toHaveLength(32);
    expect(new Set(HERO_SPRITE_KEYS).size).toBe(32);
    expect(HERO_ANIM_CLIPS).toHaveLength(9);

    const spriteSet = new Set(HERO_SPRITE_KEYS);
    for (const clip of HERO_ANIM_CLIPS) {
      expect(clip.frames.length).toBeGreaterThanOrEqual(2);
      for (const frame of clip.frames) {
        expect(spriteSet.has(frame)).toBe(true);
      }
    }

    const fallClip = HERO_ANIM_CLIPS.find((clip) => clip.key === 'hero_fall');
    expect(fallClip?.repeat).toBe(0);
  });
});

describe('PlayerAnimator', () => {
  it('transitions smoothly through idle -> run -> jump_rise -> jump_apex -> fall -> land -> run', () => {
    const anim = new PlayerAnimator();

    let out = anim.update(makePlayer(), DT);
    expect(out.state).toBe('idle');
    expect(out.clip).toBe('hero_idle');
    expect(out.clipChanged).toBe(true);

    out = anim.update(makePlayer({ moveDir: 1, running: true }), DT);
    expect(out.state).toBe('run');
    expect(out.clip).toBe('hero_run');
    expect(out.clipChanged).toBe(true);

    anim.onEvents([{ type: 'jump', x: 0, y: 0 }], true);
    out = anim.update(
      makePlayer({ moveDir: 1, grounded: false, airTime: DT, vy: 11.2 }),
      DT,
    );
    expect(out.state).toBe('jump_rise');
    expect(out.clip).toBe('hero_jump_rise');
    expect(out.scaleX).toBeLessThan(1);
    expect(out.scaleY).toBeGreaterThan(1);

    out = anim.update(
      makePlayer({ moveDir: 1, grounded: false, airTime: 0.35, vy: 0.5 }),
      DT,
    );
    expect(out.state).toBe('jump_apex');
    expect(out.clip).toBe('hero_jump_apex');

    out = anim.update(
      makePlayer({ moveDir: 1, grounded: false, airTime: 0.65, vy: -6.0 }),
      DT,
    );
    expect(out.state).toBe('fall');
    expect(out.clip).toBe('hero_fall');

    anim.onEvents([{ type: 'land', intensity: 0.8 }], true);
    out = anim.update(
      makePlayer({ moveDir: 1, grounded: true, airTime: 0, groundedTime: DT, vy: 0 }),
      DT,
    );
    expect(out.state).toBe('land');
    expect(out.clip).toBe('hero_land');
    expect(out.scaleX).toBeGreaterThan(1);
    expect(out.scaleY).toBeLessThan(1);

    // Advance past 0.11s land duration back into run
    for (let i = 0; i < 8; i++) {
      out = anim.update(
        makePlayer({ moveDir: 1, grounded: true, airTime: 0, groundedTime: (i + 2) * DT, vy: 0 }),
        DT,
      );
    }
    expect(out.state).toBe('run');
    expect(out.clip).toBe('hero_run');
  });

  it('ignores brief 3-step wave-crest contact drops while running (anti-flicker)', () => {
    const anim = new PlayerAnimator();
    anim.update(makePlayer({ moveDir: 1, grounded: true }), DT);

    for (let step = 1; step <= 3; step++) {
      const out = anim.update(
        makePlayer({
          moveDir: 1,
          grounded: false,
          airTime: step * DT,
          groundedTime: 0,
          vy: -0.6,
        }),
        DT,
      );
      expect(out.state).toBe('run');
      expect(out.clipChanged).toBe(false);
    }

    // Re-ground after brief wave dip without triggering land clip
    const recovered = anim.update(
      makePlayer({ moveDir: 1, grounded: true, airTime: 0, groundedTime: DT, vy: 0 }),
      DT,
    );
    expect(recovered.state).toBe('run');
  });

  it('scales run cadence by sqrt(speed / 8.5) and clamps to [0.78, 1.75]', () => {
    const anim = new PlayerAnimator();

    const base = anim.update(makePlayer({ moveDir: 1, speed: 8.5 }), DT);
    expect(base.timeScale).toBeCloseTo(1.0, 5);

    const boosted = anim.update(makePlayer({ moveDir: 1, speed: 12.75 }), DT);
    expect(boosted.timeScale).toBeCloseTo(Math.sqrt(12.75 / 8.5), 4);
    expect(boosted.timeScale).toBeCloseTo(1.2247, 3);

    const maxed = anim.update(makePlayer({ moveDir: 1, speed: 38.91 }), DT);
    expect(maxed.timeScale).toBe(1.75);

    const slow = anim.update(makePlayer({ moveDir: 1, speed: 1.0 }), DT);
    expect(slow.timeScale).toBe(0.78);
  });

  it('preserves runPhase seamlessly across bump and land interruptions and resets on reset()', () => {
    const anim = new PlayerAnimator();

    // Run for 18 ticks (0.30s * 16/12 = 0.40 of cycle)
    for (let i = 0; i < 18; i++) {
      anim.update(makePlayer({ moveDir: 1, speed: BASE_RUN_SPEED }), DT);
    }
    const expectedPhase = (18 * DT * (16 / 12)) % 1;

    // Interrupt with bump
    const bumpOut = anim.update(makePlayer({ moveDir: 1, bumpTimer: 0.18 }), DT);
    expect(bumpOut.state).toBe('bump');

    // Return to run — startProgress should preserve exact accumulated runPhase
    const afterBump = anim.update(makePlayer({ moveDir: 1, bumpTimer: 0 }), DT);
    expect(afterBump.state).toBe('run');
    expect(afterBump.clipChanged).toBe(true);
    expect(afterBump.startProgress).toBeCloseTo(expectedPhase, 4);

    // Advance more steps, interrupt with land event, resume run
    for (let i = 0; i < 12; i++) {
      anim.update(makePlayer({ moveDir: 1, speed: BASE_RUN_SPEED }), DT);
    }
    const expectedPhase2 = ((18 + 13) * DT * (16 / 12)) % 1;

    anim.onEvents([{ type: 'land', intensity: 0.6 }], true);
    const landOut = anim.update(makePlayer({ moveDir: 1 }), DT);
    expect(landOut.state).toBe('land');

    let resumed = landOut;
    for (let i = 0; i < 8; i++) {
      resumed = anim.update(makePlayer({ moveDir: 1 }), DT);
      if (resumed.state === 'run') break;
    }
    expect(resumed.state).toBe('run');
    expect(resumed.clipChanged).toBe(true);
    expect(resumed.startProgress).toBeCloseTo(expectedPhase2, 4);

    // Reset clears saved runPhase back to 0
    anim.reset();
    const afterReset = anim.update(makePlayer({ moveDir: 1 }), DT);
    expect(afterReset.state).toBe('run');
    expect(afterReset.startProgress).toBe(0);
  });

  it('enforces priority stack (hurt > tumble > bump > air > land > run > idle) and tumble hysteresis', () => {
    const anim = new PlayerAnimator();

    // Tumble enters above 24 deg, holds at 20 deg, exits below 16 deg
    let out = anim.update(makePlayer({ moveDir: 1, rotationDeg: 25 }), DT);
    expect(out.state).toBe('tumble');

    out = anim.update(makePlayer({ moveDir: 1, rotationDeg: 20, bumpTimer: 0.18 }), DT);
    expect(out.state).toBe('tumble');

    // Hurt overrides tumble and applies coral flash tint
    anim.onEvents([{ type: 'hurt' }], true);
    out = anim.update(
      makePlayer({ moveDir: 1, rotationDeg: 35, bumpTimer: 0.18, hurtAnimTimer: 0.34 }),
      DT,
    );
    expect(out.state).toBe('hurt');
    expect(out.tintHex).toBe(0xffb4a2);

    // After hurt expires, still tilted 20 deg -> returns to tumble
    out = anim.update(makePlayer({ moveDir: 1, rotationDeg: 20, hurtAnimTimer: 0 }), DT);
    expect(out.state).toBe('tumble');

    // Drop below 16 deg -> exits tumble cleanly
    out = anim.update(makePlayer({ moveDir: 1, rotationDeg: 15, bumpTimer: 0.15 }), DT);
    expect(out.state).toBe('bump');

    // Jump cancels bump immediately even on same tick
    anim.onEvents([{ type: 'jump' }], true);
    out = anim.update(
      makePlayer({ moveDir: 1, rotationDeg: 0, bumpTimer: 0.15, grounded: false, airTime: DT, vy: 11.2 }),
      DT,
    );
    expect(out.state).toBe('jump_rise');
  });

  it('applies turn-around pop, speed-boost lean, and freezes cleanly when dt = 0', () => {
    const anim = new PlayerAnimator();
    anim.update(makePlayer({ moveDir: 1, facingRight: true, speedBoostRemaining: 2 }), DT);

    // Flip facing direction
    const flipped = anim.update(
      makePlayer({ moveDir: -1, facingRight: false, speedBoostRemaining: 2 }),
      DT,
    );
    expect(flipped.scaleX).toBeLessThan(0.95);
    expect(flipped.scaleY).toBeGreaterThan(1.01);

    // Freeze at dt = 0
    const frozen = anim.update(
      makePlayer({ moveDir: -1, facingRight: false, speedBoostRemaining: 2 }),
      0,
    );
    expect(frozen.scaleX).toBe(flipped.scaleX);
    expect(frozen.scaleY).toBe(flipped.scaleY);
    expect(frozen.leanDeg).toBe(flipped.leanDeg);
  });

  it('still renders land state and hurt coral flash on a 0.25s frame hitch', () => {
    const anim = new PlayerAnimator();
    anim.update(makePlayer({ moveDir: 1, grounded: false, airTime: 0.4, vy: -5 }), DT);

    anim.onEvents([{ type: 'land', intensity: 0.7 }], true);
    const landed = anim.update(makePlayer({ moveDir: 1, grounded: true, airTime: 0, vy: 0 }), 0.25);
    expect(landed.state).toBe('land');

    const afterLand = anim.update(makePlayer({ moveDir: 1, grounded: true, airTime: 0, vy: 0 }), DT);
    expect(afterLand.state).toBe('run');

    anim.onEvents([{ type: 'hurt' }], true);
    const hurt = anim.update(makePlayer({ moveDir: 1, hurtAnimTimer: 0.34 }), 0.25);
    expect(hurt.state).toBe('hurt');
    expect(hurt.tintHex).toBe(0xffb4a2);
  });

  it('keeps alpha >= 0.9 during hurtAnimTimer > 0 and falls back to player.alpha afterwards', () => {
    const anim = new PlayerAnimator();

    anim.onEvents([{ type: 'hurt' }], true);
    const hurting = anim.update(
      makePlayer({ moveDir: 1, alpha: 0.3, hurtImmune: true, hurtAnimTimer: 0.34 }),
      DT,
    );
    expect(hurting.state).toBe('hurt');
    expect(hurting.alpha).toBeGreaterThanOrEqual(0.9);
    expect(hurting.alpha).toBe(0.95);

    const postHurt = anim.update(
      makePlayer({ moveDir: 1, alpha: 0.3, hurtImmune: true, hurtAnimTimer: 0 }),
      DT,
    );
    expect(postHurt.state).toBe('run');
    expect(postHurt.alpha).toBe(0.3);
  });

  it('targets 0 deg lean on fall while retaining dynamic lean on jump_rise and jump_apex', () => {
    const anim = new PlayerAnimator();

    const rising = anim.update(
      makePlayer({ moveDir: 1, facingRight: true, grounded: false, airTime: 0.1, vy: 8 }),
      DT,
    );
    expect(rising.state).toBe('jump_rise');
    expect(rising.leanDeg).toBeLessThan(0);

    const apex = anim.update(
      makePlayer({ moveDir: 1, facingRight: true, grounded: false, airTime: 0.3, vy: 2 }),
      DT,
    );
    expect(apex.state).toBe('jump_apex');
    expect(apex.leanDeg).toBeLessThan(0);

    // Hold fall long enough to settle cleanly toward targetLeanDeg = 0
    let falling = apex;
    for (let i = 0; i < 60; i++) {
      falling = anim.update(
        makePlayer({ moveDir: 1, facingRight: true, grounded: false, airTime: 0.6 + i * DT, vy: -8 }),
        DT,
      );
    }
    expect(falling.state).toBe('fall');
    expect(Math.abs(falling.leanDeg)).toBeLessThan(0.01);
  });
});
