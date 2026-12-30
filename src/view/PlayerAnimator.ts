import { BASE_RUN_SPEED, type PlayerState, type SimEvent } from '../sim';

export type HeroAnimState =
  | 'idle'
  | 'run'
  | 'jump_rise'
  | 'jump_apex'
  | 'fall'
  | 'land'
  | 'bump'
  | 'hurt'
  | 'tumble';

export type PlayerAnimatorOutput = {
  state: HeroAnimState;
  clip: string;
  clipChanged: boolean;
  restartClip: boolean;
  startProgress: number;
  timeScale: number;
  scaleX: number;
  scaleY: number;
  leanDeg: number;
  tintHex: number | null;
  alpha: number;
};

const CLIP_BY_STATE: Record<HeroAnimState, string> = {
  idle: 'hero_idle',
  run: 'hero_run',
  jump_rise: 'hero_jump_rise',
  jump_apex: 'hero_jump_apex',
  fall: 'hero_fall',
  land: 'hero_land',
  bump: 'hero_bump',
  hurt: 'hero_hurt',
  tumble: 'hero_tumble',
};

const RUN_BASE_FPS = 16;
const RUN_FRAME_COUNT = 12;
const RUN_TIME_SCALE_MIN = 0.78;
const RUN_TIME_SCALE_MAX = 1.75;
const TUMBLE_ENTER_DEG = 24;
const TUMBLE_EXIT_DEG = 16;
const AIR_ENTER_SEC = 0.085;
const AIR_FAST_FALL_VY = -2.6;
const APEX_VY_BAND = 2.8;
const LAND_ANIM_SEC = 0.11;
const LAND_FALLBACK_AIR_SEC = 0.14;
const HURT_FLASH_SEC = 0.18;
const HURT_FLASH_HEX = 0xffb4a2;
const SCALE_DAMP_RATE = 15;
const LEAN_DAMP_RATE = 12;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export class PlayerAnimator {
  private currentState: HeroAnimState = 'idle';
  private hasInitialized = false;
  private inTumble = false;
  private forcedAirFromJump = false;
  private launchedThisTick = false;
  private retriggerLand = false;
  private retriggerBump = false;
  private landTimer = 0;
  private hurtFlashTimer = 0;
  private prevGrounded = false;
  private prevAirTime = 0;
  private prevFacingRight: boolean | null = null;
  private runPhase = 0;
  private scaleX = 1;
  private scaleY = 1;
  private leanDeg = 0;

  reset(): void {
    this.currentState = 'idle';
    this.hasInitialized = false;
    this.inTumble = false;
    this.forcedAirFromJump = false;
    this.launchedThisTick = false;
    this.retriggerLand = false;
    this.retriggerBump = false;
    this.landTimer = 0;
    this.hurtFlashTimer = 0;
    this.prevGrounded = false;
    this.prevAirTime = 0;
    this.prevFacingRight = null;
    this.runPhase = 0;
    this.scaleX = 1;
    this.scaleY = 1;
    this.leanDeg = 0;
  }

  onEvents(events: readonly SimEvent[], facingRight: boolean): void {
    void facingRight;
    for (const ev of events) {
      if (ev.type === 'jump') {
        this.forcedAirFromJump = true;
        this.launchedThisTick = true;
        this.landTimer = 0;
        this.scaleX = 0.86;
        this.scaleY = 1.16;
      } else if (ev.type === 'superhop') {
        this.forcedAirFromJump = true;
        this.launchedThisTick = true;
        this.landTimer = 0;
        this.scaleX = 0.80;
        this.scaleY = 1.24;
      } else if (ev.type === 'land') {
        const k = clamp(ev.intensity ?? 0.5, 0, 1);
        this.landTimer = LAND_ANIM_SEC;
        this.retriggerLand = true;
        this.scaleX = 1 + 0.18 * k;
        this.scaleY = 1 - 0.16 * k;
      } else if (ev.type === 'hurt') {
        this.hurtFlashTimer = HURT_FLASH_SEC;
        this.scaleX = 1.12;
        this.scaleY = 0.90;
      } else if (ev.type === 'bump') {
        this.retriggerBump = true;
        this.scaleX = 0.91;
        this.scaleY = 1.08;
      }
    }
  }

  update(player: PlayerState, dt: number): PlayerAnimatorOutput {
    const safeDt = Math.max(0, dt);

    if (this.forcedAirFromJump && player.grounded && player.vy <= APEX_VY_BAND && !this.launchedThisTick) {
      this.forcedAirFromJump = false;
    }

    if (
      !this.launchedThisTick &&
      !this.prevGrounded &&
      player.grounded &&
      this.prevAirTime >= LAND_FALLBACK_AIR_SEC &&
      this.landTimer <= 0
    ) {
      this.landTimer = LAND_ANIM_SEC;
      this.retriggerLand = true;
    }

    const absRot = Math.abs(player.rotationDeg);
    if (!this.inTumble && absRot > TUMBLE_ENTER_DEG) {
      this.inTumble = true;
    } else if (this.inTumble && absRot < TUMBLE_EXIT_DEG) {
      this.inTumble = false;
    }

    const airborne =
      this.forcedAirFromJump ||
      player.airTime >= AIR_ENTER_SEC ||
      (!player.grounded && player.vy < AIR_FAST_FALL_VY);

    let nextState: HeroAnimState;
    if (player.hurtAnimTimer > 0) {
      nextState = 'hurt';
    } else if (this.inTumble) {
      nextState = 'tumble';
    } else if (!this.launchedThisTick && player.bumpTimer > 0) {
      nextState = 'bump';
    } else if (airborne) {
      if (player.vy > APEX_VY_BAND) {
        nextState = 'jump_rise';
      } else if (player.vy >= -APEX_VY_BAND) {
        nextState = 'jump_apex';
      } else {
        nextState = 'fall';
      }
    } else if (this.landTimer > 0) {
      nextState = 'land';
    } else if (player.moveDir !== 0) {
      nextState = 'run';
    } else {
      nextState = 'idle';
    }

    const prevState = this.currentState;
    const clipChanged = !this.hasInitialized || nextState !== prevState;
    if (nextState === 'hurt' && (clipChanged || !this.hasInitialized) && this.hurtFlashTimer <= 0) {
      this.hurtFlashTimer = HURT_FLASH_SEC;
    }

    let restartClip = false;
    if (!clipChanged) {
      if (nextState === 'land' && this.retriggerLand) restartClip = true;
      else if (nextState === 'bump' && this.retriggerBump) restartClip = true;
      else if (nextState === 'jump_rise' && this.launchedThisTick) restartClip = true;
    }

    const runTimeScale = clamp(
      Math.sqrt(Math.max(0, player.speed) / BASE_RUN_SPEED),
      RUN_TIME_SCALE_MIN,
      RUN_TIME_SCALE_MAX,
    );

    let startProgress = 0;
    if (nextState === 'run') {
      if (clipChanged) {
        startProgress = this.runPhase;
      }
      if (safeDt > 0) {
        this.runPhase =
          (this.runPhase + safeDt * (RUN_BASE_FPS / RUN_FRAME_COUNT) * runTimeScale) % 1;
      }
    }

    if (
      this.prevFacingRight !== null &&
      player.facingRight !== this.prevFacingRight &&
      !this.launchedThisTick
    ) {
      this.scaleX = 0.88;
      this.scaleY = 1.06;
    }
    this.prevFacingRight = player.facingRight;

    const facingSign = player.facingRight ? 1 : -1;
    let targetLeanDeg = 0;
    if (nextState === 'run') {
      targetLeanDeg = facingSign * (player.speedBoostRemaining > 0 ? -6.5 : -4.5);
    } else if (nextState === 'jump_rise' || nextState === 'jump_apex') {
      targetLeanDeg = -facingSign * clamp(player.vy * 0.65, -8, 8);
    } else if (nextState === 'fall') {
      targetLeanDeg = 0;
    } else if (nextState === 'hurt') {
      targetLeanDeg = facingSign * 6;
    }

    if (safeDt > 0) {
      const scaleDamp = 1 - Math.exp(-SCALE_DAMP_RATE * safeDt);
      this.scaleX += (1 - this.scaleX) * scaleDamp;
      this.scaleY += (1 - this.scaleY) * scaleDamp;

      const leanDamp = 1 - Math.exp(-LEAN_DAMP_RATE * safeDt);
      this.leanDeg += (targetLeanDeg - this.leanDeg) * leanDamp;
    }

    const tintHex = this.hurtFlashTimer > 0 ? HURT_FLASH_HEX : null;

    if (safeDt > 0) {
      this.landTimer = Math.max(0, this.landTimer - safeDt);
      this.hurtFlashTimer = Math.max(0, this.hurtFlashTimer - safeDt);
    }

    this.currentState = nextState;
    this.hasInitialized = true;
    this.prevGrounded = player.grounded;
    this.prevAirTime = player.airTime;
    this.launchedThisTick = false;
    this.retriggerLand = false;
    this.retriggerBump = false;

    return {
      state: nextState,
      clip: CLIP_BY_STATE[nextState],
      clipChanged,
      restartClip,
      startProgress,
      timeScale: nextState === 'run' ? runTimeScale : 1,
      scaleX: this.scaleX,
      scaleY: this.scaleY,
      leanDeg: this.leanDeg,
      tintHex,
      alpha: player.hurtAnimTimer > 0 ? 0.95 : player.alpha,
    };
  }
}
