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
};

export const HURT_COOLDOWN_SEC = 3.0;
export const HURT_DAMAGE = 10;
export const POWERUP_DURATION_SEC = 5.0;
export const BOOST_MULTIPLIER = 1.5;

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
    this.recomputeEffectiveStats();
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
    this.prevLeft = input.left;
    this.prevRight = input.right;
    this.prevJump = input.jump;

    let jumped = false;

    if (!this.body) {
      if (moveDir !== 0) {
        this.state.x += moveDir * this.state.speed * dt;
      }
      if (jumpJustPressed && this.state.grounded) {
        this.state.grounded = false;
        this.state.y += 1.0;
        this.state.vy = this.state.jumpForce;
        jumped = true;
        events.push({ type: 'jump' });
      }
      return jumped;
    }

    const pos = this.body.getPosition().clone();
    let changedPos = false;
    if (moveDir !== 0) {
      pos.x += moveDir * this.state.speed * dt;
      changedPos = true;
    }

    if (jumpJustPressed && this.state.grounded) {
      this.state.grounded = false;
      pos.y += 1.0;
      changedPos = true;
      jumped = true;
      events.push({ type: 'jump' });
    }

    if (changedPos) {
      this.body.setTransform(pos, this.body.getAngle());
    }
    if (jumped) {
      this.body.applyLinearImpulse(
        new planck.Vec2(0, this.state.jumpForce),
        this.body.getWorldCenter(),
        true,
      );
    }
    this.body.setAwake(true);

    return jumped;
  }

  /**
   * Mirrors PhysicsTest.cs:
   * - rotDeg < -10 -> +3 deg
   * - rotDeg > 10  -> -3 deg
   * - |rotDeg| > 86 -> lose 1 HP/step (clamped >= 0; triggers shop at 0)
   */
  applySelfRighting(): boolean {
    let rotDeg = this.body
      ? normalizeAngleDeg(radToDeg(this.body.getAngle()))
      : normalizeAngleDeg(this.state.rotationDeg);

    const crushed = Math.abs(rotDeg) > 86;

    if (rotDeg < -10) {
      rotDeg += 3;
      if (this.body) {
        this.body.setTransform(this.body.getPosition(), degToRad(rotDeg));
        this.body.setAwake(true);
      }
    } else if (rotDeg > 10) {
      rotDeg -= 3;
      if (this.body) {
        this.body.setTransform(this.body.getPosition(), degToRad(rotDeg));
        this.body.setAwake(true);
      }
    }

    this.state.rotationDeg = normalizeAngleDeg(rotDeg);

    if (crushed) {
      this.state.health = Math.max(0, this.state.health - 1);
      if (this.state.health === 0) {
        return true;
      }
    }
    return false;
  }

  tryTakeHazardDamage(): { damaged: boolean; died: boolean } {
    if (this.state.hurtCooldownRemaining > 0 || this.state.shieldActive) {
      return { damaged: false, died: false };
    }
    this.state.health = Math.max(0, this.state.health - HURT_DAMAGE);
    this.state.hurtCooldownRemaining = HURT_COOLDOWN_SEC;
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
  ): void {
    if (jumpedThisStep) {
      this.state.grounded = false;
      return;
    }

    const vy = this.body ? this.body.getLinearVelocity().y : this.state.vy;
    let grounded = false;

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
      break;
    }

    this.state.grounded = grounded;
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
