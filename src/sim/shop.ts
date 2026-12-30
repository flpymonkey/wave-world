export type ShopItem = 'jump' | 'health' | 'speed';

export type Save = {
  coins: number;
  bought: {
    jump: number;
    health: number;
    speed: number;
  };
};

export type StorageLike = {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
};

export const MAX_PURCHASES = 5;
export const SAVE_KEY = 'waveworld_save_v1';
export const BASE_MAX_HEALTH = 100;
export const BASE_JUMP_FORCE = 11.2;
export const BASE_RUN_SPEED = 8.5;

const SHOP_ITEMS: readonly ShopItem[] = ['jump', 'health', 'speed'];

export function emptySave(): Save {
  return {
    coins: 0,
    bought: { jump: 0, health: 0, speed: 0 },
  };
}

export function cloneSave(s?: Save | null): Save {
  if (!s) return emptySave();
  const coins = Number.isFinite(s.coins) && s.coins >= 0 ? Math.floor(s.coins) : 0;
  const clampCount = (n: number) =>
    Number.isFinite(n) && n >= 0 ? Math.min(MAX_PURCHASES, Math.floor(n)) : 0;
  return {
    coins,
    bought: {
      jump: clampCount(s.bought?.jump ?? 0),
      health: clampCount(s.bought?.health ?? 0),
      speed: clampCount(s.bought?.speed ?? 0),
    },
  };
}

export function price(timesBought: number): number {
  return 10 * Math.pow(2, timesBought);
}

export function buy(state: Save, item: ShopItem): boolean {
  if (!SHOP_ITEMS.includes(item)) return false;
  const current = state.bought[item];
  if (!Number.isFinite(current) || current < 0 || current >= MAX_PURCHASES) {
    return false;
  }
  const cost = price(current);
  if (!Number.isFinite(state.coins) || state.coins < cost) {
    return false;
  }
  state.coins -= cost;
  state.bought[item] = current + 1;
  return true;
}

export function load(storage: StorageLike | null | undefined, key: string = SAVE_KEY): Save {
  if (!storage) return emptySave();
  try {
    const raw = storage.getItem(key);
    if (!raw || typeof raw !== 'string') return emptySave();
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return emptySave();
    }
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.coins !== 'number' || !Number.isFinite(obj.coins) || obj.coins < 0) {
      return emptySave();
    }
    if (!obj.bought || typeof obj.bought !== 'object' || Array.isArray(obj.bought)) {
      return emptySave();
    }
    const boughtObj = obj.bought as Record<string, unknown>;
    const bought = { jump: 0, health: 0, speed: 0 };
    for (const item of SHOP_ITEMS) {
      const val = boughtObj[item];
      if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
        return emptySave();
      }
      bought[item] = Math.min(MAX_PURCHASES, Math.floor(val));
    }
    return {
      coins: Math.floor(obj.coins),
      bought,
    };
  } catch {
    return emptySave();
  }
}

export function save(
  storage: StorageLike | null | undefined,
  s: Save,
  key: string = SAVE_KEY,
): void {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(cloneSave(s)));
  } catch {
    // Ignore private-mode / quota errors so shop exit never throws.
  }
}

export function computeUpgradedStats(s: Save): {
  maxHealth: number;
  baseJumpForce: number;
  baseSpeed: number;
} {
  return {
    maxHealth: BASE_MAX_HEALTH * Math.pow(1.25, s.bought.health),
    baseJumpForce: BASE_JUMP_FORCE * Math.pow(1.25, s.bought.jump),
    baseSpeed: BASE_RUN_SPEED * Math.pow(1.25, s.bought.speed),
  };
}
