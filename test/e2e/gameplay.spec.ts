import { expect, test, type Page } from '@playwright/test';

async function waitForGameReady(page: Page): Promise<void> {
  await page.waitForFunction(() => Boolean(window.__sim && window.__waveworld), {
    timeout: 15_000,
  });
  await expect(page.locator('#game-container canvas')).toBeVisible();
  await expect(page.locator('#loading-screen')).toHaveClass(/is-hidden/);
  await page.waitForTimeout(250);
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

test.describe('Gameplay loop, chasing wave, shop upgrades, and keyboard controls', () => {
  test('chasing wave advances toward idle player and opens shop naturally', async ({
    page,
  }) => {
    test.setTimeout(45_000);
    await page.goto('/');
    await waitForGameReady(page);
    await page.evaluate(() => window.__waveworld!.restart());

    const getLeadWaveX = () =>
      page.evaluate(() => {
        const waves = window.__sim!.entities.filter((e) => e.chasingWave && e.alive);
        return Math.max(...waves.map((w) => w.x));
      });

    const waveX0 = await getLeadWaveX();
    await page.waitForTimeout(500);
    const waveX1 = await getLeadWaveX();
    expect(waveX1).toBeGreaterThan(waveX0);

    const shopOverlay = page.locator('[data-testid="shop-overlay"]');
    await expect(shopOverlay).toBeVisible({ timeout: 20_000 });
    const isShopOpen = await page.evaluate(() => window.__sim!.player.isShopOpen);
    expect(isShopOpen).toBe(true);
  });

  test('buying speed upgrade persists to localStorage and boosts next run speed', async ({
    page,
  }) => {
    await page.goto('/');
    await waitForGameReady(page);

    await page.evaluate(() => {
      window.__sim!.player.coins = 15;
      window.__waveworld!.openShop();
    });

    const shopOverlay = page.locator('[data-testid="shop-overlay"]');
    await expect(shopOverlay).toBeVisible();
    await expect(page.locator('#shop-coins-text')).toHaveText('15');

    await page.locator('[data-testid="shop-buy-speed"]').tap();

    await expect(page.locator('#shop-coins-text')).toHaveText('5');
    const saved = await page.evaluate(() => {
      const raw = window.localStorage.getItem('waveworld_save_v1');
      return raw ? JSON.parse(raw) : null;
    });
    expect(saved).not.toBeNull();
    expect(saved.coins).toBe(5);
    expect(saved.bought.speed).toBe(1);

    await page.locator('[data-testid="shop-exit"]').tap();
    await expect(shopOverlay).toBeHidden();

    const afterRestart = await page.evaluate(() => ({
      coins: window.__sim!.player.coins,
      speed: window.__sim!.player.speed,
      baseSpeed: window.__sim!.player.baseSpeed,
    }));
    expect(afterRestart.coins).toBe(5);
    expect(afterRestart.speed).toBeCloseTo(10.625, 2);
    expect(afterRestart.baseSpeed).toBeCloseTo(10.625, 2);
  });

  test('keyboard A/D/W/S controls work in gameplay and shop navigation', async ({ page }) => {
    await page.goto('/');
    await waitForGameReady(page);
    await page.evaluate(() => window.__waveworld!.restart());
    await page.waitForFunction(() => Boolean(window.__sim?.player.grounded), {
      timeout: 5_000,
    });

    const start = await page.evaluate(() => ({
      x: window.__sim!.player.x,
      y: window.__sim!.player.y,
    }));

    await page.keyboard.down('d');
    await page.waitForFunction(
      (sx) => (window.__sim?.player.x ?? 0) - sx > 1,
      start.x,
      { timeout: 10_000 },
    );
    await page.keyboard.up('d');
    const afterD = await page.evaluate(() => window.__sim!.player.x);
    expect(afterD - start.x).toBeGreaterThan(1);

    await page.keyboard.down('a');
    await page.waitForFunction(
      (dx) => (window.__sim?.player.x ?? Infinity) < dx - 0.3,
      afterD,
      { timeout: 10_000 },
    );
    await page.keyboard.up('a');
    const afterA = await page.evaluate(() => window.__sim!.player.x);
    expect(afterA).toBeLessThan(afterD);

    // Wait to be grounded, then press W to jump.
    await page.waitForFunction(() => Boolean(window.__sim?.player.grounded), {
      timeout: 10_000,
    });
    const floorY = await page.evaluate(() => window.__sim!.player.y);
    await page.keyboard.down('w');
    await page.waitForFunction(
      (y0) => (window.__sim?.player.y ?? y0) - y0 > 1,
      floorY,
      { timeout: 10_000 },
    );
    const maxY = await page.evaluate(() => window.__sim!.player.y);
    await page.keyboard.up('w');
    expect(maxY - floorY).toBeGreaterThan(1);

    // Shop keyboard navigation: initial selection is 'jump'.
    await page.evaluate(() => window.__waveworld!.openShop());
    const shopOverlay = page.locator('[data-testid="shop-overlay"]');
    await expect(shopOverlay).toBeVisible();
    await expect(page.locator('[data-testid="shop-buy-jump"]')).toHaveClass(/is-selected/);

    await page.keyboard.press('d');
    await expect(page.locator('[data-testid="shop-buy-health"]')).toHaveClass(/is-selected/);

    await page.keyboard.press('d');
    await expect(page.locator('[data-testid="shop-buy-speed"]')).toHaveClass(/is-selected/);

    await page.keyboard.press('a');
    await expect(page.locator('[data-testid="shop-buy-health"]')).toHaveClass(/is-selected/);

    await page.keyboard.press('s');
    await expect(page.locator('[data-testid="shop-exit"]')).toHaveClass(/is-selected/);

    await page.keyboard.press('w');
    await expect(shopOverlay).toBeHidden();
    const isShopOpen = await page.evaluate(() => window.__sim!.player.isShopOpen);
    expect(isShopOpen).toBe(false);
  });

  test('Run 1 holding btn-right with jump actively widens gap ahead of chasing wave', async ({
    page,
  }) => {
    test.setTimeout(45_000);
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const badRequests: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('response', (res) => {
      if (res.status() >= 400) badRequests.push(`HTTP ${res.status()} ${res.url()}`);
    });

    await page.goto('/');
    await waitForGameReady(page);
    await page.evaluate(() => window.__waveworld!.restart());
    await page.waitForFunction(() => Boolean(window.__sim?.player.grounded), {
      timeout: 10_000,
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

    // Wait 0.5s of sim time, tap jump mid-run, then continue holding right to 1.8s sim time.
    await page.waitForFunction(
      (t0) => (window.__sim?.time ?? 0) - t0 >= 0.5,
      start.time,
      { timeout: 12_000 },
    );
    await sendPointerOn(page, '[data-testid="btn-jump"]', 'pointerdown', 2);
    await page.waitForFunction(
      (y0) => (window.__sim?.player.y ?? y0) > y0 + 0.5 || Boolean(window.__sim?.player.isShopOpen),
      start.playerY,
      { timeout: 10_000 },
    );
    const afterJump = await getSnapshot();
    expect(afterJump.playerY).toBeGreaterThan(start.playerY + 0.5);
    await sendPointerOn(page, '[data-testid="btn-jump"]', 'pointerup', 2);

    await page.waitForFunction(
      (t0) => (window.__sim?.time ?? 0) - t0 >= 1.8 || Boolean(window.__sim?.player.isShopOpen),
      start.time,
      { timeout: 20_000 },
    );
    const after = await getSnapshot();
    await sendPointerOn(page, '[data-testid="btn-right"]', 'pointerup', 1);

    console.log(
      `Run 1 mobile escape: dt=${(after.time - start.time).toFixed(2)}s ` +
        `gapStart=${start.gap.toFixed(2)} gapAfter=${after.gap.toFixed(2)} ` +
        `dx=${(after.playerX - start.playerX).toFixed(2)}`,
    );

    expect(after.isShopOpen).toBe(false);
    expect(after.playerX - start.playerX).toBeGreaterThan(8);
    expect(after.gap).toBeGreaterThan(start.gap);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(badRequests).toEqual([]);
  });
});
