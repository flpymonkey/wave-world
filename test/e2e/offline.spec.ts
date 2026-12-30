import { expect, test } from '@playwright/test';

test.describe('Offline PWA service worker support', () => {
  test('populates waveworld-v4 cache with Level 1 + Level 2 assets and reloads playable offline', async ({
    page,
    context,
  }) => {
    test.setTimeout(60_000);
    await page.goto('/');
    await page.waitForFunction(() => Boolean(window.__sim && window.__waveworld), {
      timeout: 20_000,
    });
    await expect(page.locator('#game-container canvas')).toBeVisible();

    const cacheInfo = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) {
        return {
          supported: false,
          hasCache: false,
          keyCount: 0,
          hasJs: false,
          hasCss: false,
          hasLevel2Data: false,
          hasLevel2Manifest: false,
          l2ArtCount: 0,
          keys: [] as string[],
        };
      }
      await navigator.serviceWorker.ready;
      const hasCache = await caches.has('waveworld-v4');
      if (!hasCache) {
        return {
          supported: true,
          hasCache: false,
          keyCount: 0,
          hasJs: false,
          hasCss: false,
          hasLevel2Data: false,
          hasLevel2Manifest: false,
          l2ArtCount: 0,
          keys: [] as string[],
        };
      }
      const cache = await caches.open('waveworld-v4');
      const keys = (await cache.keys()).map((r) => new URL(r.url).pathname);
      return {
        supported: true,
        hasCache,
        keyCount: keys.length,
        hasJs: keys.some((k) => k.endsWith('.js')),
        hasCss: keys.some((k) => k.endsWith('.css')),
        hasLevel2Data: keys.includes('/data/level2.json'),
        hasLevel2Manifest: keys.includes('/art/level2/manifest.json'),
        l2ArtCount: keys.filter((k) => k.startsWith('/art/level2/')).length,
        keys,
      };
    });

    console.log(
      'SW cache info (visit 1):',
      JSON.stringify({
        supported: cacheInfo.supported,
        hasCache: cacheInfo.hasCache,
        keyCount: cacheInfo.keyCount,
        hasJs: cacheInfo.hasJs,
        hasCss: cacheInfo.hasCss,
        hasLevel2Data: cacheInfo.hasLevel2Data,
        hasLevel2Manifest: cacheInfo.hasLevel2Manifest,
        l2ArtCount: cacheInfo.l2ArtCount,
      }),
    );

    expect(cacheInfo.supported).toBe(true);
    expect(cacheInfo.hasCache).toBe(true);
    expect(cacheInfo.keyCount).toBeGreaterThanOrEqual(250);
    expect(cacheInfo.hasLevel2Data).toBe(true);
    expect(cacheInfo.hasLevel2Manifest).toBe(true);
    expect(cacheInfo.keys.some((k) => k.startsWith('/art/level2/'))).toBe(true);

    // Wait a moment for any in-flight asset caching to finish.
    await page.waitForTimeout(1000);

    const pageErrors: string[] = [];
    const fatalConsoleErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') fatalConsoleErrors.push(msg.text());
    });

    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });

    await page.waitForFunction(() => Boolean(window.__sim && window.__waveworld), {
      timeout: 15_000,
    });
    await expect(page.locator('#game-container canvas')).toBeVisible();

    const step0 = await page.evaluate(() => window.__waveworld!.getStepCount());
    await page.waitForFunction(
      (prev) => (window.__waveworld?.getStepCount() ?? 0) > prev,
      step0,
      { timeout: 10_000 },
    );

    expect(pageErrors).toEqual([]);
    expect(fatalConsoleErrors).toEqual([]);
  });
});
