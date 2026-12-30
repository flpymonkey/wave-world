import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const SCRATCH_DIR =
  '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/d058cdbd-10db-41cb-8fc0-fdd598d4d427/scratch';

async function waitForGameReady(page: Page): Promise<void> {
  await page.waitForFunction(() => Boolean(window.__sim && window.__waveworld), {
    timeout: 15_000,
  });
  const canvas = page.locator('#game-container canvas');
  await expect(canvas).toBeVisible();
  await expect(page.locator('#loading-screen')).toHaveClass(/is-hidden/);
  // Let the 280ms CSS fade-out complete so screenshots and input checks see the live game.
  await page.waitForTimeout(350);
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

test.describe('Core play, multi-touch, orientation, pause, and resilience', () => {
  test('loads cleanly with zero console/page/network errors and captures landscape screenshot', async ({
    page,
  }, testInfo) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const badRequests: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(String(err));
    });
    page.on('requestfailed', (req) => {
      badRequests.push(`FAILED ${req.url()}: ${req.failure()?.errorText ?? 'unknown'}`);
    });
    page.on('response', (res) => {
      if (res.status() >= 400) {
        badRequests.push(`HTTP ${res.status()} ${res.url()}`);
      }
    });

    await page.goto('/');
    await waitForGameReady(page);

    await page.waitForFunction(() => (window.__waveworld?.getStepCount() ?? 0) >= 3);
    const box = await page.locator('#game-container canvas').boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(300);
    expect(box!.height).toBeGreaterThan(200);

    if (testInfo.project.name === 'mobile-chromium') {
      await page.screenshot({ path: path.join(SCRATCH_DIR, 'qa-landscape.png') });
    } else if (testInfo.project.name === 'mobile-webkit-ios') {
      await page.screenshot({ path: path.join(SCRATCH_DIR, 'qa-ios-webkit.png') });
    }

    expect(consoleErrors, `console.error entries: ${consoleErrors.join(' | ')}`).toEqual([]);
    expect(pageErrors, `pageerror entries: ${pageErrors.join(' | ')}`).toEqual([]);
    expect(badRequests, `failed/404 requests: ${badRequests.join(' | ')}`).toEqual([]);
  });

  test('holding btn-right for 2s increases player.x significantly (> 3 units)', async ({ page }) => {
    await page.goto('/');
    await waitForGameReady(page);

    await page.evaluate(() => window.__waveworld!.restart());
    await page.waitForFunction(() => (window.__waveworld?.getStepCount() ?? 0) >= 2);

    const startX = await page.evaluate(() => window.__sim!.player.x);
    await sendPointerOn(page, '[data-testid="btn-right"]', 'pointerdown', 1);
    await page.waitForFunction(
      (sx) => (window.__sim?.player.x ?? 0) - sx > 3,
      startX,
      { timeout: 10_000 },
    );
    const duringInput = await page.evaluate(() => window.__waveworld!.getInput());
    expect(duringInput.right).toBe(true);
    await sendPointerOn(page, '[data-testid="btn-right"]', 'pointerup', 1);

    const state = await page.evaluate(() => ({
      x: window.__sim!.player.x,
      isShopOpen: window.__sim!.player.isShopOpen,
    }));
    expect(state.isShopOpen).toBe(false);
    expect(state.x - startX).toBeGreaterThan(3);
  });

  test('simultaneous multi-touch: btn-right + btn-jump both work, lifting jump keeps moving right', async ({
    page,
  }, testInfo) => {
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

    await sendPointerOn(page, '[data-testid="btn-right"]', 'pointerdown', 1);
    await sendPointerOn(page, '[data-testid="btn-jump"]', 'pointerdown', 2);

    const bothActive = await page.evaluate(() => window.__waveworld!.getInput());
    expect(bothActive.right).toBe(true);
    expect(bothActive.jump).toBe(true);

    let maxY = start.y;
    let xDuringJump = start.x;
    for (let i = 0; i < 8; i += 1) {
      await page.waitForTimeout(45);
      const cur = await page.evaluate(() => ({
        x: window.__sim!.player.x,
        y: window.__sim!.player.y,
      }));
      if (cur.y > maxY) {
        maxY = cur.y;
      }
      xDuringJump = cur.x;
      if (i === 3 && testInfo.project.name === 'mobile-chromium') {
        await page.screenshot({ path: path.join(SCRATCH_DIR, 'qa-jump.png') });
      }
    }

    expect(maxY - start.y).toBeGreaterThan(1);
    expect(xDuringJump).toBeGreaterThan(start.x);

    // Lift jump while holding right.
    await sendPointerOn(page, '[data-testid="btn-jump"]', 'pointerup', 2);
    const afterLiftInput = await page.evaluate(() => window.__waveworld!.getInput());
    expect(afterLiftInput.right).toBe(true);
    expect(afterLiftInput.jump).toBe(false);

    const xAfterLift = await page.evaluate(() => window.__sim!.player.x);
    await page.waitForFunction(
      (sx) => (window.__sim?.player.x ?? 0) - sx > 0.5,
      xAfterLift,
      { timeout: 6_000 },
    );
    const xLater = await page.evaluate(() => window.__sim!.player.x);
    expect(xLater - xAfterLift).toBeGreaterThan(0.5);

    await sendPointerOn(page, '[data-testid="btn-right"]', 'pointerup', 1);
  });

  test('releasing btn-left while btn-right is held keeps moving right', async ({ page }) => {
    await page.goto('/');
    await waitForGameReady(page);

    await page.evaluate(() => window.__waveworld!.restart());
    await page.waitForFunction(() => (window.__waveworld?.getStepCount() ?? 0) >= 2);

    await sendPointerOn(page, '[data-testid="btn-right"]', 'pointerdown', 1);
    await page.waitForTimeout(150);
    await sendPointerOn(page, '[data-testid="btn-left"]', 'pointerdown', 2);
    await page.waitForTimeout(150);
    await sendPointerOn(page, '[data-testid="btn-left"]', 'pointerup', 2);

    const inp = await page.evaluate(() => window.__waveworld!.getInput());
    expect(inp.left).toBe(false);
    expect(inp.right).toBe(true);

    const xAfterRelease = await page.evaluate(() => window.__sim!.player.x);
    await page.waitForFunction(
      (sx) => (window.__sim?.player.x ?? 0) - sx > 0.5,
      xAfterRelease,
      { timeout: 6_000 },
    );
    const xLater = await page.evaluate(() => window.__sim!.player.x);
    expect(xLater - xAfterRelease).toBeGreaterThan(0.5);

    await sendPointerOn(page, '[data-testid="btn-right"]', 'pointerup', 1);
  });

  test('rotating to portrait shows rotate overlay, pauses sim, and rotating back preserves state', async ({
    page,
  }, testInfo) => {
    await page.goto('/');
    await waitForGameReady(page);

    await page.evaluate(() => window.__waveworld!.restart());
    await page.waitForFunction(() => Boolean(window.__sim?.player.grounded), {
      timeout: 5_000,
    });

    await sendPointerOn(page, '[data-testid="btn-right"]', 'pointerdown', 1);
    await page.waitForTimeout(450);
    await sendPointerOn(page, '[data-testid="btn-right"]', 'pointerup', 1);

    await page.setViewportSize({ width: 390, height: 844 });
    const rotateOverlay = page.locator('[data-testid="rotate-overlay"]');
    await expect(rotateOverlay).toBeVisible();
    await expect(rotateOverlay).toContainText('Rotate your phone');
    await page.waitForFunction(() => Boolean(window.__waveworld?.isPaused()));
    await page.waitForTimeout(150);

    const snap = await page.evaluate(() => ({
      steps: window.__waveworld!.getStepCount(),
      x: window.__sim!.player.x,
      y: window.__sim!.player.y,
      coins: window.__sim!.player.coins,
      health: window.__sim!.player.health,
    }));

    if (testInfo.project.name === 'mobile-chromium') {
      await page.screenshot({ path: path.join(SCRATCH_DIR, 'qa-portrait.png') });
    }

    await page.waitForTimeout(600);
    const afterPause = await page.evaluate(() => ({
      steps: window.__waveworld!.getStepCount(),
      x: window.__sim!.player.x,
      y: window.__sim!.player.y,
      coins: window.__sim!.player.coins,
      health: window.__sim!.player.health,
    }));

    expect(afterPause.steps).toBe(snap.steps);
    expect(afterPause.x).toBe(snap.x);
    expect(afterPause.y).toBe(snap.y);
    expect(afterPause.coins).toBe(snap.coins);
    expect(afterPause.health).toBe(snap.health);

    await page.setViewportSize({ width: 844, height: 390 });
    await expect(rotateOverlay).toBeHidden();
    const restored = await page.evaluate(() => ({
      x: window.__sim!.player.x,
      y: window.__sim!.player.y,
      coins: window.__sim!.player.coins,
      health: window.__sim!.player.health,
    }));
    expect(restored.x).toBeCloseTo(snap.x, 1);
    expect(restored.y).toBeCloseTo(snap.y, 1);
    expect(restored.coins).toBe(snap.coins);
    expect(restored.health).toBe(snap.health);

    await page.waitForFunction(
      (prevSteps) => (window.__waveworld?.getStepCount() ?? 0) > prevSteps,
      snap.steps,
      { timeout: 5_000 },
    );
  });

  test('tab hidden for 5s advances 0 sim steps and does not fast-forward on return', async ({
    page,
  }) => {
    await page.goto('/');
    await waitForGameReady(page);
    await page.evaluate(() => window.__waveworld!.restart());
    await page.waitForFunction(() => (window.__waveworld?.getStepCount() ?? 0) >= 2);

    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'hidden',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });

    await page.waitForTimeout(150);
    const before = await page.evaluate(() => ({
      steps: window.__waveworld!.getStepCount(),
      time: window.__sim!.time,
    }));

    await page.waitForTimeout(5000);

    const during = await page.evaluate(() => ({
      steps: window.__waveworld!.getStepCount(),
      time: window.__sim!.time,
    }));
    expect(during.steps).toBe(before.steps);
    expect(during.time).toBe(before.time);

    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'visible',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });

    await page.waitForFunction(
      (prev) => (window.__waveworld?.getStepCount() ?? 0) > prev,
      before.steps,
      { timeout: 5_000 },
    );
    const after = await page.evaluate(() => window.__waveworld!.getStepCount());
    const delta = after - before.steps;
    expect(delta).toBeGreaterThan(0);
    // Must never fast-forward 5s (~300 steps).
    expect(delta).toBeLessThanOrEqual(40);
  });

  test('corrupt localStorage loads cleanly without crashing', async ({ page }) => {
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.addInitScript(() => {
      window.localStorage.setItem('waveworld_save_v1', '{bad');
    });

    await page.goto('/');
    await waitForGameReady(page);
    await page.waitForFunction(() => (window.__waveworld?.getStepCount() ?? 0) >= 3);

    const snap = await page.evaluate(() => window.__waveworld!.getState());
    expect(snap.shop.coins).toBe(0);
    expect(snap.shop.bought).toEqual({ jump: 0, health: 0, speed: 0 });
    expect(snap.player.maxHealth).toBe(100);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test('captures shop overlay screenshot in mobile-chromium', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile-chromium', 'Shop screenshot only in mobile-chromium');

    await page.goto('/');
    await waitForGameReady(page);
    await page.evaluate(() => {
      window.__sim!.player.coins = 15;
      window.__waveworld!.openShop();
    });
    await expect(page.locator('[data-testid="shop-overlay"]')).toBeVisible();
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(SCRATCH_DIR, 'qa-shop.png') });
  });
});
