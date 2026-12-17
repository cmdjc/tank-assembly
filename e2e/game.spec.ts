import { test, expect, type Page } from '@playwright/test';

const PROGRESS_KEY = 'tank-assembly:v2:progress';
const SLOT_KEY = (i: number): string => `tank-assembly:v2:design:${i}`;

/** Subset of the in-page hook used here (see src/app.ts and src/ui/fight.ts). */
type V3 = [number, number, number];
interface HookTank {
  fire(): boolean;
  pose(): { pos: V3 };
  toWorld(l: V3): V3;
  design: { internals: { kind: string; pos: number[] }[] };
  aimAt(p: V3): void;
  ammo: number;
}
interface HookFight {
  ready: Promise<void>;
  world: HookWorld | null;
  player: HookTank | null;
  enemies: HookTank[];
  state(): { won: boolean | null; playerAlive: boolean; enemiesAlive: number };
  zoom(): number;
  project(p: V3): { x: number; y: number } | null;
}
/** The level's ground and props, as the sim world holds them. */
interface HookWorld {
  terrain: { heightAt(x: number, z: number): number };
  stones: unknown[];
  trees: unknown[];
  shells: unknown[];
}
interface HookGame {
  screen(): string;
  progress(): { levelsCompleted: number };
  design(): { name: string };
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

/** Seeds localStorage once per browser session, so a later reload keeps whatever the game saved. */
async function seedStorage(page: Page, items: Record<string, string>): Promise<void> {
  await page.addInitScript((entries) => {
    if (sessionStorage.getItem('seeded')) return;
    for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v);
    sessionStorage.setItem('seeded', '1');
  }, items);
}

const game = <T>(page: Page, fn: (g: HookGame) => T): Promise<T> =>
  page.evaluate(`(${fn.toString()})(window.__game)`) as Promise<T>;

/** Text of one row of the builder's Performance list. */
const stat = (page: Page, name: string): Promise<string> =>
  page.locator(`[data-testid=stats] dt:text-is("${name}") + dd`).innerText();
const num = async (page: Page, name: string): Promise<number> => parseFloat((await stat(page, name)).split('/')[0]);

async function openBuilder(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByTestId('start').click();
  await expect(page.getByTestId('errors')).toContainText('Design is ready.');
}

async function startLevelByUi(page: Page, id: number): Promise<void> {
  await openBuilder(page);
  await page.getByTestId('fight').click();
  await page.getByTestId(`level-${id}`).click();
  await page.waitForFunction(() => (window as W).__game?.fight?.world != null);
  await page.evaluate(() => (window as W).__game!.fight!.ready);
}

test.describe('tank assembly', () => {
  test('menu opens the builder with the Scout preset', async ({ page }) => {
    const w = watchErrors(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Tank Assembly' })).toBeVisible();
    expect(await game(page, (g) => g.screen())).toBe('menu');
    expect(await game(page, (g) => g.progress())).toEqual({ levelsCompleted: 0 });
    await page.getByTestId('start').click();
    expect(await game(page, (g) => g.screen())).toBe('builder');
    await expect(page.locator('canvas')).toBeVisible();
    await expect(page.getByTestId('name')).toHaveValue('Scout');
    await expect(page.getByTestId('errors')).toContainText('Design is ready.');
    await expect(page.getByTestId('fight')).toBeEnabled();
    await expect(page.getByTestId('test-drive')).toBeHidden(); // only the dev page offers a test drive
    expect(await stat(page, 'Cost')).toBe('3156 / 5000');
    expect(w.errors).toEqual([]);
  });

  test('a slider and a dragged shape point change the stats; undo restores them', async ({ page }) => {
    const w = watchErrors(page);
    await openBuilder(page);
    const weight0 = await num(page, 'Weight');
    const cost0 = await num(page, 'Cost');
    const armor0 = await stat(page, 'Armor front / side / rear');

    // Slider: thicker front armor.
    await page.getByTestId('slider-armor-front').fill('120');
    await expect.poll(() => num(page, 'Weight')).toBeGreaterThan(weight0);
    expect(await num(page, 'Cost')).toBeGreaterThan(cost0);
    expect(await stat(page, 'Armor front / side / rear')).not.toBe(armor0);

    // Shape: pull the lower front corner of the side profile forward with the mouse.
    const weight1 = await num(page, 'Weight');
    const handle = page.getByTestId('pt-side-0');
    const box = (await handle.boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 25, y, { steps: 5 });
    await page.mouse.move(x + 60, y, { steps: 5 });
    await page.mouse.up();
    await expect.poll(() => num(page, 'Weight')).not.toBe(weight1);
    await expect(page.getByTestId('errors')).toContainText('Design is ready.');

    // One drag is one undo step.
    await page.getByTestId('undo').click();
    await expect.poll(() => num(page, 'Weight')).toBe(weight1);
    expect(w.errors).toEqual([]);
  });

  test('cheeks are cut with sliders and top-view handles, and undo takes them back', async ({ page }) => {
    const w = watchErrors(page);
    await openBuilder(page);
    const weight0 = await num(page, 'Weight');
    const armor0 = await stat(page, 'Armor front / side / rear');

    // Sliders on the Hull tab: the first one brings the other with it.
    await page.getByTestId('slider-cheek-width').fill('0.4');
    await expect(page.getByTestId('slider-cheek-depth')).toHaveValue('0.4');
    await expect.poll(() => num(page, 'Weight')).not.toBe(weight0);
    expect(await stat(page, 'Armor front / side / rear')).not.toBe(armor0);
    await page.getByTestId('slider-armor-cheek').fill('90');
    await page.getByTestId('undo').click();
    await page.getByTestId('undo').click();
    await expect(page.getByTestId('slider-cheek-width')).toHaveValue('0');
    await expect.poll(() => num(page, 'Weight')).toBe(weight0);

    // Handle in the turret's top view: drag the width handle toward the centreline.
    await page.getByTestId('tab-turret').click();
    const handle = page.getByTestId('cheek-top-width');
    const box = (await handle.boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 10, { steps: 3 });
    await page.mouse.move(x, y + 25, { steps: 3 });
    await page.mouse.up();
    const width = Number(await page.getByTestId('slider-turret-cheek-width').inputValue());
    expect(width).toBeGreaterThan(0.1);
    expect(Number(await page.getByTestId('slider-turret-cheek-depth').inputValue())).toBeGreaterThan(0.1);
    await expect(page.getByTestId('errors')).toContainText('Design is ready.');
    await page.getByTestId('undo').click();
    await expect(page.getByTestId('slider-turret-cheek-width')).toHaveValue('0');
    await page.getByTestId('redo').click();
    await expect(page.getByTestId('slider-turret-cheek-width')).toHaveValue(String(width));
    expect(w.errors).toEqual([]);
  });

  test('a plain corner dragged on the 3D tank becomes a cheek', async ({ page }) => {
    const w = watchErrors(page);
    await openBuilder(page);
    await page.getByTestId('tab-turret').click();
    const view = (await page.locator('.tk-view canvas').boundingBox())!;
    const readout = page.getByTestId('readout');
    // Sweep the pointer over the model until it finds a corner handle.
    let at: [number, number] | null = null;
    for (let y = view.y + 40; y < view.y + view.height - 40 && !at; y += 8) {
      for (let x = view.x + 200; x < view.x + view.width - 200 && !at; x += 8) {
        await page.mouse.move(x, y);
        if (((await readout.textContent()) ?? '').startsWith('Turret front corner')) at = [x, y];
      }
    }
    expect(at).not.toBeNull();
    // Which way is "inward and back" depends on the side of the tank: try the four diagonals.
    const width = page.getByTestId('slider-turret-cheek-width');
    for (const [dx, dy] of [[30, -15], [30, 15], [-30, 15], [-30, -15]]) {
      await page.mouse.move(at![0], at![1]);
      await page.mouse.down();
      await page.mouse.move(at![0] + dx, at![1] + dy, { steps: 5 });
      await page.mouse.up();
      if (Number(await width.inputValue()) > 0) break;
    }
    expect(Number(await width.inputValue())).toBeGreaterThan(0.05);
    expect(Number(await page.getByTestId('slider-turret-cheek-depth').inputValue())).toBeGreaterThan(0.05);
    await expect(readout).toContainText('Turret cheek');
    await page.getByTestId('undo').click();
    await expect(width).toHaveValue('0');
    expect(w.errors).toEqual([]);
  });

  test('a cupola is chosen in the Optics tab and dragged over the armor', async ({ page }) => {
    const w = watchErrors(page);
    await openBuilder(page);
    const weight0 = await num(page, 'Weight');
    await page.getByTestId('tab-optics').click();
    await page.getByTestId('part-cupola-none').click();
    await expect.poll(() => num(page, 'Weight')).toBeLessThan(weight0);
    await page.getByTestId('part-cupola-periscope').click();
    await expect(page.getByTestId('optics-cupola-info')).toContainText('Closed: 360° around');
    await page.getByTestId('slider-optics-cupola-scale').fill('1.2');
    // Only the telescopic sight has a magnification to set.
    const magnification = page.getByTestId('slider-optics-turret-magnification');
    await expect(magnification).toBeVisible();
    await page.getByTestId('part-turret-iron').click();
    await expect(magnification).toBeHidden();
    await page.getByTestId('undo').click();
    await expect(magnification).toBeVisible();

    // Sweep the pointer over the model until it finds the cupola on the turret.
    const view = (await page.locator('.tk-view canvas').boundingBox())!;
    const readout = page.getByTestId('readout');
    let at: [number, number] | null = null;
    for (let y = view.y + 60; y < view.y + view.height - 60 && !at; y += 10) {
      for (let x = view.x + 250; x < view.x + view.width - 250 && !at; x += 10) {
        await page.mouse.move(x, y);
        if (((await readout.textContent()) ?? '').startsWith('Periscope cupola')) at = [x, y];
      }
    }
    expect(at).not.toBeNull();
    const place = async (): Promise<string> => /on the .* m ·/.exec((await readout.textContent()) ?? '')?.[0] ?? '';
    const start = await place();
    expect(start).toContain('turret roof');

    // Out to the hull deck and back again in one drag: it follows the armor and does not drift.
    await page.mouse.down();
    await page.mouse.move(at![0], at![1] + 40, { steps: 4 });
    await page.mouse.move(at![0] - 60, at![1] + 110, { steps: 6 });
    await expect.poll(place).not.toBe(start);
    await page.mouse.move(at![0], at![1], { steps: 6 });
    await expect.poll(place).toBe(start);
    // And to a new place, which undo takes back.
    await page.mouse.move(at![0] - 60, at![1] + 110, { steps: 6 });
    await page.mouse.up();
    await expect.poll(place).not.toBe(start);
    await expect(page.getByTestId('errors')).toContainText('Design is ready.');
    await page.getByTestId('undo').click();
    // The model is redrawn on the next frame: point again until it is under the mouse.
    let nudge = 0;
    await expect
      .poll(async () => {
        await page.mouse.move(at![0] + (nudge = 1 - nudge), at![1]);
        return place();
      })
      .toBe(start);
    expect(w.errors).toEqual([]);
  });

  test('a tank is painted and hung with foliage in the Camouflage tab, and goes to war like that', async ({ page }) => {
    test.setTimeout(150_000);
    const w = watchErrors(page);
    await openBuilder(page);
    const canvas = page.locator('.tk-view canvas');
    /** Pixels of the 3D view in desert sand: nothing on a green tank or its grid is. */
    const sand = async (): Promise<number> => {
      const png = (await canvas.screenshot()).toString('base64');
      return page.evaluate(async (data) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const c = document.createElement('canvas');
        [c.width, c.height] = [image.width, image.height];
        const g = c.getContext('2d')!;
        g.drawImage(image, 0, 0);
        const p = g.getImageData(0, 0, c.width, c.height).data;
        let n = 0;
        for (let i = 0; i < p.length; i += 4) if (p[i] > 110 && p[i] > p[i + 1] * 1.08 && p[i + 1] > p[i + 2] * 1.2) n++;
        return n;
      }, png);
    };
    await page.getByTestId('tab-camo').click();
    const green = await sand();
    await page.getByTestId('paint-preset-desert').click();
    await page.getByTestId('paint-pattern-splinter').click();
    await expect.poll(sand).toBeGreaterThan(green + 3000);
    await page.getByTestId('slider-paint-scale').fill('1.4');

    const cost0 = await num(page, 'Cost');
    await page.getByTestId('foliage-add').click();
    await expect(page.getByTestId('foliage-list').locator('button')).toHaveCount(1);
    await expect.poll(() => num(page, 'Cost')).toBeGreaterThan(cost0);
    await page.getByTestId('slider-foliage-scale').fill('1.5');

    // Sweep the pointer over the model until it finds the bunch, then drag it away and back.
    const view = (await canvas.boundingBox())!;
    const readout = page.getByTestId('readout');
    let at: [number, number] | null = null;
    for (let y = view.y + 60; y < view.y + view.height - 60 && !at; y += 12) {
      for (let x = view.x + 200; x < view.x + view.width - 200 && !at; x += 12) {
        await page.mouse.move(x, y);
        if (((await readout.textContent()) ?? '').startsWith('Foliage')) at = [x, y];
      }
    }
    expect(at).not.toBeNull();
    const place = async (): Promise<string> => /on the .* m ·/.exec((await readout.textContent()) ?? '')?.[0] ?? '';
    const start = await place();
    await page.mouse.down();
    await page.mouse.move(at![0] - 90, at![1] + 130, { steps: 8 });
    await expect.poll(place).not.toBe(start);
    await page.mouse.move(at![0], at![1], { steps: 8 });
    await expect.poll(place).toBe(start);
    await page.mouse.move(at![0] - 90, at![1] + 130, { steps: 8 });
    await page.mouse.up();
    await expect.poll(place).not.toBe(start);

    await page.getByTestId('nets-both').click();
    await page.getByTestId('smoke-heavy').click();
    await expect(page.getByTestId('smoke-info')).toContainText('3 salvos');
    await expect(page.getByTestId('errors')).toContainText('Design is ready.');
    await page.getByTestId('undo').click();
    await expect(page.getByTestId('smoke-none')).toHaveClass(/on/);
    await page.getByTestId('redo').click();
    await page.getByTestId('foliage-remove').click();
    await expect(page.getByTestId('foliage-list').locator('button')).toHaveCount(0);
    await page.getByTestId('foliage-add').click();

    await page.getByTestId('fight').click();
    await page.getByTestId('level-1').click();
    await page.waitForFunction(() => (window as W).__game?.fight?.world != null);
    await page.evaluate(() => (window as W).__game!.fight!.ready);
    const fitted = await page.evaluate(() => {
      const d = (window as W).__game!.fight!.player!.design as unknown as { paint: { pattern: string }; foliage: unknown[]; nets: string; smoke: string };
      return [d.paint.pattern, d.foliage.length, d.nets, d.smoke];
    });
    expect(fitted).toEqual(['splinter', 1, 'both', 'heavy']);
    expect(w.errors).toEqual([]);
  });

  test('adding a fuel tank in the Internals tab raises the cost and fuel', async ({ page }) => {
    const w = watchErrors(page);
    await openBuilder(page);
    const cost0 = await num(page, 'Cost');
    const fuel0 = await stat(page, 'Range');
    await page.getByTestId('tab-internals').click();
    await expect(page.getByTestId('internal-list').locator('button')).toHaveCount(4);
    await page.getByTestId('add-fuel').click();
    await expect(page.getByTestId('internal-list').locator('button')).toHaveCount(5);
    await expect.poll(() => num(page, 'Cost')).toBeGreaterThan(cost0);
    expect(await stat(page, 'Range')).not.toBe(fuel0);
    await expect(page.getByTestId('errors')).toContainText('Design is ready.');
    expect(w.errors).toEqual([]);
  });

  test('scout preset: level 1, drive, fire, win with real input', async ({ page }) => {
    test.setTimeout(150_000);
    const w = watchErrors(page);
    await page.goto('/');
    await page.getByTestId('start').click();
    await page.getByTestId('preset-scout').click();
    await expect(page.getByTestId('fight')).toBeEnabled();
    await page.getByTestId('fight').click();
    expect(await game(page, (g) => g.screen())).toBe('levels');
    await expect(page.getByTestId('level-1')).toBeEnabled();
    await expect(page.getByTestId('level-2')).toBeDisabled();
    await expect(page.getByTestId('level-3')).toBeDisabled();
    await expect(page.getByTestId('level-2-reason')).toContainText('Locked');
    await page.getByTestId('level-1').click();

    await page.waitForFunction(() => (window as W).__game?.fight?.world != null);
    await page.evaluate(() => (window as W).__game!.fight!.ready);
    expect(await game(page, (g) => g.screen())).toBe('fight');
    expect(await game(page, (g) => g.fight!.enemies.length)).toBe(1);
    const start = await game(page, (g) => ({ pos: g.fight!.player!.pose().pos, ammo: g.fight!.player!.ammo }));

    // The fight opens at long range.
    const range = await game(page, (g) => {
      const a = g.fight!.player!.pose().pos;
      const b = g.fight!.enemies[0].pose().pos;
      return Math.hypot(a[0] - b[0], a[2] - b[2]);
    });
    expect(range).toBeGreaterThan(300);
    expect(range).toBeLessThan(500);

    // W and the left mouse button are real input events, and so is the pointer: a click aims at the point under
    // the cursor, so the test keeps the mouse over the enemy's ammo rack (a penetrating hit there can blow the
    // tank up, so the fight ends reliably). `project` gives the rack's place on the screen.
    const pointAtRack = async (): Promise<void> => {
      const at = await game(page, (g) => {
        const enemy = g.fight!.enemies[0];
        const rack = enemy.design.internals.find((i) => i.kind === 'ammo')!;
        return g.fight!.project(enemy.toWorld(rack.pos as V3));
      });
      if (at) await page.mouse.move(at.x, at.y);
    };
    await pointAtRack();
    await page.mouse.down();
    await page.keyboard.down('KeyW');
    // Drive on a little while firing; the guns reach all the way.
    const driven = (z: number): Promise<boolean> =>
      page.evaluate((z0) => {
        const f = (window as W).__game!.fight!;
        return f.player!.pose().pos[2] - z0 > 5 || f.state().won !== null;
      }, z);
    for (let i = 0; i < 180 && !(await driven(start.pos[2])); i++) {
      await pointAtRack();
      await page.waitForTimeout(250);
    }
    await page.keyboard.up('KeyW');
    const moved = await game(page, (g) => g.fight!.player!.pose().pos);
    expect(Math.hypot(moved[0] - start.pos[0], moved[2] - start.pos[2])).toBeGreaterThan(2);

    // Keep the pointer on the rack until the fight ends.
    for (let i = 0; i < 320 && !(await page.getByTestId('result').isVisible()); i++) {
      await pointAtRack();
      await page.waitForTimeout(250);
    }
    await expect(page.getByTestId('result')).toBeVisible({ timeout: 80_000 });
    await page.mouse.up();
    await expect(page.getByTestId('result').getByRole('heading')).toHaveText('Victory!');
    expect(await game(page, (g) => g.fight!.player!.ammo)).toBeLessThan(start.ammo);
    expect(await game(page, (g) => g.progress())).toEqual({ levelsCompleted: 1 });
    expect(await page.evaluate((k) => localStorage.getItem(k), PROGRESS_KEY)).toBe('{"levelsCompleted":1}');
    expect(w.errors).toEqual([]);

    // Level 2 is now open.
    await page.getByTestId('builder').click();
    await page.getByTestId('fight').click();
    await expect(page.getByTestId('level-2')).toBeEnabled();
  });

  test('an over-budget design cannot enter a level, and the reason is shown', async ({ page }) => {
    const w = watchErrors(page);
    // Progress 1: the builder shows level 2's budget (8000), the Lee costs 5850, level 1 allows 5000.
    await seedStorage(page, { [PROGRESS_KEY]: '{"levelsCompleted":1}' });
    await openBuilder(page);
    await page.getByTestId('preset-lee').click();
    expect(await stat(page, 'Cost')).toBe('5850 / 8000');
    await page.getByTestId('fight').click();
    const l1 = page.getByTestId('level-1');
    await expect(l1).toBeDisabled();
    await expect(page.getByTestId('level-1-reason')).toContainText('Over budget');
    await expect(page.getByTestId('level-1-reason')).toContainText('5850');
    await expect(page.getByTestId('level-2')).toBeEnabled();
    expect(await game(page, (g) => g.startLevel(1))).toBe(false);
    expect(await game(page, (g) => g.screen())).toBe('levels');

    // Without progress the builder itself refuses: Fight is disabled and the cost is flagged.
    const p2 = await page.context().newPage();
    await p2.goto('/');
    await p2.evaluate(() => localStorage.clear());
    await p2.goto('/');
    await p2.getByTestId('start').click();
    await p2.getByTestId('preset-lee').click();
    await expect(p2.getByTestId('fight')).toBeDisabled();
    await expect(p2.getByTestId('fight')).toHaveAttribute('title', /over budget/i);
    await expect(p2.locator('[data-testid=stats] dd.over')).toHaveText('5850 / 5000');
    await p2.close();
    expect(w.errors).toEqual([]);
  });

  test('a design saved in a slot survives a reload and can be loaded', async ({ page }) => {
    const w = watchErrors(page);
    await openBuilder(page);
    await page.getByTestId('name').fill('Slot Test');
    await page.getByTestId('name').press('Enter');
    await page.getByTestId('slider-armor-front').fill('77');
    const cost = await stat(page, 'Cost');
    await page.getByTestId('slot-2').click();
    await page.getByTestId('save-slot').click();
    await expect(page.getByTestId('toast')).toContainText('Saved "Slot Test" in slot 3');
    await expect(page.getByTestId('slot-status')).toContainText('Slot Test');
    expect(await page.evaluate((k) => localStorage.getItem(k), SLOT_KEY(2))).toContain('Slot Test');

    await page.reload();
    await page.getByTestId('start').click();
    await expect(page.getByTestId('name')).toHaveValue('Scout');
    expect(await stat(page, 'Cost')).not.toBe(cost);
    await page.getByTestId('slot-2').click();
    await expect(page.getByTestId('load-slot')).toBeEnabled();
    await page.getByTestId('load-slot').click();
    await expect(page.getByTestId('name')).toHaveValue('Slot Test');
    await expect(page.getByTestId('slider-armor-front')).toHaveValue('77');
    expect(await stat(page, 'Cost')).toBe(cost);
    // An empty slot cannot be loaded.
    await page.getByTestId('slot-0').click();
    await expect(page.getByTestId('load-slot')).toBeDisabled();
    expect(w.errors).toEqual([]);
  });

  test('corrupt data in localStorage does not break the app', async ({ page }) => {
    const w = watchErrors(page);
    await seedStorage(page, {
      [SLOT_KEY(0)]: '{"version":2,"name":"Broken","hull":',
      [SLOT_KEY(1)]: JSON.stringify({ version: 2, name: 'Partial', hull: { shape: [{ z: 1, y: NaN, w: -4 }] } }),
      [SLOT_KEY(2)]: '[1,2,3]',
      [PROGRESS_KEY]: 'not json at all',
    });
    await page.goto('/');
    await expect(page.getByTestId('start')).toBeVisible();
    expect(await game(page, (g) => g.progress())).toEqual({ levelsCompleted: 0 });
    await page.getByTestId('start').click();
    await expect(page.getByTestId('errors')).toContainText('Design is ready.');
    await expect(page.getByTestId('fatal')).toHaveCount(0);
    for (const i of [0, 1, 2]) {
      await page.getByTestId(`slot-${i}`).click();
      await expect(page.getByTestId('slot-status')).toContainText('empty');
      await expect(page.getByTestId('load-slot')).toBeDisabled();
    }
    // The builder is still usable, and saving over a damaged slot works.
    await page.getByTestId('slider-armor-front').fill('90');
    await page.getByTestId('save-slot').click();
    await expect(page.getByTestId('toast')).toContainText('Saved');
    await page.getByTestId('fight').click();
    await expect(page.getByTestId('level-1')).toBeEnabled();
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

  test('level 2: hills, stones and trees, and the tank follows the ground as it drives', async ({ page }) => {
    const w = watchErrors(page);
    await seedStorage(page, { [PROGRESS_KEY]: '{"levelsCompleted":1}' });
    await startLevelByUi(page, 2);
    // This is about driving, so suppress enemy fire without triggering a comeback: a lucky shell must not stop the tank.
    await page.evaluate(() => {
      const f = (window as W).__game!.fight!;
      for (const e of f.enemies) e.fire = () => false;
      f.world!.shells.length = 0;
    });
    const ground = await game(page, (g) => {
      const world = g.fight!.world!;
      const h = (x: number, z: number): number => world.terrain.heightAt(x, z);
      return { stones: world.stones.length, trees: world.trees.length, valley: h(0, 0), ridge: h(270, 60), edge: h(499, 499) };
    });
    expect(ground.stones).toBeGreaterThan(180);
    expect(ground.trees).toBeGreaterThan(900);
    expect(ground.valley).toBeLessThan(-4);
    expect(ground.ridge).toBeGreaterThan(10);
    expect(ground.edge).toBe(0);

    /** The player's position and its height above the ground there. */
    const where = (): Promise<{ pos: V3; above: number }> =>
      game(page, (g) => {
        const pos = g.fight!.player!.pose().pos;
        return { pos, above: pos[1] - g.fight!.world!.terrain.heightAt(pos[0], pos[2]) };
      });
    const start = await where();
    // Forward from the start the ground falls away into the valley.
    await page.keyboard.down('KeyW');
    await page.waitForFunction(() => (window as W).__game!.fight!.player!.pose().pos[2] > -85, undefined, { timeout: 60_000 });
    await page.keyboard.up('KeyW');
    const end = await where();
    expect(start.pos[1] - end.pos[1]).toBeGreaterThan(1);
    expect(Math.abs(end.above - start.above)).toBeLessThan(0.4); // still on the ground: not sunk, not flying
    expect(Math.abs(end.pos[0])).toBeLessThan(5);
    expect(w.errors).toEqual([]);
  });

  test('zoom: holding Z or scrolling narrows the view, and letting go restores it', async ({ page }) => {
    const w = watchErrors(page);
    await startLevelByUi(page, 1);
    const zoom = (): Promise<number> => game(page, (g) => g.fight!.zoom());
    expect(await zoom()).toBe(1);
    await page.mouse.move(640, 300);
    await page.keyboard.down('KeyZ');
    await expect.poll(zoom).toBeGreaterThan(5);
    await page.keyboard.up('KeyZ');
    await expect.poll(zoom).toBe(1);
    await page.mouse.wheel(0, -100);
    await expect.poll(zoom).toBeGreaterThan(1.2);
    await page.mouse.wheel(0, 100);
    await expect.poll(zoom).toBe(1);
    expect(w.errors).toEqual([]);
  });

  test('pause: Esc opens the menu and Quit goes back to the builder', async ({ page }) => {
    const w = watchErrors(page);
    await startLevelByUi(page, 1);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('pause-menu')).toBeVisible();
    await page.getByTestId('quit').click();
    expect(await game(page, (g) => g.screen())).toBe('builder');
    expect(w.errors).toEqual([]);
  });
});

test.describe('fight views', () => {
  type ViewHook = HookFight & {
    view(): { name: string; status: string };
    sighting(): { shown: boolean; marker: boolean }[];
    player: HookTank & { damage: { open: boolean; parts: Record<string, number> } };
    enemies: (HookTank & { setPose(pos: V3, quat: number[]): void; fireTurrets: () => boolean; fireHull: () => boolean })[];
  };
  const view = (page: Page): Promise<{ name: string; status: string }> =>
    page.evaluate(() => ((window as W).__game!.fight as ViewHook).view());

  test('keys 1 to 4 switch the crew views and H opens and closes the hatches', async ({ page }) => {
    const w = watchErrors(page);
    await startLevelByUi(page, 1);
    const overlay = page.getByTestId('view-overlay');
    const title = page.getByTestId('view-title');
    const optics = page.getByTestId('hud-optics');
    await expect(overlay).toBeHidden();
    await expect(optics).toContainText('View: Chase');

    await page.keyboard.press('Digit2');
    await expect(overlay).toHaveAttribute('data-mask', 'slit');
    await expect(title).toHaveText('Driver: Opening visor');
    await page.keyboard.press('KeyH');
    await expect(overlay).toHaveAttribute('data-mask', 'visor-open');
    await expect(optics).toContainText('Hatches OPEN');
    expect(await page.evaluate(() => ((window as W).__game!.fight as ViewHook).player.damage.open)).toBe(true);
    await page.keyboard.press('KeyH');
    await expect(overlay).toHaveAttribute('data-mask', 'slit');
    await expect(optics).toContainText('Hatches shut');

    await page.keyboard.press('Digit3');
    await expect(overlay).toHaveAttribute('data-mask', 'cupola-slits');
    await expect(title).toContainText('Commander');
    await page.keyboard.press('Digit4');
    await expect(overlay).toHaveAttribute('data-mask', 'telescopic');
    await expect(page.getByTestId('reticle')).toBeAttached();
    await expect(page.getByTestId('range')).toHaveCount(0); // no rangefinder, no distance
    expect(await view(page)).toEqual({ name: 'gunner', status: 'ok' });
    // The telescopic sight zooms from its own 4x (3.9x of the chase view) to 16x on Z and 24x on the wheel.
    const power = page.getByTestId('magnification');
    await expect(power).toHaveText('x3.9');
    await page.keyboard.down('KeyZ');
    await expect(power).toHaveText('x16.0');
    await page.keyboard.up('KeyZ');
    await expect(power).toHaveText('x3.9');
    await page.mouse.move(640, 360);
    for (let i = 0; i < 10; i++) await page.mouse.wheel(0, -100);
    await expect(power).toHaveText('x24.0');
    // Behind other optics the zoom only leans in a little.
    await page.keyboard.press('Digit2');
    await expect(power).toHaveCount(0);
    await page.keyboard.down('KeyZ');
    await expect.poll(() => game(page, (g) => g.fight!.zoom())).toBe(2);
    await page.keyboard.up('KeyZ');
    await page.keyboard.press('Digit4');

    // A destroyed part loses its view.
    await page.evaluate(() => {
      const parts = ((window as W).__game!.fight as ViewHook).player.damage.parts;
      for (const id in parts) parts[id] = 0;
    });
    await expect(page.getByTestId('view-message')).toContainText('destroyed');
    await page.keyboard.press('Digit1');
    await expect(overlay).toBeHidden();
    expect(w.errors).toEqual([]);
  });

  test('a quick right-click fires only the hull gun and suppresses the browser menu', async ({ page }) => {
    await seedStorage(page, { [PROGRESS_KEY]: '{"levelsCompleted":2}' });
    await openBuilder(page);
    await page.getByTestId('preset-lee').click();
    await page.getByTestId('fight').click();
    await page.getByTestId('level-3').click();
    await page.getByTestId('hud').waitFor();
    const ammo = await page.evaluate(() => {
      const fight = (window as W).__game!.fight!;
      for (const e of fight.enemies) e.fire = () => false;
      window.addEventListener('contextmenu', e => {
        document.body.dataset.menuBlocked = String(e.defaultPrevented);
      }, { once: true });
      return fight.player!.ammo;
    });
    await page.mouse.click(640, 340, { button: 'right' });
    await expect(page.locator('body')).toHaveAttribute('data-menu-blocked', 'true');
    await expect.poll(() => game(page, g => g.fight!.player!.ammo)).toBe(ammo - 1);
    expect(await page.evaluate(() => {
      const player = (window as W).__game!.fight!.player! as HookTank & { guns: { slot: string; reload: number }[] };
      return player.guns.filter(g => g.reload > 0).map(g => g.slot);
    })).toEqual(['casemate']);
  });

  test('two guns: 4 moves between the sights, the hull sight fires its gun, H shows enemies the shut optics miss', async ({ page }) => {
    const w = watchErrors(page);
    await seedStorage(page, { [PROGRESS_KEY]: '{"levelsCompleted":2}' });
    await openBuilder(page);
    await page.getByTestId('preset-lee').click();
    await page.getByTestId('tab-optics').click();
    await page.getByTestId('part-turret-rangefinder').click();
    await page.getByTestId('part-cupola-hatch').click(); // shows nothing while shut
    await page.getByTestId('fight').click();
    await page.getByTestId('level-3').click();
    await page.waitForFunction(() => (window as W).__game?.fight?.world != null);
    await page.evaluate(() => (window as W).__game!.fight!.ready);
    await page.evaluate(() => {
      for (const e of (window as W).__game!.fight!.enemies) e.fire = () => false;
    });
    const seen = (): Promise<number> =>
      page.evaluate(() => ((window as W).__game!.fight as ViewHook).sighting().filter((s) => s.shown).length);

    const title = page.getByTestId('view-title');
    const overlay = page.getByTestId('view-overlay');
    await page.keyboard.press('Digit4');
    await expect(title).toHaveText('Gunner: Rangefinder, turret sight');
    await expect(page.getByTestId('range')).toContainText('RANGE');
    await page.keyboard.press('Digit4');
    await expect(title).toHaveText('Gunner: Periscope sight, hull sight');
    await expect(overlay).toHaveAttribute('data-mask', 'sight-periscope');
    await expect(page.getByTestId('range')).toHaveCount(0);
    const ammo = await game(page, (g) => g.fight!.player!.ammo);
    await page.keyboard.down('Space');
    await expect.poll(() => game(page, (g) => g.fight!.player!.ammo)).toBeLessThan(ammo);
    await page.keyboard.up('Space');
    await page.keyboard.press('Digit4');
    await expect(title).toHaveText('Gunner: Rangefinder, turret sight');

    await page.keyboard.press('Digit3');
    await expect(page.getByTestId('view-message')).toContainText('Press H');
    const shut = await seen();
    await page.keyboard.press('KeyH');
    await expect(overlay).toHaveAttribute('data-mask', 'head-out');
    await expect.poll(seen).toBe(3);
    expect(shut).toBeLessThan(3);
    expect(w.errors).toEqual([]);
  });

  test('G lays smoke that hides the enemy, and the HUD counts the salvos down', async ({ page }) => {
    const w = watchErrors(page);
    await openBuilder(page);
    await page.getByTestId('tab-camo').click();
    await page.getByTestId('smoke-light').click();
    await page.getByTestId('fight').click();
    await page.getByTestId('level-1').click();
    await page.waitForFunction(() => (window as W).__game?.fight?.world != null);
    await page.evaluate(() => (window as W).__game!.fight!.ready);
    await page.evaluate(() => {
      (window as W).__game!.fight!.enemies[0].fire = () => false;
    });
    const smoke = page.getByTestId('hud-smoke');
    const sighting = (): Promise<{ shown: boolean; marker: boolean }> =>
      page.evaluate(() => ((window as W).__game!.fight as ViewHook).sighting()[0]);
    await expect(smoke).toHaveText('Smoke: 2 salvos (G)');
    await expect.poll(sighting).toEqual({ shown: true, marker: false });
    await page.keyboard.press('KeyG');
    await expect(smoke).toContainText('Smoke: 1 salvo, ready in');
    await expect.poll(sighting).toMatchObject({ shown: false });
    expect(w.errors).toEqual([]);
  });

  test('an enemy is drawn only while seen, and leaves a last-seen marker', async ({ page }) => {
    const w = watchErrors(page);
    await startLevelByUi(page, 1);
    const sighting = (): Promise<{ shown: boolean; marker: boolean }> =>
      page.evaluate(() => ((window as W).__game!.fight as ViewHook).sighting()[0]);
    await expect.poll(sighting).toEqual({ shown: true, marker: false });
    // Blind the crew: the enemy vanishes and its last place is marked for a few seconds.
    await page.evaluate(() => {
      const f = (window as W).__game!.fight as ViewHook;
      // A shot would give it away: even a blind crew hears a cannon, and a heard contact is a marker of its own.
      // The AI fires through fireTurrets/fireHull (not `fire`), so those are what has to be silenced.
      f.enemies[0].fire = () => false;
      f.enemies[0].fireTurrets = () => false;
      f.enemies[0].fireHull = () => false;
      for (const id in f.player.damage.parts) f.player.damage.parts[id] = 0;
    });
    await expect.poll(sighting).toEqual({ shown: false, marker: true });
    await expect.poll(sighting, { timeout: 45_000 }).toEqual({ shown: false, marker: false });
    await expect(page.getByTestId('hud-enemies')).toHaveText('Enemies left: 1/1');
    expect(w.errors).toEqual([]);
  });
});
