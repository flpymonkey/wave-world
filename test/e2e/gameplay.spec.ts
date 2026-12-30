import { expect, test, type Page } from '@playwright/test';

async function waitForGameReady(page: Page): Promise<void> {
  await page.waitForFunction(() => Boolean(window.__sim && window.__waveworld), {
    timeout: 15_000,
  });
  await expect(page.locator('#game-container canvas')).toBeVisible();
  await expect(page.locator('#loading-screen')).toHaveClass(/is-hidden/);
  await page.waitForTimeout(250);
}

test.describe('Gameplay loop, chasing wave, shop upgrades, and keyboard controls', () => {
  test('chasing wave advances toward idle player and opens shop naturally', async ({
    page,
  }) => {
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
    await expect(shopOverlay).toBeVisible({ timeout: 12_000 });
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
    expect(afterRestart.speed).toBeCloseTo(6.25, 2);
    expect(afterRestart.baseSpeed).toBeCloseTo(6.25, 2);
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
      timeout: 5_000,
    });
    const floorY = await page.evaluate(() => window.__sim!.player.y);
    await page.keyboard.down('w');
    let maxY = floorY;
    for (let i = 0; i < 6; i += 1) {
      await page.waitForTimeout(45);
      const y = await page.evaluate(() => window.__sim!.player.y);
      if (y > maxY) maxY = y;
    }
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
});
