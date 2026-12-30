import type { WaveControllerData, WaveParams } from '../data/types';

export const DEFAULT_WAVE_PARAMS: WaveParams = {
  waveHeight: 5,
  waveWidth: 5,
  k: 10,
  baseHeight: -4.52,
  controllerSpeed: 10,
  levelLength: 1500,
  wrapX: -20,
};

export type WaveControllerState = {
  id?: number;
  x: number;
  y: number;
  waveHeight: number;
  waveWidth: number;
  velocity: number;
  baseHeight: number;
  levelLength: number;
  wrapX: number;
};

/**
 * Pure Lorentzian sum ONLY (without baseHeight), matching WaveMotion.cs:
 *   sum_i h / (1 + (x - cx_i)^2 / w)
 */
export function waveGoal(x: number, controllers: number[], h = 5, w = 5): number {
  let goal = 0;
  for (let i = 0; i < controllers.length; i++) {
    const dx = x - controllers[i];
    goal += h / (1 + (dx * dx) / w);
  }
  return goal;
}

export function waveGoalFromStates(x: number, controllers: WaveControllerState[]): number {
  let goal = 0;
  for (let i = 0; i < controllers.length; i++) {
    const c = controllers[i];
    const dx = x - c.x;
    goal += c.waveHeight / (1 + (dx * dx) / c.waveWidth);
  }
  return goal;
}

export function resolveWaveParams(waveParams?: WaveParams): WaveParams {
  if (!waveParams) return { ...DEFAULT_WAVE_PARAMS };
  return {
    waveHeight: waveParams.waveHeight ?? DEFAULT_WAVE_PARAMS.waveHeight,
    waveWidth: waveParams.waveWidth ?? DEFAULT_WAVE_PARAMS.waveWidth,
    k: waveParams.k ?? DEFAULT_WAVE_PARAMS.k,
    baseHeight: waveParams.baseHeight ?? DEFAULT_WAVE_PARAMS.baseHeight,
    controllerSpeed: waveParams.controllerSpeed ?? DEFAULT_WAVE_PARAMS.controllerSpeed,
    levelLength: waveParams.levelLength ?? DEFAULT_WAVE_PARAMS.levelLength,
    wrapX: waveParams.wrapX ?? DEFAULT_WAVE_PARAMS.wrapX,
  };
}

export function createWaveControllers(
  data: WaveControllerData[],
  waveParams?: WaveParams,
): WaveControllerState[] {
  const wp = resolveWaveParams(waveParams);
  return data.map((c) => ({
    id: c.id,
    x: c.x,
    y: c.y ?? -8.47,
    waveHeight: c.waveHeight ?? wp.waveHeight,
    waveWidth: c.waveWidth ?? wp.waveWidth,
    velocity: c.velocity ?? wp.k,
    baseHeight: c.baseHeight ?? wp.baseHeight,
    levelLength: c.levelLength ?? wp.levelLength,
    wrapX: wp.wrapX,
  }));
}

export function stepWaveControllers(
  controllers: WaveControllerState[],
  dt: number,
  speed: number,
): void {
  for (let i = 0; i < controllers.length; i++) {
    const c = controllers[i];
    c.x += speed * dt;
    if (c.x > c.levelLength) {
      c.x = c.wrapX;
    }
  }
}

export function computeWaveBitVy(
  x: number,
  y: number,
  controllers: WaveControllerState[],
  waveParams: WaveParams,
): number {
  const goal = controllers.length > 0 ? waveGoalFromStates(x, controllers) : 0;
  const base = controllers.length > 0 ? controllers[0].baseHeight : waveParams.baseHeight;
  const k = controllers.length > 0 ? controllers[0].velocity : waveParams.k;
  return (goal - y + base) * k;
}
