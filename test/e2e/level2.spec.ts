import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const SCRATCH_DIR =
  '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/d058cdbd-10db-41cb-8fc0-fdd598d4d427/scratch';

type Rect = { x: number; y: number; width: number; height: number };

function rectsOverlap(a: Rect, b: Rect): boolean {
  return !(
    a.x + a.width <= b.x ||
    b.x + b.width <= a.x ||
    a.y + a.height <= b.y ||
    b.y + b.height <= a.y
  );
}

async function waitForGameReady(page: Page, expectedLevel?: 'level1' | 'level2'): Promise<void> {
  await page.waitForFunction(
    (lvl) =>
      Boolean(window.__sim && window.__waveworld) &&
      (!lvl || window.__waveworld!.getLevelId() === lvl),
    expectedLevel,
    { timeout: 30_000 },
  );
  await expect(page.locator('#game-container canvas')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#loading-screen')).toHaveClass(/is-hidden/, { timeout: 30_000 });
  // Allow CSS fade-out (280ms) and first rendered Level 2 frame to settle.
  await page.waitForTimeout(400);
}

async function sendPointerOn(
  page: Page,
  selector: string,
  type: 'pointerdown' | 'pointerup' | 'pointercancel',
  pointerId: number,
): Promise<void> {
  await page.evaluate(
    ({ sel, evType, id }) => {
      const el = document.querySelector(sel);
      if (!el) throw new Error(`Missing element: ${sel}`);
      const r = el.getBoundingClientRect();
      const target = evType === 'pointerdown' ? el : window;
      target.dispatchEvent(
        new PointerEvent(evType, {
          pointerId: id,
          pointerType: 'touch',
          isPrimary: id === 1,
          clientX: r.left + r.width / 2,
          clientY: r.top + r.height / 2,
          bubbles: true,
          cancelable: true,
        }),
      );
    },
    { sel: selector, evType: type, id: pointerId },
  );
}

test.describe('Level 2 (Volcanic Lagoon) switching, HUD, playability, and persistence', () => {
  test('switches from Level 1 to Level 2 cleanly with zero errors and non-overlapping 844x390 HUD', async ({
    page,
  }) => {
    test.setTimeout(60_000);

    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const badHttp: string[] = [];
    const level2JsonUrls: string[] = [];
    const level2ArtUrls: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('response', (res) => {
      const url = res.url();
      if (res.status() >= 400) {
        badHttp.push(`HTTP ${res.status()} ${url}`);
      }
      if (url.includes('/data/level2.json') && res.status() < 400) {
        level2JsonUrls.push(url);
      }
      if (url.includes('/art/level2/') && url.endsWith('.png') && res.status() < 400) {
        level2ArtUrls.push(url);
      }
    });

    await page.goto('/');
    await waitForGameReady(page, 'level1');

    await page.locator('[data-testid="level-toggle"]').tap();
    await waitForGameReady(page, 'level2');

    const levelId = await page.evaluate(() => window.__waveworld!.getLevelId());
    expect(levelId).toBe('level2');
    expect(level2JsonUrls.length).toBeGreaterThanOrEqual(1);
    expect(level2ArtUrls.length).toBeGreaterThanOrEqual(20);
    await expect(page.locator('[data-testid="level-toggle"]')).toHaveClass(/is-volcanic/);
    await expect(page.locator('#hud-level-text')).toHaveText('L2 · Volcanic');

    // Verify all top HUD pills and touch controls fit inside 844x390 with zero pairwise overlap.
    const selectors = [
      'level-toggle',
      'hud-coins',
      'btn-mute',
      'hud-health',
      'hud-wave-dist',
      'btn-left',
      'btn-right',
      'btn-jump',
    ];
    const boxes: Record<string, Rect> = {};
    for (const id of selectors) {
      const box = await page.locator(`[data-testid="${id}"]`).boundingBox();
      expect(box, `Missing boundingBox for ${id}`).not.toBeNull();
      const b = box!;
      expect(b.x, `${id} left >= 0`).toBeGreaterThanOrEqual(0);
      expect(b.y, `${id} top >= 0`).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width, `${id} right <= 844`).toBeLessThanOrEqual(844.5);
      expect(b.y + b.height, `${id} bottom <= 390`).toBeLessThanOrEqual(390.5);
      boxes[id] = b;
    }

    for (let i = 0; i < selectors.length; i += 1) {
      for (let j = i + 1; j < selectors.length; j += 1) {
        const a = selectors[i];
        const b = selectors[j];
        expect(
          rectsOverlap(boxes[a], boxes[b]),
          `${a} (${JSON.stringify(boxes[a])}) overlaps ${b} (${JSON.stringify(boxes[b])})`,
        ).toBe(false);
      }
    }

    expect(consoleErrors, `console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
    expect(pageErrors, `page errors: ${pageErrors.join(' | ')}`).toEqual([]);
    expect(badHttp, `HTTP >=400: ${badHttp.join(' | ')}`).toEqual([]);
  });

  test('Run 1 is escapable on Level 2 with touch btn-right + btn-jump and captures active gameplay screenshots', async ({
    page,
  }, testInfo) => {
    test.setTimeout(60_000);

    await page.addInitScript(() => {
      window.localStorage.setItem('waveworld_level_v1', 'level2');
    });
    await page.goto('/');
    await waitForGameReady(page, 'level2');

    await page.evaluate(() => window.__waveworld!.restart());
    await page.waitForFunction(() => Boolean(window.__sim?.player.grounded), {
      timeout: 15_000,
    });

    const getSnapshot = () =>
      page.evaluate(() => {
        const waves = window.__sim!.entities.filter((e) => e.chasingWave && e.alive);
        const leadWaveX = Math.max(...waves.map((w) => w.x));
        const px = window.__sim!.player.x;
        return {
          time: window.__sim!.time,
          playerX: px,
          playerY: window.__sim!.player.y,
          leadWaveX,
          gap: px - leadWaveX,
          isShopOpen: window.__sim!.player.isShopOpen,
        };
      });

    const start = await getSnapshot();
    expect(start.isShopOpen).toBe(false);
    expect(start.gap).toBeGreaterThan(5);

    await sendPointerOn(page, '[data-testid="btn-right"]', 'pointerdown', 1);

    // Jump after 0.5s of sim time to vault past the early beach villagers, matching gameplay.spec.ts.
    await page.waitForFunction(
      (t0) => (window.__sim?.time ?? 0) - t0 >= 0.5,
      start.time,
      { timeout: 15_000 },
    );
    await sendPointerOn(page, '[data-testid="btn-jump"]', 'pointerdown', 2);
    await page.waitForFunction(
      (y0) => (window.__sim?.player.y ?? y0) > y0 + 0.5 || Boolean(window.__sim?.player.isShopOpen),
      start.playerY,
      { timeout: 15_000 },
    );
    const afterJump = await getSnapshot();
    expect(afterJump.playerY).toBeGreaterThan(start.playerY + 0.5);
    await sendPointerOn(page, '[data-testid="btn-jump"]', 'pointerup', 2);

    await page.waitForFunction(
      (t0) => (window.__sim?.time ?? 0) - t0 >= 2.2 || Boolean(window.__sim?.player.isShopOpen),
      start.time,
      { timeout: 25_000 },
    );
    const after = await getSnapshot();

    console.log(
      `Level 2 Run 1 escape (${testInfo.project.name}): dt=${(after.time - start.time).toFixed(2)}s ` +
        `gapStart=${start.gap.toFixed(2)} gapAfter=${after.gap.toFixed(2)} ` +
        `dx=${(after.playerX - start.playerX).toFixed(2)}`,
    );

    if (testInfo.project.name === 'mobile-chromium') {
      await page.screenshot({ path: path.join(SCRATCH_DIR, 'qa-level2-chromium.png') });
    } else if (testInfo.project.name === 'mobile-webkit-ios') {
      await page.screenshot({ path: path.join(SCRATCH_DIR, 'qa-level2-ios.png') });
    }

    await sendPointerOn(page, '[data-testid="btn-right"]', 'pointerup', 1);

    expect(after.isShopOpen).toBe(false);
    expect(after.playerX - start.playerX).toBeGreaterThan(10);
    expect(after.gap, `gapAfter (${after.gap}) > gapStart (${start.gap})`).toBeGreaterThan(
      start.gap,
    );
  });

  test('persists selected level across reload and shares coins & upgrades when switching via Wave Shop', async ({
    page,
  }, testInfo) => {
    test.setTimeout(60_000);

    await page.goto('/');
    await waitForGameReady(page, 'level1');

    // Switch to Level 2 via top HUD toggle and confirm persistence across reload.
    await page.locator('[data-testid="level-toggle"]').tap();
    await waitForGameReady(page, 'level2');

    const storedAfterToggle = await page.evaluate(() =>
      window.localStorage.getItem('waveworld_level_v1'),
    );
    expect(storedAfterToggle).toBe('level2');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForGameReady(page, 'level2');
    expect(await page.evaluate(() => window.__waveworld!.getLevelId())).toBe('level2');

    // Open Wave Shop with coins, buy an upgrade, capture screenshot on Chromium, and switch back to Level 1.
    await page.evaluate(() => {
      window.__sim!.player.coins = 25;
      window.__waveworld!.openShop();
    });

    const shopOverlay = page.locator('[data-testid="shop-overlay"]');
    await expect(shopOverlay).toBeVisible();
    await expect(page.locator('#shop-coins-text')).toHaveText('25');
    await expect(page.locator('[data-testid="select-level-level2"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.locator('[data-testid="select-level-level1"]')).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    if (testInfo.project.name === 'mobile-chromium') {
      await page.screenshot({ path: path.join(SCRATCH_DIR, 'qa-level2-shop.png') });
    }

    await page.locator('[data-testid="shop-buy-speed"]').tap();
    await expect(page.locator('#shop-coins-text')).toHaveText('15');

    // Select Level 1 in the shop (keeps shop open), then exit to load Level 1 with shared save.
    await page.locator('[data-testid="select-level-level1"]').tap();
    await expect(page.locator('[data-testid="select-level-level1"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(shopOverlay).toBeVisible();
    expect(await page.evaluate(() => window.localStorage.getItem('waveworld_level_v1'))).toBe(
      'level1',
    );

    await page.locator('[data-testid="shop-exit"]').tap();
    await waitForGameReady(page, 'level1');

    const l1State = await page.evaluate(() => ({
      levelId: window.__waveworld!.getLevelId(),
      coins: window.__sim!.player.coins,
      speedBought: window.__sim!.shop.bought.speed,
      speed: window.__sim!.player.speed,
      baseSpeed: window.__sim!.player.baseSpeed,
    }));
    expect(l1State.levelId).toBe('level1');
    expect(l1State.coins).toBe(15);
    expect(l1State.speedBought).toBe(1);
    // Run-1 base speed is 8.5; Speed Lv1 upgrade (+25%) raises both speed and baseSpeed to 10.625.
    expect(l1State.speed).toBeCloseTo(10.625, 2);
    expect(l1State.baseSpeed).toBeCloseTo(10.625, 2);

    // Switch back to Level 2 via shop and verify coins & upgrade persist across both directions.
    await page.evaluate(() => window.__waveworld!.openShop());
    await expect(shopOverlay).toBeVisible();
    await expect(page.locator('#shop-coins-text')).toHaveText('15');

    await page.locator('[data-testid="select-level-level2"]').tap();
    await page.locator('[data-testid="shop-exit"]').tap();
    await waitForGameReady(page, 'level2');

    const l2State = await page.evaluate(() => ({
      levelId: window.__waveworld!.getLevelId(),
      coins: window.__sim!.player.coins,
      speedBought: window.__sim!.shop.bought.speed,
      speed: window.__sim!.player.speed,
      baseSpeed: window.__sim!.player.baseSpeed,
    }));
    expect(l2State.levelId).toBe('level2');
    expect(l2State.coins).toBe(15);
    expect(l2State.speedBought).toBe(1);
    expect(l2State.speed).toBeCloseTo(10.625, 2);
    expect(l2State.baseSpeed).toBeCloseTo(10.625, 2);
  });
});
