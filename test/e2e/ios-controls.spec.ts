import { expect, test, type Page } from '@playwright/test';

async function waitForGameReady(page: Page): Promise<void> {
  await page.waitForFunction(() => Boolean(window.__sim && window.__waveworld), {
    timeout: 15_000,
  });
  await expect(page.locator('#game-container canvas')).toBeVisible();
  await expect(page.locator('#loading-screen')).toHaveClass(/is-hidden/);
  await page.waitForTimeout(250);
}

function rectsOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return !(
    a.x + a.width <= b.x ||
    b.x + b.width <= a.x ||
    a.y + a.height <= b.y ||
    b.y + b.height <= a.y
  );
}

test.describe('iOS Safari mobile web controls & layout invariants', () => {
  test('viewport meta includes viewport-fit=cover and user-scalable=no plus Apple web-app tags', async ({
    page,
  }) => {
    await page.goto('/');
    await waitForGameReady(page);

    const metas = await page.evaluate(() => {
      const getMeta = (name: string) =>
        document.querySelector(`meta[name="${name}"]`)?.getAttribute('content') ?? null;
      return {
        viewport: getMeta('viewport'),
        appleCapable: getMeta('apple-mobile-web-app-capable'),
        appleStatusBar: getMeta('apple-mobile-web-app-status-bar-style'),
        appleTitle: getMeta('apple-mobile-web-app-title'),
        appleTouchIcon: document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href'),
        manifest: document.querySelector('link[rel="manifest"]')?.getAttribute('href'),
      };
    });

    expect(metas.viewport).toContain('viewport-fit=cover');
    expect(metas.viewport).toContain('user-scalable=no');
    expect(metas.appleCapable).toBe('yes');
    expect(metas.appleStatusBar).toBeTruthy();
    expect(metas.appleTitle).toBe('WaveWorld');
    expect(metas.appleTouchIcon).toBeTruthy();
    expect(metas.manifest).toBeTruthy();
  });

  test('touch buttons are >= 64px, inside 844x390 viewport, non-overlapping, with iOS touch CSS', async ({
    page,
  }) => {
    await page.goto('/');
    await waitForGameReady(page);

    const selectors = [
      'btn-left',
      'btn-right',
      'btn-jump',
      'hud-health',
      'hud-coins',
      'hud-wave-dist',
      'btn-mute',
    ];
    const boxes: Record<string, { x: number; y: number; width: number; height: number }> = {};

    for (const id of selectors) {
      const box = await page.locator(`[data-testid="${id}"]`).boundingBox();
      expect(box, `Missing boundingBox for ${id}`).not.toBeNull();
      boxes[id] = box!;
    }

    for (const btnId of ['btn-left', 'btn-right', 'btn-jump']) {
      const b = boxes[btnId];
      expect(b.width, `${btnId} width`).toBeGreaterThanOrEqual(64);
      expect(b.height, `${btnId} height`).toBeGreaterThanOrEqual(64);
      expect(b.x, `${btnId} left`).toBeGreaterThanOrEqual(0);
      expect(b.y, `${btnId} top`).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width, `${btnId} right`).toBeLessThanOrEqual(844);
      expect(b.y + b.height, `${btnId} bottom`).toBeLessThanOrEqual(390);
    }

    // No pairwise overlap among touch buttons and top HUD pills.
    const checked = ['btn-left', 'btn-right', 'btn-jump', 'hud-health', 'hud-coins'];
    for (let i = 0; i < checked.length; i += 1) {
      for (let j = i + 1; j < checked.length; j += 1) {
        const a = checked[i];
        const b = checked[j];
        expect(rectsOverlap(boxes[a], boxes[b]), `${a} overlaps ${b}`).toBe(false);
      }
    }

    // Check computed styles for touch-action/user-select + raw CSS text for iOS-only -webkit-touch-callout.
    const cssChecks = await page.evaluate(async () => {
      const results = ['btn-left', 'btn-right', 'btn-jump'].map((id) => {
        const el = document.querySelector(`[data-testid="${id}"]`)!;
        const cs = getComputedStyle(el);
        return {
          id,
          touchAction: cs.touchAction,
          userSelect: cs.userSelect || cs.getPropertyValue('-webkit-user-select'),
        };
      });

      const rawCssParts: string[] = [];
      for (const link of Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'))) {
        try {
          const res = await fetch(link.href);
          if (res.ok) rawCssParts.push(await res.text());
        } catch {
          // Ignore cross-origin styles
        }
      }
      for (const style of Array.from(document.querySelectorAll('style'))) {
        rawCssParts.push(style.textContent ?? '');
      }
      const rawCss = rawCssParts.join('\n');
      const touchBtnRule = /\.touch-btn\s*\{[^}]*-webkit-touch-callout\s*:\s*none/i.test(rawCss);
      const rootRule = /-webkit-touch-callout\s*:\s*none/i.test(rawCss);

      return { results, touchBtnRule, rootRule };
    });

    for (const r of cssChecks.results) {
      expect(r.touchAction, `${r.id} touch-action`).toBe('none');
      expect(r.userSelect, `${r.id} user-select`).toBe('none');
    }
    expect(cssChecks.touchBtnRule, '.touch-btn declares -webkit-touch-callout: none').toBe(true);
    expect(cssChecks.rootRule).toBe(true);
  });

  test('real TouchEvent multi-touch tracks independent touch identifiers', async ({ page }) => {
    await page.goto('/');
    await waitForGameReady(page);
    await page.evaluate(() => window.__waveworld!.restart());

    const outcome = await page.evaluate(() => {
      const rightEl = document.querySelector('[data-testid="btn-right"]')!;
      const jumpEl = document.querySelector('[data-testid="btn-jump"]')!;
      const rightRect = rightEl.getBoundingClientRect();
      const jumpRect = jumpEl.getBoundingClientRect();

      const makeTouch = (target: Element, id: number, x: number, y: number): Touch => {
        try {
          return new Touch({
            identifier: id,
            target,
            clientX: x,
            clientY: y,
            pageX: x,
            pageY: y,
            screenX: x,
            screenY: y,
          });
        } catch {
          const doc = document as Document & {
            createTouch?: (
              view: Window,
              t: EventTarget,
              identifier: number,
              pageX: number,
              pageY: number,
              screenX: number,
              screenY: number,
              clientX?: number,
              clientY?: number,
            ) => Touch;
          };
          if (typeof doc.createTouch === 'function') {
            return doc.createTouch(window, target, id, x, y, x, y, x, y);
          }
          return {
            identifier: id,
            target,
            clientX: x,
            clientY: y,
            pageX: x,
            pageY: y,
            screenX: x,
            screenY: y,
            radiusX: 1,
            radiusY: 1,
            rotationAngle: 0,
            force: 1,
          } as Touch;
        }
      };

      const fireTouch = (
        target: Element,
        type: string,
        touches: Touch[],
        targetTouches: Touch[],
        changedTouches: Touch[],
      ): void => {
        try {
          target.dispatchEvent(
            new TouchEvent(type, {
              bubbles: true,
              cancelable: true,
              touches,
              targetTouches,
              changedTouches,
            }),
          );
        } catch {
          const ev = new Event(type, { bubbles: true, cancelable: true });
          Object.defineProperty(ev, 'touches', { value: touches });
          Object.defineProperty(ev, 'targetTouches', { value: targetTouches });
          Object.defineProperty(ev, 'changedTouches', { value: changedTouches });
          target.dispatchEvent(ev);
        }
      };

      const t1 = makeTouch(rightEl, 1, rightRect.left + rightRect.width / 2, rightRect.top + rightRect.height / 2);
      const t2 = makeTouch(jumpEl, 2, jumpRect.left + jumpRect.width / 2, jumpRect.top + jumpRect.height / 2);

      fireTouch(rightEl, 'touchstart', [t1], [t1], [t1]);
      const afterRight = window.__waveworld!.getInput();

      fireTouch(jumpEl, 'touchstart', [t1, t2], [t2], [t2]);
      const afterBoth = window.__waveworld!.getInput();

      fireTouch(jumpEl, 'touchend', [t1], [], [t2]);
      const afterLiftJump = window.__waveworld!.getInput();

      fireTouch(rightEl, 'touchend', [], [], [t1]);
      const afterLiftAll = window.__waveworld!.getInput();

      return { afterRight, afterBoth, afterLiftJump, afterLiftAll };
    });

    expect(outcome.afterRight).toEqual({ left: false, right: true, jump: false, down: false });
    expect(outcome.afterBoth).toEqual({ left: false, right: true, jump: true, down: false });
    expect(outcome.afterLiftJump).toEqual({ left: false, right: true, jump: false, down: false });
    expect(outcome.afterLiftAll).toEqual({ left: false, right: false, jump: false, down: false });
  });

  test('sliding left thumb from btn-left to btn-right switches direction without lifting', async ({
    page,
  }) => {
    await page.goto('/');
    await waitForGameReady(page);
    await page.evaluate(() => window.__waveworld!.restart());

    const outcome = await page.evaluate(() => {
      const leftEl = document.querySelector('[data-testid="btn-left"]')!;
      const rightEl = document.querySelector('[data-testid="btn-right"]')!;
      const lr = leftEl.getBoundingClientRect();
      const rr = rightEl.getBoundingClientRect();

      const makeTouch = (target: Element, id: number, x: number, y: number): Touch => {
        try {
          return new Touch({
            identifier: id,
            target,
            clientX: x,
            clientY: y,
            pageX: x,
            pageY: y,
            screenX: x,
            screenY: y,
          });
        } catch {
          const doc = document as Document & {
            createTouch?: (
              view: Window,
              t: EventTarget,
              identifier: number,
              pageX: number,
              pageY: number,
              screenX: number,
              screenY: number,
              clientX?: number,
              clientY?: number,
            ) => Touch;
          };
          if (typeof doc.createTouch === 'function') {
            return doc.createTouch(window, target, id, x, y, x, y, x, y);
          }
          return {
            identifier: id,
            target,
            clientX: x,
            clientY: y,
            pageX: x,
            pageY: y,
            screenX: x,
            screenY: y,
            radiusX: 1,
            radiusY: 1,
            rotationAngle: 0,
            force: 1,
          } as Touch;
        }
      };

      const fireTouch = (
        target: Element,
        type: string,
        touches: Touch[],
        targetTouches: Touch[],
        changedTouches: Touch[],
      ): void => {
        try {
          target.dispatchEvent(
            new TouchEvent(type, {
              bubbles: true,
              cancelable: true,
              touches,
              targetTouches,
              changedTouches,
            }),
          );
        } catch {
          const ev = new Event(type, { bubbles: true, cancelable: true });
          Object.defineProperty(ev, 'touches', { value: touches });
          Object.defineProperty(ev, 'targetTouches', { value: targetTouches });
          Object.defineProperty(ev, 'changedTouches', { value: changedTouches });
          target.dispatchEvent(ev);
        }
      };

      const tStart = makeTouch(leftEl, 7, lr.left + lr.width / 2, lr.top + lr.height / 2);
      fireTouch(leftEl, 'touchstart', [tStart], [tStart], [tStart]);
      const initial = window.__waveworld!.getInput();

      // Slide across midpoint onto btn-right using the same touch identifier 7.
      const tEndPos = makeTouch(leftEl, 7, rr.left + rr.width / 2, rr.top + rr.height / 2);
      fireTouch(leftEl, 'touchmove', [tEndPos], [tEndPos], [tEndPos]);
      const slid = window.__waveworld!.getInput();

      fireTouch(leftEl, 'touchend', [], [], [tEndPos]);
      const released = window.__waveworld!.getInput();

      return { initial, slid, released };
    });

    expect(outcome.initial.left).toBe(true);
    expect(outcome.initial.right).toBe(false);
    expect(outcome.slid.left).toBe(false);
    expect(outcome.slid.right).toBe(true);
    expect(outcome.released.left).toBe(false);
    expect(outcome.released.right).toBe(false);
  });

  test('touchcancel and window blur clear all held inputs immediately', async ({ page }) => {
    await page.goto('/');
    await waitForGameReady(page);
    await page.evaluate(() => window.__waveworld!.restart());

    const outcome = await page.evaluate(() => {
      const rightEl = document.querySelector('[data-testid="btn-right"]')!;
      const jumpEl = document.querySelector('[data-testid="btn-jump"]')!;
      const rr = rightEl.getBoundingClientRect();
      const jr = jumpEl.getBoundingClientRect();

      const makeTouch = (target: Element, id: number, x: number, y: number): Touch => {
        try {
          return new Touch({
            identifier: id,
            target,
            clientX: x,
            clientY: y,
            pageX: x,
            pageY: y,
            screenX: x,
            screenY: y,
          });
        } catch {
          const doc = document as Document & {
            createTouch?: (
              view: Window,
              t: EventTarget,
              identifier: number,
              pageX: number,
              pageY: number,
              screenX: number,
              screenY: number,
              clientX?: number,
              clientY?: number,
            ) => Touch;
          };
          if (typeof doc.createTouch === 'function') {
            return doc.createTouch(window, target, id, x, y, x, y, x, y);
          }
          return {
            identifier: id,
            target,
            clientX: x,
            clientY: y,
            pageX: x,
            pageY: y,
            screenX: x,
            screenY: y,
            radiusX: 1,
            radiusY: 1,
            rotationAngle: 0,
            force: 1,
          } as Touch;
        }
      };

      const fireTouch = (
        target: Element,
        type: string,
        touches: Touch[],
        targetTouches: Touch[],
        changedTouches: Touch[],
      ): void => {
        try {
          target.dispatchEvent(
            new TouchEvent(type, {
              bubbles: true,
              cancelable: true,
              touches,
              targetTouches,
              changedTouches,
            }),
          );
        } catch {
          const ev = new Event(type, { bubbles: true, cancelable: true });
          Object.defineProperty(ev, 'touches', { value: touches });
          Object.defineProperty(ev, 'targetTouches', { value: targetTouches });
          Object.defineProperty(ev, 'changedTouches', { value: changedTouches });
          target.dispatchEvent(ev);
        }
      };

      const t1 = makeTouch(rightEl, 11, rr.left + rr.width / 2, rr.top + rr.height / 2);
      const t2 = makeTouch(jumpEl, 12, jr.left + jr.width / 2, jr.top + jr.height / 2);

      fireTouch(rightEl, 'touchstart', [t1], [t1], [t1]);
      fireTouch(jumpEl, 'touchstart', [t1, t2], [t2], [t2]);
      const heldBeforeCancel = window.__waveworld!.getInput();

      fireTouch(rightEl, 'touchcancel', [t2], [], [t1]);
      fireTouch(jumpEl, 'touchcancel', [], [], [t2]);
      const afterCancel = window.__waveworld!.getInput();

      // Re-hold via both TouchEvent and PointerEvent, then trigger window blur.
      fireTouch(rightEl, 'touchstart', [t1], [t1], [t1]);
      jumpEl.dispatchEvent(
        new PointerEvent('pointerdown', {
          pointerId: 99,
          pointerType: 'touch',
          clientX: jr.left + jr.width / 2,
          clientY: jr.top + jr.height / 2,
          bubbles: true,
          cancelable: true,
        }),
      );
      const heldBeforeBlur = window.__waveworld!.getInput();

      window.dispatchEvent(new Event('blur'));
      const duringBlur = window.__waveworld!.getInput();

      window.dispatchEvent(new Event('focus'));
      const afterFocus = window.__waveworld!.getInput();

      return { heldBeforeCancel, afterCancel, heldBeforeBlur, duringBlur, afterFocus };
    });

    expect(outcome.heldBeforeCancel).toEqual({ left: false, right: true, jump: true, down: false });
    expect(outcome.afterCancel).toEqual({ left: false, right: false, jump: false, down: false });
    expect(outcome.heldBeforeBlur).toEqual({ left: false, right: true, jump: true, down: false });
    expect(outcome.duringBlur).toEqual({ left: false, right: false, jump: false, down: false });
    expect(outcome.afterFocus).toEqual({ left: false, right: false, jump: false, down: false });
  });

  test('rapid multi-tapping causes zero scroll and zero visual viewport zoom', async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto('/');
    await waitForGameReady(page);

    const btnLeft = page.locator('[data-testid="btn-left"]');
    const btnRight = page.locator('[data-testid="btn-right"]');
    const btnJump = page.locator('[data-testid="btn-jump"]');

    // Restart before each 3-tap burst so the chasing wave does not open the shop and hide controls mid-test.
    for (let i = 0; i < 6; i += 1) {
      await page.evaluate(() => window.__waveworld!.restart());
      await btnRight.tap();
      await btnJump.tap();
      await btnLeft.tap();
    }

    const metrics = await page.evaluate(() => ({
      scrollX: window.scrollX,
      scrollY: window.scrollY,
      scale: window.visualViewport?.scale ?? 1,
    }));

    expect(metrics.scrollX).toBe(0);
    expect(metrics.scrollY).toBe(0);
    expect(metrics.scale).toBeLessThanOrEqual(1.01);
  });
});
