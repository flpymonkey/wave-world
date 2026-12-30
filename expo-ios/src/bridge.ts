export type ShopItem = 'jump' | 'health' | 'speed';

export type Save = {
  coins: number;
  bought: {
    jump: number;
    health: number;
    speed: number;
  };
};

export type HapticStyle =
  | 'light'
  | 'medium'
  | 'heavy'
  | 'success'
  | 'warning'
  | 'error';

export type BridgeMessage =
  | { type: 'ready'; save?: Save }
  | { type: 'save'; save: Save }
  | { type: 'haptic'; style: HapticStyle };

export const MAX_PURCHASES = 5;

const SHOP_ITEMS: readonly ShopItem[] = ['jump', 'health', 'speed'];

const HAPTIC_STYLES: ReadonlySet<string> = new Set<HapticStyle>([
  'light',
  'medium',
  'heavy',
  'success',
  'warning',
  'error',
]);

export function emptySave(): Save {
  return {
    coins: 0,
    bought: { jump: 0, health: 0, speed: 0 },
  };
}

/**
 * Strictly validates an unknown payload against the web save schema (`src/sim/shop.ts`).
 * Returns a normalized copy or `null` if any required field is invalid.
 */
export function normalizeSave(raw: unknown): Save | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.coins !== 'number' || !Number.isFinite(obj.coins) || obj.coins < 0) {
    return null;
  }
  if (!obj.bought || typeof obj.bought !== 'object' || Array.isArray(obj.bought)) {
    return null;
  }
  const boughtObj = obj.bought as Record<string, unknown>;
  const bought = { jump: 0, health: 0, speed: 0 };
  for (const item of SHOP_ITEMS) {
    const val = boughtObj[item];
    if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
      return null;
    }
    bought[item] = Math.min(MAX_PURCHASES, Math.floor(val));
  }
  return {
    coins: Math.floor(obj.coins),
    bought,
  };
}

/**
 * Defensively clones a save object, coercing out-of-range values to safe defaults.
 */
export function clampSave(save?: Partial<Save> | null): Save {
  if (!save) return emptySave();
  const coins =
    typeof save.coins === 'number' && Number.isFinite(save.coins) && save.coins >= 0
      ? Math.floor(save.coins)
      : 0;
  const clampCount = (n: unknown) =>
    typeof n === 'number' && Number.isFinite(n) && n >= 0
      ? Math.min(MAX_PURCHASES, Math.floor(n))
      : 0;
  return {
    coins,
    bought: {
      jump: clampCount(save.bought?.jump),
      health: clampCount(save.bought?.health),
      speed: clampCount(save.bought?.speed),
    },
  };
}

/**
 * Mirrors the web merge rule: prefer higher total upgrades, tie-breaking on coins.
 */
export function pickPreferredSave(a: Save, b: Save): Save {
  const totalA = a.bought.jump + a.bought.health + a.bought.speed;
  const totalB = b.bought.jump + b.bought.health + b.bought.speed;
  if (totalA !== totalB) {
    return totalA > totalB ? clampSave(a) : clampSave(b);
  }
  return a.coins >= b.coins ? clampSave(a) : clampSave(b);
}

/**
 * Safely parses an incoming `window.ReactNativeWebView.postMessage` payload.
 */
export function parseBridgeMessage(raw: string): BridgeMessage | null {
  if (typeof raw !== 'string' || raw.length === 0) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const msg = parsed as Record<string, unknown>;
  switch (msg.type) {
    case 'ready': {
      const save = msg.save === undefined ? undefined : normalizeSave(msg.save) ?? undefined;
      return save ? { type: 'ready', save } : { type: 'ready' };
    }
    case 'save': {
      const save = normalizeSave(msg.save);
      return save ? { type: 'save', save } : null;
    }
    case 'haptic': {
      if (typeof msg.style === 'string' && HAPTIC_STYLES.has(msg.style)) {
        return { type: 'haptic', style: msg.style as HapticStyle };
      }
      return null;
    }
    default:
      return null;
  }
}

/**
 * Generates an inline script that hydrates `window.__WAVEWORLD_INITIAL_SAVE__`
 * before the game bundle executes inside WKWebView.
 */
export function buildInjectedSaveScript(save: Save | null): string {
  const normalized = save ? normalizeSave(save) : null;
  const serialized = normalized
    ? JSON.stringify(normalized)
        .replace(/</g, '\\u003c')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029')
    : 'undefined';
  return `try { window.__WAVEWORLD_INITIAL_SAVE__ = ${serialized}; } catch (_) {} true;`;
}
