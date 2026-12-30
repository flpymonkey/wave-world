import planck from 'planck';
import {
  degToRad,
  normalizeAngleDeg,
  radToDeg,
  type FixtureMeta,
  type Input,
  type SimEvent,
} from './entities';
import { computeUpgradedStats, type Save } from './shop';

export type PlayerAnimState = 'idle' | 'run' | 'jump' | 'fall';

export type PlayerState = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rotationDeg: number;
  health: number;
  maxHealth: number;
  speed: number;
  jumpForce: number;
  baseSpeed: number;
  baseJumpForce: number;
  grounded: boolean;
  facingRight: boolean;
  invulnerable: boolean;
  hurtImmune: boolean;
  alpha: number;
  shieldActive: boolean;
  speedBoostRemaining: number;
  jumpBoostRemaining: number;
  shieldRemaining: number;
  hurtCooldownRemaining: number;
  coins: number;
  isShopOpen: boolean;
  running: boolean;
  state: PlayerAnimState;
  airTime: number;
  groundedTime: number;
  moveDir: -1 | 0 | 1;
  bumpTimer: number;
  hurtAnimTimer: number;
};

export const BUMP_ANIM_SEC = 0.18;
export const HURT_ANIM_SEC = 0.34;
export const HURT_COOLDOWN_SEC = 3.0;
export const HURT_DAMAGE = 10;
export const POWERUP_DURATION_SEC = 5.0;
export const BOOST_MULTIPLIER = 1.5;
export const COYOTE_TIME_SEC = 0.12;
export const JUMP_BUFFER_SEC = 0.12;
export const JUMP_INSTANT_LIFT = 0.65;
export const CRUSH_GRACE_SEC = 0.30;
export const SELF_RIGHT_DEG_PER_STEP = 4;
export const WAVE_CREST_JUMP_RATIO = 0.35;
export const WAVE_CREST_JUMP_MAX = 2.2;
export const PLAYER_VX_DAMPING = 0.72;
export const PLAYER_MAX_RECOIL_VX = 4.5;

const TIMER_EPS = 1e-5;

function decrementTimer(t: number, dt: number): number {
  const next = t - dt;
  return next <= TIMER_EPS ? 0 : next;
}

export class PlayerController {
  readonly state: PlayerState;
  private body: planck.Body | null;
  private prevLeft = false;
  private prevRight = false;
  private prevJump = false;
  private lastDir: -1 | 0 | 1 = 0;
  private moveDir: -1 | 0 | 1 = 0;
  private coyoteRemaining = 0;
  private jumpBufferRemaining = 0;
  private crushTimer = 0;
  private lastGroundVy = 0;
  private wasGrounded = false;
  private airPeakFallVy = 0;

  constructor(body: planck.Body | null, initialX: number, initialY: number, initialRotDeg: number, save: Save) {
    this.body = body;
    const stats = computeUpgradedStats(save);
    this.state = {
      x: initialX,
      y: initialY,
      vx: 0,
      vy: 0,
      rotationDeg: normalizeAngleDeg(initialRotDeg),
      health: stats.maxHealth,
      maxHealth: stats.maxHealth,
      speed: stats.baseSpeed,
      jumpForce: stats.baseJumpForce,
      baseSpeed: stats.baseSpeed,
      baseJumpForce: stats.baseJumpForce,
      grounded: false,
      facingRight: true,
      invulnerable: false,
      hurtImmune: false,
      alpha: 1.0,
      shieldActive: false,
      speedBoostRemaining: 0,
      jumpBoostRemaining: 0,
      shieldRemaining: 0,
      hurtCooldownRemaining: 0,
      coins: save.coins,
      isShopOpen: false,
      running: false,
      state: 'idle',
      airTime: 0,
      groundedTime: 0,
      moveDir: 0,
      bumpTimer: 0,
      hurtAnimTimer: 0,
    };
  }

  getBody(): planck.Body | null {
    return this.body;
  }

  recomputeEffectiveStats(): void {
    this.state.speed = this.state.baseSpeed * (this.state.speedBoostRemaining > 0 ? BOOST_MULTIPLIER : 1);
    this.state.jumpForce =
      this.state.baseJumpForce * (this.state.jumpBoostRemaining > 0 ? BOOST_MULTIPLIER : 1);
    this.state.shieldActive = this.state.shieldRemaining > 0;
    this.state.invulnerable = this.state.shieldActive;
    this.state.hurtImmune = this.state.hurtCooldownRemaining > 0;
    this.state.alpha = this.state.hurtImmune ? 0.3 : 1.0;
  }

  applyUpgrades(save: Save): void {
    const stats = computeUpgradedStats(save);
    this.state.maxHealth = stats.maxHealth;
    this.state.baseJumpForce = stats.baseJumpForce;
    this.state.baseSpeed = stats.baseSpeed;
    this.state.coins = save.coins;
    this.recomputeEffectiveStats();
  }

  tickTimers(dt: number): void {
    this.state.speedBoostRemaining = decrementTimer(this.state.speedBoostRemaining, dt);
    this.state.jumpBoostRemaining = decrementTimer(this.state.jumpBoostRemaining, dt);
    this.state.shieldRemaining = decrementTimer(this.state.shieldRemaining, dt);
    this.state.hurtCooldownRemaining = decrementTimer(this.state.hurtCooldownRemaining, dt);
    this.state.bumpTimer = decrementTimer(this.state.bumpTimer, dt);
    this.state.hurtAnimTimer = decrementTimer(this.state.hurtAnimTimer, dt);
    this.coyoteRemaining = decrementTimer(this.coyoteRemaining, dt);
    this.jumpBufferRemaining = decrementTimer(this.jumpBufferRemaining, dt);
    if (!this.state.grounded && this.coyoteRemaining === 0) {
      this.lastGroundVy = 0;
    }
    this.recomputeEffectiveStats();
  }

  triggerBump(duration = BUMP_ANIM_SEC): void {
    this.state.bumpTimer = Math.max(this.state.bumpTimer, duration);
  }

  applySpeedBoost(): void {
    this.state.speedBoostRemaining = POWERUP_DURATION_SEC;
    this.recomputeEffectiveStats();
  }

  applyJumpBoost(): void {
    this.state.jumpBoostRemaining = POWERUP_DURATION_SEC;
    this.recomputeEffectiveStats();
  }

  applyShieldBoost(): void {
    this.state.shieldRemaining = POWERUP_DURATION_SEC;
    this.recomputeEffectiveStats();
  }

  applyPreStepMotion(input: Input, dt: number, events: SimEvent[]): boolean {
    const leftJustPressed = input.left && !this.prevLeft;
    const rightJustPressed = input.right && !this.prevRight;
    const jumpJustPressed = input.jump && !this.prevJump;

    if (leftJustPressed) {
      this.lastDir = -1;
      this.state.facingRight = false;
    }
    if (rightJustPressed) {
      this.lastDir = 1;
      this.state.facingRight = true;
    }

    let moveDir: -1 | 0 | 1 = 0;
    if (input.left && input.right) {
      moveDir = this.lastDir === 0 ? 1 : this.lastDir;
      this.state.facingRight = moveDir > 0;
    } else if (input.left) {
      moveDir = -1;
      this.state.facingRight = false;
    } else if (input.right) {
      moveDir = 1;
      this.state.facingRight = true;
    }

    this.moveDir = moveDir;
    this.state.moveDir = moveDir;
    this.prevLeft = input.left;
    this.prevRight = input.right;
    this.prevJump = input.jump;

    if (jumpJustPressed) {
      this.jumpBufferRemaining = JUMP_BUFFER_SEC;
    }

    let jumped = false;
    const canJump =
      this.jumpBufferRemaining > 0 && (this.state.grounded || this.coyoteRemaining > 0);

    if (!this.body) {
      if (moveDir !== 0) {
        this.state.x += moveDir * this.state.speed * dt;
      }
      if (canJump) {
        const waveBoost = Math.min(
          WAVE_CREST_JUMP_MAX,
          Math.max(0, this.lastGroundVy) * WAVE_CREST_JUMP_RATIO,
        );
        this.state.grounded = false;
        this.state.bumpTimer = 0;
        this.coyoteRemaining = 0;
        this.jumpBufferRemaining = 0;
        this.lastGroundVy = 0;
        this.state.y += JUMP_INSTANT_LIFT;
        this.state.vy = this.state.jumpForce + waveBoost;
        jumped = true;
        events.push({ type: 'jump', x: this.state.x, y: this.state.y });
        if (waveBoost >= 0.45) {
          events.push({
            type: 'superhop',
            x: this.state.x,
            y: this.state.y,
            intensity: Math.min(1, waveBoost / WAVE_CREST_JUMP_MAX),
          });
        }
      }
      return jumped;
    }

    const pos = this.body.getPosition().clone();
    let changedPos = false;
    if (moveDir !== 0) {
      pos.x += moveDir * this.state.speed * dt;
      changedPos = true;
    }

    let waveBoost = 0;
    if (canJump) {
      waveBoost = Math.min(
        WAVE_CREST_JUMP_MAX,
        Math.max(0, this.lastGroundVy) * WAVE_CREST_JUMP_RATIO,
      );
      this.state.grounded = false;
      this.state.bumpTimer = 0;
      this.coyoteRemaining = 0;
      this.jumpBufferRemaining = 0;
      this.lastGroundVy = 0;
      pos.y += JUMP_INSTANT_LIFT;
      changedPos = true;
      jumped = true;
      events.push({ type: 'jump', x: pos.x, y: pos.y });
      if (waveBoost >= 0.45) {
        events.push({
          type: 'superhop',
          x: pos.x,
          y: pos.y,
          intensity: Math.min(1, waveBoost / WAVE_CREST_JUMP_MAX),
        });
      }
    }

    if (changedPos) {
      this.body.setTransform(pos, this.body.getAngle());
    }
    if (jumped) {
      const vel = this.body.getLinearVelocity();
      // Clamp downward velocity before applying impulse so coyote/buffered jumps preserve height.
      if (vel.y < 0) {
        this.body.setLinearVelocity(new planck.Vec2(vel.x, 0));
      }
      this.body.applyLinearImpulse(
        new planck.Vec2(0, this.state.jumpForce + waveBoost),
        this.body.getWorldCenter(),
        true,
      );
    }
    this.body.setAwake(true);

    return jumped;
  }

  /**
   * Self-rights tilt toward upright and applies crush grace before draining HP:
   * - rotDeg < -10 -> +SELF_RIGHT_DEG_PER_STEP deg
   * - rotDeg > 10  -> -SELF_RIGHT_DEG_PER_STEP deg
   * - |rotDeg| > 86 for >= CRUSH_GRACE_SEC -> lose 1 HP/step (clamped >= 0; triggers shop at 0)
   */
  applySelfRighting(dt: number): boolean {
    let rotDeg = this.body
      ? normalizeAngleDeg(radToDeg(this.body.getAngle()))
      : normalizeAngleDeg(this.state.rotationDeg);

    const crushed = Math.abs(rotDeg) > 86;

    if (rotDeg < -10) {
      rotDeg += SELF_RIGHT_DEG_PER_STEP;
      if (this.body) {
        this.body.setTransform(this.body.getPosition(), degToRad(rotDeg));
        this.body.setAwake(true);
      }
    } else if (rotDeg > 10) {
      rotDeg -= SELF_RIGHT_DEG_PER_STEP;
      if (this.body) {
        this.body.setTransform(this.body.getPosition(), degToRad(rotDeg));
        this.body.setAwake(true);
      }
    }

    this.state.rotationDeg = normalizeAngleDeg(rotDeg);

    if (crushed) {
      this.crushTimer += dt;
      if (this.crushTimer >= CRUSH_GRACE_SEC - 1e-6) {
        this.state.health = Math.max(0, this.state.health - 1);
        if (this.state.health === 0) {
          return true;
        }
      }
    } else {
      this.crushTimer = 0;
    }
    return false;
  }

  tryTakeHazardDamage(): { damaged: boolean; died: boolean } {
    if (this.state.hurtCooldownRemaining > 0 || this.state.shieldActive) {
      return { damaged: false, died: false };
    }
    this.state.health = Math.max(0, this.state.health - HURT_DAMAGE);
    this.state.hurtCooldownRemaining = HURT_COOLDOWN_SEC;
    this.state.hurtAnimTimer = HURT_ANIM_SEC;
    this.recomputeEffectiveStats();
    return {
      damaged: true,
      died: this.state.health === 0,
    };
  }

  updateGrounded(
    footContacts: Set<planck.Fixture>,
    prevBottomY: number,
    jumpedThisStep: boolean,
    events?: SimEvent[],
    dt = 1 / 60,
  ): void {
    if (jumpedThisStep) {
      this.state.grounded = false;
      this.state.airTime = dt;
      this.state.groundedTime = 0;
      this.coyoteRemaining = 0;
      this.lastGroundVy = 0;
      this.wasGrounded = false;
      this.airPeakFallVy = 0;
      return;
    }

    const vy = this.body ? this.body.getLinearVelocity().y : this.state.vy;
    let grounded = false;
    let maxGroundVy = 0;

    for (const fixture of footContacts) {
      const meta = fixture.getUserData() as FixtureMeta | null;
      if (!meta) continue;
      if (meta.pickupKind !== undefined || meta.isChasingWave || meta.isKillZone || meta.isPlayer) {
        continue;
      }
      if (meta.isOneWay) {
        const platTopY = fixture.getBody().getPosition().y + meta.topRelY;
        const movingUp = vy > 0.05;
        const cameFromAbove = prevBottomY >= platTopY - 0.08;
        if (movingUp || !cameFromAbove) continue;
      }
      grounded = true;
      const groundVy = fixture.getBody().getLinearVelocity().y;
      if (groundVy > maxGroundVy) {
        maxGroundVy = groundVy;
      }
    }

    if (!grounded) {
      this.airPeakFallVy = Math.min(this.airPeakFallVy, vy);
    } else if (!this.wasGrounded && this.airPeakFallVy < -3.5) {
      if (events) {
        const pos = this.body ? this.body.getPosition() : null;
        events.push({
          type: 'land',
          x: pos ? pos.x : this.state.x,
          y: (pos ? pos.y : this.state.y) - 1.3,
          intensity: Math.min(1, Math.abs(this.airPeakFallVy) / 14),
        });
      }
      this.airPeakFallVy = 0;
    } else {
      this.airPeakFallVy = 0;
    }
    this.wasGrounded = grounded;

    this.state.grounded = grounded;
    if (grounded) {
      this.state.airTime = 0;
      this.state.groundedTime += dt;
      this.coyoteRemaining = COYOTE_TIME_SEC;
      this.lastGroundVy = Math.max(0, maxGroundVy);
    } else {
      this.state.airTime += dt;
      this.state.groundedTime = 0;
      if (this.coyoteRemaining === 0) {
        this.lastGroundVy = 0;
      }
    }
  }

  dampHorizontalVelocity(): void {
    if (!this.body) return;
    const vel = this.body.getLinearVelocity();
    let vx = vel.x * PLAYER_VX_DAMPING;
    if (Math.abs(vx) < 0.05) {
      vx = 0;
    } else {
      vx = Math.max(-PLAYER_MAX_RECOIL_VX, Math.min(PLAYER_MAX_RECOIL_VX, vx));
    }
    if (vx !== vel.x) {
      this.body.setLinearVelocity(new planck.Vec2(vx, vel.y));
    }
  }

  syncFromBody(): void {
    if (this.body) {
      const pos = this.body.getPosition();
      const vel = this.body.getLinearVelocity();
      this.state.x = pos.x;
      this.state.y = pos.y;
      this.state.vx = vel.x;
      this.state.vy = vel.y;
      this.state.rotationDeg = normalizeAngleDeg(radToDeg(this.body.getAngle()));
    }

    this.state.running = this.moveDir !== 0 && this.state.grounded;
    if (!this.state.grounded) {
      this.state.state = this.state.vy < -1.0 ? 'fall' : 'jump';
    } else if (this.moveDir !== 0) {
      this.state.state = 'run';
    } else {
      this.state.state = 'idle';
    }
  }
}
