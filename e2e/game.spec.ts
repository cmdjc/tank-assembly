import { test, expect, type Page } from '@playwright/test';

const PROGRESS_KEY = 'tank-assembly:progress';

/** Subset of the in-page hooks used here (see src/app.ts and src/ui/builder.ts). */
interface Vec3 extends Array<number> {}
interface HookTank {
  state: { destroyed: Set<string>; hp: Record<string, number> };
  pose(): { pos: Vec3 };
  turretPivot(): Vec3;
  aimAt(p: [number, number, number]): void;
}
interface HookFight {
  ready: Promise<void>;
  world: { obstacles: { kind?: string; center: Vec3; half: Vec3 }[]; shells: unknown[]; rapier: { colliders: { len(): number } } } | null;
  player: HookTank | null;
  enemies: HookTank[];
  state(): { won: boolean | null; playerHpFraction: number; enemiesAlive: number };
  paused(): boolean;
  simTime(): number;
}
interface HookGame {
  screen(): string;
  progress(): { levelsCompleted: number };
  design(): { parts: unknown[] };
  startLevel(id: number): boolean;
  fight: HookFight | null;
}
type W = Window & { __game?: HookGame };

/** Collects page errors and console errors; GL driver chatter is ignored. */
function watchErrors(page: Page): { errors: string[] } {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/GL Driver Message|swiftshader|GPU stall|ReadPixels/i.test(t)) return;
    errors.push(`console.error: ${t}`);
  });
  return { errors };
}

async function seedProgress(page: Page, levelsCompleted: number): Promise<void> {
  await page.addInitScript(
    ([k, v]) => {
      // Only seed on the first load of this page so a later reload keeps whatever the game saved.
      if (!sessionStorage.getItem('seeded')) {
        localStorage.setItem(k, JSON.stringify({ levelsCompleted: v }));
        sessionStorage.setItem('seeded', '1');
      }
    },
    [PROGRESS_KEY, levelsCompleted] as const,
  );
}

const game = <T>(page: Page, fn: (g: HookGame) => T): Promise<T> =>
  page.evaluate(`(${fn.toString()})(window.__game)`) as Promise<T>;

async function toLevelSelect(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByTestId('start').click();
  const fight = page.locator('button.tb-fight');
  await expect(fight).toBeEnabled();
  await fight.click();
}

async function startLevelByUi(page: Page, id: number): Promise<void> {
  await toLevelSelect(page);
  await page.getByTestId(`level-${id}`).click();
  await page.waitForFunction(() => (window as W).__game?.fight?.world != null);
  await page.evaluate(() => (window as W).__game!.fight!.ready);
}

/** Wraps world.step / stepCombat in the page so tests can see whether the simulation still runs. */
async function countSteps(page: Page): Promise<() => Promise<{ step: number; combat: number }>> {
  await page.evaluate(() => {
    const w = (window as W).__game!.fight!.world as unknown as {
      step(dt: number): void;
      stepCombat(dt: number): unknown;
      __n?: { step: number; combat: number };
    };
    const n = (w.__n = { step: 0, combat: 0 });
    const s = w.step.bind(w);
    const c = w.stepCombat.bind(w);
    w.step = (dt) => {
      n.step++;
      s(dt);
    };
    w.stepCombat = (dt) => {
      n.combat++;
      return c(dt);
    };
  });
  return () => page.evaluate(() => ((window as W).__game!.fight!.world as unknown as { __n: { step: number; combat: number } }).__n);
}

test.describe('tank assembly', () => {
  test('full flow: menu, builder, level select, win level 1 with real input, persistence', async ({ page }) => {
    const w = watchErrors(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Tank Assembly' })).toBeVisible();
    expect(await game(page, (g) => g.screen())).toBe('menu');
    expect(await game(page, (g) => g.progress())).toEqual({ levelsCompleted: 0 });

    await page.getByTestId('start').click();
    expect(await game(page, (g) => g.screen())).toBe('builder');
    await expect(page.locator('.tb-ok')).toHaveText('Design is valid.');
    const fightBtn = page.locator('button.tb-fight');
    await expect(fightBtn).toBeEnabled();
    expect(await game(page, (g) => g.design().parts.length)).toBe(7);
    await fightBtn.click();

    expect(await game(page, (g) => g.screen())).toBe('levels');
    await expect(page.getByTestId('level-1')).toBeEnabled();
    await expect(page.getByTestId('level-2')).toBeDisabled();
    await expect(page.getByTestId('level-3')).toBeDisabled();
    await page.getByTestId('level-1').click();

    await page.waitForFunction(() => (window as W).__game?.fight?.world != null);
    await page.evaluate(() => (window as W).__game!.fight!.ready);
    await expect(page.getByTestId('loading')).toHaveCount(0);
    expect(await game(page, (g) => g.screen())).toBe('fight');
    expect(await game(page, (g) => g.fight!.enemies.length)).toBe(1);
    const steps = await countSteps(page);

    // Input: W and the left mouse button are real input events. The mouse never moves over the canvas, so the
    // game keeps the aim set through the hook; an in-page loop (one call per rendered frame) points the
    // turret at the nearest living enemy, standing in for the mouse so the test does not depend on the camera.
    await page.evaluate(() => {
      const tick = (): void => {
        const f = (window as W).__game?.fight;
        if (!f || f.state().won !== null) return;
        const alive = f.enemies.filter((e) => !e.state.destroyed.has('hull'));
        if (alive.length) f.player!.aimAt(alive[0].turretPivot() as [number, number, number]);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await page.mouse.down();
    await page.keyboard.down('KeyW');
    await page.waitForFunction(
      () => {
        const f = (window as W).__game!.fight!;
        const a = f.player!.turretPivot();
        const b = f.enemies[0].turretPivot();
        return Math.hypot(a[0] - b[0], a[2] - b[2]) < 20 || f.state().won !== null;
      },
      undefined,
      { timeout: 80_000 },
    );
    await page.keyboard.up('KeyW');

    await expect(page.getByTestId('result')).toBeVisible({ timeout: 80_000 });
    await page.mouse.up();
    await expect(page.getByTestId('result').getByRole('heading')).toHaveText('Victory!');
    const unlocked = page.getByTestId('unlocked');
    await expect(unlocked).toContainText('Heavy Track');
    await expect(unlocked).toContainText('Heavy Gun');
    expect(await game(page, (g) => g.progress())).toEqual({ levelsCompleted: 1 });

    // Simulation is frozen behind the result overlay (task B1).
    const frozen = await steps();
    expect(frozen.step).toBeGreaterThan(100);
    await page.waitForTimeout(800);
    expect(await steps()).toEqual(frozen);

    // Persistence: reload keeps progress; level 2 is enabled, level 3 still locked.
    await page.reload();
    await page.waitForFunction(() => (window as W).__game !== undefined);
    expect(await game(page, (g) => g.progress())).toEqual({ levelsCompleted: 1 });
    expect(await page.evaluate((k) => localStorage.getItem(k), PROGRESS_KEY)).toBe('{"levelsCompleted":1}');
    await page.getByTestId('start').click();
    await expect(page.locator('button[data-part="gun-heavy"]')).toBeEnabled();
    await expect(page.locator('button[data-part="hull-heavy"]')).toBeDisabled();
    await page.locator('button.tb-fight').click();
    await expect(page.getByTestId('level-1')).toBeEnabled();
    await expect(page.getByTestId('level-2')).toBeEnabled();
    await expect(page.getByTestId('level-3')).toBeDisabled();

    expect(w.errors).toEqual([]);
  });

  test('builds the starter tank from scratch with real clicks', async ({ page }) => {
    const w = watchErrors(page);
    await page.goto('/?dev=builder');
    await page.waitForFunction(() => !!(window as unknown as { __builder?: unknown }).__builder);
    const hasBuilder = () =>
      page.evaluate(() => (window as unknown as { __builder: { model: { design: { parts: unknown[] } } } }).__builder.model.design.parts.length);
    expect(await hasBuilder()).toBe(0);
    const fightBtn = page.locator('button.tb-fight');
    await expect(fightBtn).toBeDisabled();

    // Look straight down so each target cell maps cleanly to one screen position.
    await page.evaluate(() => {
      const b = (window as unknown as { __builder: { setCamera(t: number, p: number, d: number): void } }).__builder;
      b.setCamera(0, 0.1, 9);
    });

    // The starter layout (src/logic/design.ts makeStarterDesign), placed part by part.
    // [part id, min-corner cell, footprint cells w x d] ; the hovered cell is min + floor((size-1)/2).
    const plan: [string, [number, number, number], [number, number]][] = [
      ['hull-light', [0, 0, 0], [4, 6]],
      ['track-light', [-1, 0, 0], [1, 6]],
    ];
    const place = async (id: string, min: [number, number, number], size: [number, number]): Promise<void> => {
      const btn = page.locator(`button[data-part="${id}"]`);
      // Palette buttons toggle, and the selection stays after a placement.
      if (!(await btn.evaluate((b) => b.classList.contains('sel')))) await btn.click();
      await expect(btn).toHaveClass(/sel/);
      const cx = min[0] + Math.floor((size[0] - 1) / 2);
      const cz = min[2] + Math.floor((size[1] - 1) / 2);
      // Point on the surface the cell sits on: ground for y 0, otherwise the top face of what is below.
      const pt: [number, number, number] = [(cx + 0.5) * 0.5, min[1] * 0.5, (cz + 0.5) * 0.5];
      const s = await page.evaluate(
        (p) => (window as unknown as { __builder: { project(p: number[]): { x: number; y: number } } }).__builder.project(p),
        pt,
      );
      await page.mouse.move(s.x, s.y);
      await page.mouse.click(s.x, s.y);
    };
    const full: [string, [number, number, number], [number, number]][] = [
      ...plan,
      ['track-light', [4, 0, 0], [1, 6]],
      ['armor-plate', [1, 0, -1], [2, 1]],
      ['engine-small', [1, 2, 0], [2, 2]],
      ['turret-ring', [1, 2, 2], [2, 2]],
      ['gun-light', [1, 2, 4], [1, 3]],
    ];

    // Incomplete designs keep Fight disabled (hull only, then hull + tracks, ...).
    for (let i = 0; i < full.length; i++) {
      await place(...full[i]);
      expect(await hasBuilder(), `after placing ${full[i][0]}`).toBe(i + 1);
      if (i < full.length - 1) await expect(fightBtn, `incomplete after ${full[i][0]}`).toBeDisabled();
    }
    await expect(page.locator('.tb-ok')).toHaveText('Design is valid.');
    await expect(fightBtn).toBeEnabled();

    // Positions match the starter layout.
    const placed = await page.evaluate(
      () =>
        (window as unknown as { __builder: { model: { design: { parts: { defId: string; pos: number[] }[] } } } }).__builder.model.design.parts.map(
          (p) => `${p.defId}@${p.pos.join(',')}`,
        ),
    );
    expect(placed.sort()).toEqual(full.map(([id, pos]) => `${id}@${pos.join(',')}`).sort());
    expect(w.errors).toEqual([]);
  });

  test('locked parts are disabled at progress 0 and enabled after unlocking', async ({ page, browser }) => {
    const w = watchErrors(page);
    await page.goto('/');
    await page.getByTestId('start').click();
    const locked = ['track-heavy', 'gun-heavy', 'hull-heavy', 'engine-large'];
    for (const id of locked) await expect(page.locator(`button[data-part="${id}"]`)).toBeDisabled();
    for (const id of ['hull-light', 'track-light', 'turret-ring', 'gun-light', 'armor-plate', 'engine-small'])
      await expect(page.locator(`button[data-part="${id}"]`)).toBeEnabled();
    await expect(page.locator('button[data-part="hull-heavy"] small')).toContainText('unlocks after level 2');

    // Progress set via localStorage unlocks them (fresh context so the first page stays untouched).
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const p2 = await ctx.newPage();
    const w2 = watchErrors(p2);
    await seedProgress(p2, 3);
    await p2.goto('/');
    await p2.getByTestId('start').click();
    for (const id of locked) await expect(p2.locator(`button[data-part="${id}"]`)).toBeEnabled();
    await ctx.close();
    expect(w.errors).toEqual([]);
    expect(w2.errors).toEqual([]);
  });

  test('defeat overlay, retry and back to builder', async ({ page }) => {
    const w = watchErrors(page);
    await startLevelByUi(page, 1);
    const steps = await countSteps(page);
    await expect.poll(async () => (await steps()).step).toBeGreaterThan(30);
    const hpBefore = await game(page, (g) => g.fight!.state().playerHpFraction);
    expect(hpBefore).toBe(1);
    // Kill the player through the hook (destroying the hull ends the tank).
    await page.evaluate(() => {
      const p = (window as W).__game!.fight!.player!;
      p.state.hp['hull'] = 0;
      p.state.destroyed.add('hull');
    });
    await expect(page.getByTestId('result')).toBeVisible({ timeout: 40_000 });
    await expect(page.getByTestId('result').getByRole('heading')).toHaveText('Defeat');
    await expect(page.getByTestId('unlocked')).toHaveCount(0);
    await expect(page.getByTestId('next')).toHaveCount(0);
    expect(await game(page, (g) => g.progress())).toEqual({ levelsCompleted: 0 });
    expect(await game(page, (g) => g.fight!.state().won)).toBe(false);

    // Frozen: physics and combat no longer step behind the overlay (enemies would keep firing otherwise).
    const a = await steps();
    expect(a.step).toBeGreaterThan(30);
    await page.waitForTimeout(800);
    expect(await steps()).toEqual(a);

    await page.getByTestId('retry').click();
    await page.waitForFunction(() => (window as W).__game?.fight?.world != null && (window as W).__game!.fight!.state().won === null);
    await expect(page.getByTestId('result')).toHaveCount(0);
    expect(await game(page, (g) => g.screen())).toBe('fight');
    expect(await game(page, (g) => g.fight!.state().playerHpFraction)).toBe(1);

    // Lose again and go back to the builder.
    await page.evaluate(() => {
      const p = (window as W).__game!.fight!.player!;
      p.state.hp['hull'] = 0;
      p.state.destroyed.add('hull');
    });
    await expect(page.getByTestId('result')).toBeVisible({ timeout: 40_000 });
    await page.getByTestId('builder').click();
    expect(await game(page, (g) => g.screen())).toBe('builder');
    await expect(page.locator('button.tb-fight')).toBeEnabled();
    expect(w.errors).toEqual([]);
  });

  test('pause: Esc opens the menu, simulation time stops, Resume continues', async ({ page }) => {
    const w = watchErrors(page);
    await startLevelByUi(page, 1);
    await page.waitForFunction(() => (window as W).__game!.fight!.simTime() > 0.3);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('pause-menu')).toBeVisible();
    expect(await game(page, (g) => g.fight!.paused())).toBe(true);
    const t0 = await game(page, (g) => g.fight!.simTime());
    const e0 = await game(page, (g) => g.fight!.enemies[0].pose().pos.join(','));
    await page.waitForTimeout(1200);
    expect(await game(page, (g) => g.fight!.simTime())).toBe(t0);
    expect(await game(page, (g) => g.fight!.enemies[0].pose().pos.join(','))).toBe(e0);

    await page.getByTestId('resume').click();
    await expect(page.getByTestId('pause-menu')).toHaveCount(0);
    expect(await game(page, (g) => g.fight!.paused())).toBe(false);
    await page.waitForFunction((t) => (window as W).__game!.fight!.simTime() > t + 0.3, t0);

    // Esc toggles; quitting from the pause menu goes back to the builder.
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('pause-menu')).toBeVisible();
    await page.getByTestId('quit').click();
    expect(await game(page, (g) => g.screen())).toBe('builder');
    expect(w.errors).toEqual([]);
  });

  test('shows a readable message instead of a blank page when WebGL is unavailable', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await page.addInitScript(() => {
      HTMLCanvasElement.prototype.getContext = function () {
        return null;
      } as typeof HTMLCanvasElement.prototype.getContext;
    });
    await page.goto('/');
    await expect(page.getByTestId('start')).toBeVisible(); // the menu itself needs no WebGL
    await page.getByTestId('start').click();
    const fatal = page.getByTestId('fatal');
    await expect(fatal).toBeVisible();
    await expect(fatal).toContainText('WebGL is unavailable');
    expect((await page.locator('#app').innerText()).trim().length).toBeGreaterThan(10);
    expect(pageErrors).toEqual([]);
  });

  for (const level of [2, 3] as const) {
    test(`level ${level} starts and renders without errors`, async ({ page }) => {
      const w = watchErrors(page);
      await seedProgress(page, level - 1);
      await startLevelByUi(page, level);
      expect(await game(page, (g) => g.screen())).toBe('fight');
      await expect(page.locator('canvas')).toBeVisible();
      await page.waitForFunction(() => (window as W).__game!.fight!.simTime() > 1);
      const info = await game(page, (g) => {
        const f = g.fight!;
        return {
          enemies: f.enemies.length,
          boxes: f.world!.obstacles.filter((o) => o.half[1] >= 0.9).length,
          obstacles: f.world!.obstacles.length,
          colliders: f.world!.rapier.colliders.len(),
        };
      });
      expect(info.enemies).toBe(level);
      if (level === 3) {
        // Walls are real colliders and are rendered (obstacles are added to physics and scene together).
        expect(info.boxes).toBeGreaterThanOrEqual(3);
        expect(info.obstacles).toBe(4);
      } else {
        expect(info.obstacles).toBe(3); // ramps
      }
      expect(info.colliders).toBeGreaterThan(info.obstacles + 1);
      // Mid-battle screenshot sanity: the canvas has non-trivial size.
      const box = await page.locator('canvas').boundingBox();
      expect(box!.width).toBeGreaterThan(500);
      expect(w.errors).toEqual([]);
    });
  }
});
