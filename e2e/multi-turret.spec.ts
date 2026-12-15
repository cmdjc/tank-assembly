import { expect, test, type Page } from '@playwright/test';
import type { GameHook } from '../src/app';

type GameWindow = Window & { __game: GameHook };

/** Builds a tank with a second turret in the builder (optionally mounted on t1) and starts the first practice fight. */
async function buildAndFight(page: Page, stacked: boolean) {
  await page.goto('/');
  await page.getByTestId('start').click();
  await page.getByTestId('tab-turret').click();
  await expect(page.getByTestId('turret-select-t1')).toBeVisible();
  await page.getByTestId('turret-add').click();
  await expect(page.getByTestId('turret-select-t2')).toBeVisible();
  if (stacked) {
    await page.getByTestId('turret-select-t2').click();
    // The new ring is as big as the first one; a smaller ring fits on the first turret's roof.
    await page.getByTestId('slider-turret-ring-radius').evaluate((el: HTMLInputElement) => {
      el.value = el.min;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.getByTestId('turret-parent-t1').click();
  }
  await expect(page.getByTestId('errors')).toContainText('Design is ready.');
  await page.getByTestId('fight').click();
  await page.getByTestId('level-1').click();
  await page.getByTestId('hud').waitFor();
  const turrets = await page.evaluate(() => (window as unknown as GameWindow).__game.design().turrets.map((t) => [t.id, t.parent]));
  expect(turrets).toEqual([
    ['t1', null],
    ['t2', stacked ? 't1' : null],
  ]);
  await page.evaluate(async () => {
    const f = (window as unknown as GameWindow).__game.fight!;
    await f.ready;
    f.enemies.forEach((e) => (e.fire = () => false));
  });
}

const reloading = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as GameWindow).__game.fight!.player!.guns.filter((g) => g.slot !== 'casemate' && g.reload > 0).map((g) => g.slot).sort(),
  );

test('left click fires the gun of every turret', async ({ page }) => {
  await buildAndFight(page, false);
  expect(await reloading(page)).toEqual([]);
  const ammo = await page.evaluate(() => (window as unknown as GameWindow).__game.fight!.player!.ammo);
  await page.mouse.move(640, 300);
  await page.mouse.down();
  await expect.poll(() => reloading(page)).toEqual(['t1', 't2']);
  await page.mouse.up();
  expect(await page.evaluate(() => (window as unknown as GameWindow).__game.fight!.player!.ammo)).toBe(ammo - 2);
});

test('a turret stacked on another is built and the tank still fights', async ({ page }) => {
  await buildAndFight(page, true);
  await page.mouse.move(640, 300);
  await page.mouse.down();
  await expect.poll(() => reloading(page)).toEqual(['t1', 't2']);
  await page.mouse.up();
  const state = await page.evaluate(() => (window as unknown as GameWindow).__game.fight!.state());
  expect(state.playerAlive).toBe(true);
  expect(await page.evaluate(() => Object.keys((window as unknown as GameWindow).__game.fight!.player!.turretYaws).sort())).toEqual(['t1', 't2']);
});
