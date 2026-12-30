import { expect, test, type Page } from '@playwright/test';

type LevelId = 'level1' | 'level2';

type AnimSample = {
  t: number;
  step: number;
  state: string;
  clip: string;
  frameIndex: number;
  frameKey: string;
  timeScale: number;
  airTime: number;
  bumpTimer: number;
  hurtAnimTimer: number;
  x: number;
  y: number;
  vy: number;
  grounded: boolean;
  rotDeg: number;
  health: number;
  isShopOpen: boolean;
};

type SamplerWindow = Window & {
  __animSamples?: AnimSample[];
  __animSamplerRunning?: boolean;
  __animSamplerRaf?: number;
};

function attachErrorGuards(page: Page): () => void {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const badHttp: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  page.on('response', (res) => {
    if (res.status() >= 400) {
      badHttp.push(`HTTP ${res.status()} ${res.url()}`);
    }
  });

  return () => {
    expect(consoleErrors, `console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
    expect(pageErrors, `page errors: ${pageErrors.join(' | ')}`).toEqual([]);
    expect(badHttp, `HTTP >=400: ${badHttp.join(' | ')}`).toEqual([]);
  };
}

async function bootLevel(page: Page, levelId: LevelId): Promise<void> {
  await page.addInitScript((lvl) => {
    window.localStorage.setItem('waveworld_level_v1', lvl);
  }, levelId);
  await page.goto('/');
  await page.waitForFunction(
    (lvl) =>
      Boolean(window.__sim && window.__waveworld) && window.__waveworld!.getLevelId() === lvl,
    levelId,
    { timeout: 30_000 },
  );
  await expect(page.locator('#game-container canvas')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#loading-screen')).toHaveClass(/is-hidden/, { timeout: 30_000 });
  await page.waitForTimeout(350);
  await resetRunToGrounded(page);
}

async function resetRunToGrounded(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.__waveworld!.restart();
  });
  await page.waitForFunction(
    () => Boolean(window.__sim?.player.grounded && !window.__sim?.player.isShopOpen),
    undefined,
    { timeout: 15_000 },
  );
  // Let spawn landing settle so initial state is clean 'idle'.
  await page.waitForTimeout(180);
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

async function startAnimSampler(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as SamplerWindow;
    if (w.__animSamplerRaf !== undefined) {
      cancelAnimationFrame(w.__animSamplerRaf);
    }
    w.__animSamples = [];
    w.__animSamplerRunning = true;

    const tick = () => {
      if (!w.__animSamplerRunning) return;
      const anim = window.__waveworld?.getPlayerAnimState();
      const p = window.__sim?.player;
      const step = window.__waveworld?.getStepCount() ?? 0;
      if (anim && p) {
        w.__animSamples!.push({
          t: window.__sim?.time ?? 0,
          step,
          state: anim.state,
          clip: anim.clip,
          frameIndex: anim.frameIndex,
          frameKey: anim.frameKey,
          timeScale: anim.timeScale,
          airTime: anim.airTime,
          bumpTimer: anim.bumpTimer,
          hurtAnimTimer: anim.hurtAnimTimer,
          x: p.x,
          y: p.y,
          vy: p.vy,
          grounded: p.grounded,
          rotDeg: p.rotationDeg,
          health: p.health,
          isShopOpen: p.isShopOpen,
        });
      }
      w.__animSamplerRaf = requestAnimationFrame(tick);
    };
    tick();
  });
}

async function stopAndReadAnimSamples(page: Page): Promise<AnimSample[]> {
  return page.evaluate(() => {
    const w = window as SamplerWindow;
    w.__animSamplerRunning = false;
    if (w.__animSamplerRaf !== undefined) {
      cancelAnimationFrame(w.__animSamplerRaf);
      w.__animSamplerRaf = undefined;
    }
    return (w.__animSamples ?? []).slice();
  });
}

function summarizeStates(samples: AnimSample[]): string {
  const runs: string[] = [];
  for (const s of samples) {
    if (runs.length === 0 || runs[runs.length - 1] !== s.state) {
      runs.push(s.state);
    }
  }
  return runs.join(' -> ');
}

function findSequentialMilestones(samples: AnimSample[], sequence: string[]): number[] {
  const indices: number[] = [];
  let cursor = 0;
  for (const target of sequence) {
    let found = -1;
    for (let i = cursor; i < samples.length; i += 1) {
      if (samples[i].state === target) {
        found = i;
        break;
      }
    }
    if (found === -1) break;
    indices.push(found);
    cursor = found + 1;
  }
  return indices;
}

const LEVELS: readonly LevelId[] = ['level1', 'level2'];

for (const levelId of LEVELS) {
  test.describe(`Hero animations (${levelId})`, () => {
    test('plays smooth full jump arc (run -> jump_rise -> jump_apex -> fall -> land -> run)', async ({
      page,
    }) => {
      test.setTimeout(60_000);
      const assertClean = attachErrorGuards(page);

      await bootLevel(page, levelId);
      const launchX = levelId === 'level1' ? -12.6 : 0.5;

      await sendPointerOn(page, '[data-testid="btn-right"]', 'pointerdown', 1);
      await page.waitForFunction(
        () => window.__waveworld?.getPlayerAnimState().state === 'run',
        undefined,
        { timeout: 10_000 },
      );

      // Fire real touch pointerdown on btn-jump synchronously on the exact rAF frame
      // entering the verified clear landing runway (L1: x>=-12.6, L2: x>=0.5) so
      // villager collisions don't mask 'land' on either 3 FPS SwiftShader or WebKit.
      await page.evaluate((targetX) => {
        const w = window as SamplerWindow;
        if (w.__animSamplerRaf !== undefined) {
          cancelAnimationFrame(w.__animSamplerRaf);
        }
        w.__animSamples = [];
        w.__animSamplerRunning = true;
        let jumped = false;

        const el = document.querySelector('[data-testid="btn-jump"]');
        if (!el) throw new Error('Missing element: [data-testid="btn-jump"]');
        const r = el.getBoundingClientRect();

        const tick = () => {
          if (!w.__animSamplerRunning) return;
          const anim = window.__waveworld?.getPlayerAnimState();
          const p = window.__sim?.player;
          const step = window.__waveworld?.getStepCount() ?? 0;
          if (anim && p) {
            if (jumped || p.x >= targetX - 1.5) {
              w.__animSamples!.push({
                t: window.__sim?.time ?? 0,
                step,
                state: anim.state,
                clip: anim.clip,
                frameIndex: anim.frameIndex,
                frameKey: anim.frameKey,
                timeScale: anim.timeScale,
                airTime: anim.airTime,
                bumpTimer: anim.bumpTimer,
                hurtAnimTimer: anim.hurtAnimTimer,
                x: p.x,
                y: p.y,
                vy: p.vy,
                grounded: p.grounded,
                rotDeg: p.rotationDeg,
                health: p.health,
                isShopOpen: p.isShopOpen,
              });
            }
            if (!jumped && p.x >= targetX && p.grounded && anim.state === 'run') {
              jumped = true;
              el.dispatchEvent(
                new PointerEvent('pointerdown', {
                  pointerId: 2,
                  pointerType: 'touch',
                  isPrimary: false,
                  clientX: r.left + r.width / 2,
                  clientY: r.top + r.height / 2,
                  bubbles: true,
                  cancelable: true,
                }),
              );
            }
          }
          w.__animSamplerRaf = requestAnimationFrame(tick);
        };
        tick();
      }, launchX);

      // Hold Jump until the sim consumes the press and enters jump_rise (safe at ~3 FPS SwiftShader/WebKit).
      await page.waitForFunction(
        () => window.__waveworld?.getPlayerAnimState().state === 'jump_rise',
        undefined,
        { timeout: 15_000 },
      );
      await sendPointerOn(page, '[data-testid="btn-jump"]', 'pointerup', 2);

      // Wait until the full arc finishes (land observed and back into 'run').
      await page.waitForFunction(
        () => {
          const samples = (window as SamplerWindow).__animSamples ?? [];
          const seq = ['run', 'jump_rise', 'jump_apex', 'fall', 'land', 'run'];
          let cursor = 0;
          for (const target of seq) {
            let found = false;
            for (let i = cursor; i < samples.length; i += 1) {
              if (samples[i].state === target) {
                cursor = i + 1;
                found = true;
                break;
              }
            }
            if (!found) return false;
          }
          return true;
        },
        undefined,
        { timeout: 25_000 },
      );

      await sendPointerOn(page, '[data-testid="btn-right"]', 'pointerup', 1);
      const samples = await stopAndReadAnimSamples(page);

      const expected = ['run', 'jump_rise', 'jump_apex', 'fall', 'land', 'run'];
      const indices = findSequentialMilestones(samples, expected);
      expect(
        indices.length,
        `Missing jump arc milestones in [${summarizeStates(samples)}]`,
      ).toBe(expected.length);

      for (let i = 1; i < indices.length; i += 1) {
        expect(indices[i]).toBeGreaterThan(indices[i - 1]);
      }

      // Assert zero backwards fall -> jump_rise glitches across the entire arc window.
      const arcSlice = samples.slice(indices[1], indices[5] + 1);
      let sawFall = false;
      for (const s of arcSlice) {
        if (s.state === 'fall') sawFall = true;
        expect(
          !(sawFall && s.state === 'jump_rise'),
          `Backwards fall -> jump_rise glitch inside arc: ${summarizeStates(arcSlice)}`,
        ).toBe(true);
        expect(s.isShopOpen, 'Shop should not open during jump arc').toBe(false);
      }

      assertClean();
    });

    test('holds steady run cadence across waving ground with zero spurious air flickers', async ({
      page,
    }) => {
      test.setTimeout(60_000);
      const assertClean = attachErrorGuards(page);

      await bootLevel(page, levelId);

      await sendPointerOn(page, '[data-testid="btn-right"]', 'pointerdown', 1);
      await page.waitForFunction(
        () => window.__waveworld?.getPlayerAnimState().state === 'run',
        undefined,
        { timeout: 10_000 },
      );

      await startAnimSampler(page);
      const tStart = await page.evaluate(() => window.__sim!.time);
      // Run >= 1.5s sim time and until at least 6 distinct hero_run frames are rendered
      // (accommodates ~3 FPS SwiftShader/WebKit where Phaser smooths anim delta per frame).
      await page.waitForFunction(
        (start) => {
          const elapsed = (window.__sim?.time ?? 0) - start;
          if (elapsed < 1.5) return false;
          const samples = (window as SamplerWindow).__animSamples ?? [];
          const keys = new Set(samples.filter((s) => s.state === 'run').map((s) => s.frameKey));
          return keys.size >= 6 || elapsed >= 3.2;
        },
        tStart,
        { timeout: 30_000 },
      );
      await sendPointerOn(page, '[data-testid="btn-right"]', 'pointerup', 1);

      const samples = await stopAndReadAnimSamples(page);
      expect(samples.length).toBeGreaterThanOrEqual(12);

      const runSamples = samples.filter((s) => s.state === 'run');
      expect(
        runSamples.length,
        `Expected substantial run samples in ${summarizeStates(samples)}`,
      ).toBeGreaterThanOrEqual(8);

      const distinctFrameKeys = new Set<string>();
      const distinctFrameIndices = new Set<number>();

      for (const s of samples) {
        // Zero spurious air flickers while running over waves; allow villager bump or genuine body tilt > 16 deg.
        const allowed =
          s.state === 'run' ||
          s.state === 'bump' ||
          (s.state === 'tumble' && Math.abs(s.rotDeg) > 16);
        expect(
          allowed,
          `Spurious state '${s.state}' during wave run (x=${s.x.toFixed(2)}, vy=${s.vy.toFixed(2)}, airTime=${s.airTime.toFixed(3)}, rot=${s.rotDeg.toFixed(1)}, seq=${summarizeStates(samples)})`,
        ).toBe(true);
      }

      for (const s of runSamples) {
        expect(s.timeScale).toBeGreaterThanOrEqual(0.78);
        expect(s.timeScale).toBeLessThanOrEqual(1.75);
        expect(s.frameKey).toMatch(/^hero_run_(0[0-9]|1[01])$/);
        // Phaser 3 AnimationFrame.index is 1-based (1..12 for a 12-frame clip).
        expect(s.frameIndex).toBeGreaterThanOrEqual(1);
        expect(s.frameIndex).toBeLessThanOrEqual(12);
        distinctFrameKeys.add(s.frameKey);
        distinctFrameIndices.add(s.frameIndex);
      }

      expect(
        distinctFrameKeys.size,
        `Expected multiple distinct hero_run frames across 0..11, got: ${[...distinctFrameKeys].join(', ')}`,
      ).toBeGreaterThanOrEqual(6);
      expect(distinctFrameIndices.size).toBeGreaterThanOrEqual(6);

      assertClean();
    });

    test('triggers bump on villager contact, hurt on hazard contact, and tumble self-righting cleanly', async ({
      page,
    }) => {
      test.setTimeout(60_000);
      const assertClean = attachErrorGuards(page);

      // 1) Bump: run straight into start-zone villagers using real touch controls.
      await bootLevel(page, levelId);
      const startX = await page.evaluate(() => window.__sim!.player.x);
      await startAnimSampler(page);
      await sendPointerOn(page, '[data-testid="btn-right"]', 'pointerdown', 1);
      await page.waitForFunction(
        () =>
          ((window as SamplerWindow).__animSamples ?? []).some(
            (s) => s.state === 'bump' && s.bumpTimer > 0,
          ),
        undefined,
        { timeout: 15_000 },
      );
      await sendPointerOn(page, '[data-testid="btn-right"]', 'pointerup', 1);
      const bumpSamples = await stopAndReadAnimSamples(page);
      const bumpHit = bumpSamples.find((s) => s.state === 'bump' && s.bumpTimer > 0);
      expect(bumpHit, `Expected bump in [${summarizeStates(bumpSamples)}]`).toBeTruthy();
      expect(bumpHit!.x).toBeGreaterThan(startX + 3);

      // 2) Hurt: verify hazard contact triggers hurtAnimTimer > 0 + 'hurt' and recovers cleanly.
      await resetRunToGrounded(page);
      await startAnimSampler(page);
      const hurtSetup = await page.evaluate(() => {
        const sim = window.__sim!;
        type FixtureMetaLike = {
          isPlayer?: boolean;
          isFootSensor?: boolean;
          isHazard?: boolean;
          isSensor?: boolean;
          kind?: string;
        };
        let playerBody: ReturnType<typeof sim.world.getBodyList> = null;
        let hazardBody: ReturnType<typeof sim.world.getBodyList> = null;
        let hazardKind = '';
        let bestX = Infinity;

        for (let b = sim.world.getBodyList(); b; b = b.getNext()) {
          for (let f = b.getFixtureList(); f; f = f.getNext()) {
            const meta = f.getUserData() as FixtureMetaLike | null;
            if (!meta) continue;
            if (meta.isPlayer && !meta.isFootSensor) {
              playerBody = b;
            }
            if (meta.isHazard && !meta.isSensor && meta.kind === 'spike rock') {
              const bx = b.getPosition().x;
              if (bx > sim.player.x && bx < bestX) {
                bestX = bx;
                hazardBody = b;
                hazardKind = meta.kind;
              }
            }
          }
        }
        if (!playerBody || !hazardBody) {
          return { ok: false, reason: 'Missing player or spike rock body' };
        }
        const startHealth = sim.player.health;
        const hp = hazardBody.getPosition();
        playerBody.setLinearVelocity({ x: 0, y: 0 });
        playerBody.setAngularVelocity(0);
        playerBody.setTransform({ x: hp.x, y: hp.y + 0.6 }, 0);
        playerBody.setAwake(true);
        return { ok: true, hazardKind, startHealth, hx: hp.x, hy: hp.y };
      });
      expect(hurtSetup.ok, JSON.stringify(hurtSetup)).toBe(true);

      await page.waitForFunction(
        () =>
          ((window as SamplerWindow).__animSamples ?? []).some(
            (s) => s.state === 'hurt' && s.hurtAnimTimer > 0,
          ),
        undefined,
        { timeout: 10_000 },
      );

      // Nudge hero safely away from the hazard & verify clean recovery out of 'hurt'.
      await page.evaluate(() => {
        const sim = window.__sim!;
        for (let b = sim.world.getBodyList(); b; b = b.getNext()) {
          for (let f = b.getFixtureList(); f; f = f.getNext()) {
            const meta = f.getUserData() as { isPlayer?: boolean; isFootSensor?: boolean } | null;
            if (meta?.isPlayer && !meta.isFootSensor) {
              const p = b.getPosition();
              b.setLinearVelocity({ x: 0, y: 0 });
              b.setAngularVelocity(0);
              b.setTransform({ x: p.x - 4.0, y: p.y + 1.5 }, 0);
              b.setAwake(true);
              return;
            }
          }
        }
      });

      await page.waitForFunction(
        () => {
          const s = window.__waveworld?.getPlayerAnimState();
          return Boolean(s && s.hurtAnimTimer === 0 && (s.state === 'idle' || s.state === 'run'));
        },
        undefined,
        { timeout: 10_000 },
      );
      const hurtSamples = await stopAndReadAnimSamples(page);
      const hurtHit = hurtSamples.find((s) => s.state === 'hurt' && s.hurtAnimTimer > 0);
      expect(hurtHit, `Expected hurt in [${summarizeStates(hurtSamples)}]`).toBeTruthy();
      expect(hurtHit!.health).toBeLessThan(hurtSetup.startHealth!);
      expect(hurtHit!.isShopOpen).toBe(false);

      // 3) Tumble: tip player rotation > 28 deg -> enters 'tumble', self-rights < 16 deg -> exits cleanly.
      await resetRunToGrounded(page);
      await startAnimSampler(page);
      const tumbleOk = await page.evaluate(() => {
        const sim = window.__sim!;
        for (let b = sim.world.getBodyList(); b; b = b.getNext()) {
          for (let f = b.getFixtureList(); f; f = f.getNext()) {
            const meta = f.getUserData() as { isPlayer?: boolean; isFootSensor?: boolean } | null;
            if (meta?.isPlayer && !meta.isFootSensor) {
              b.setAngularVelocity(0);
              b.setTransform(b.getPosition(), (52 * Math.PI) / 180);
              b.setAwake(true);
              return true;
            }
          }
        }
        return false;
      });
      expect(tumbleOk).toBe(true);

      await page.waitForFunction(
        () => {
          const samples = (window as SamplerWindow).__animSamples ?? [];
          const tumbleIdx = samples.findIndex((s) => s.state === 'tumble');
          if (tumbleIdx < 0) return false;
          return samples
            .slice(tumbleIdx + 1)
            .some((s) => Math.abs(s.rotDeg) < 16 && (s.state === 'idle' || s.state === 'run'));
        },
        undefined,
        { timeout: 10_000 },
      );
      const tumbleSamples = await stopAndReadAnimSamples(page);
      const tumbleIdx = tumbleSamples.findIndex((s) => s.state === 'tumble');
      expect(
        tumbleIdx,
        `Expected tumble in [${summarizeStates(tumbleSamples)}]`,
      ).toBeGreaterThanOrEqual(0);
      const recovered = tumbleSamples
        .slice(tumbleIdx + 1)
        .find((s) => Math.abs(s.rotDeg) < 16 && (s.state === 'idle' || s.state === 'run'));
      expect(
        recovered,
        `Expected recovery after tumble in [${summarizeStates(tumbleSamples)}]`,
      ).toBeTruthy();

      assertClean();
    });
  });
}
