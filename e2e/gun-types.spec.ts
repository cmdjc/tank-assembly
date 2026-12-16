import { expect, test, type Page } from '@playwright/test';
import type { GameHook } from '../src/app';
import { GUN_TYPES, gunSpec } from '../src/tank/parts';

type GameWindow = Window & { __game: GameHook };

const slider = (page: Page, id: string) => page.getByTestId(`slider-${id}`);

async function openTurretTab(page: Page) {
  await page.goto('/');
  await page.getByTestId('start').click();
  await page.getByTestId('tab-turret').click();
  await expect(page.getByTestId('turret-select-t1')).toBeVisible();
}

/** Fewer rounds make the rack thinner, so a bigger round fits again. */
async function shrinkRack(page: Page) {
  await page.getByTestId('tab-internals').click();
  await page.getByTestId('internal-ammo').click();
  await slider(page, 'internal-rounds').evaluate((el: HTMLInputElement) => {
    el.value = el.min;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.getByTestId('tab-turret').click();
}

test('the type buttons change the slider ranges and the stats line', async ({ page }) => {
  await openTurretTab(page);
  await page.getByTestId('turret-type-howitzer').click();
  await expect(slider(page, 'turret-caliber')).toHaveAttribute('min', String(GUN_TYPES.howitzer.caliber[0]));
  await expect(page.getByTestId('turret-gun-stats')).toContainText(/^Howitzer/);
  // The default caliber is below the howitzer range, so the switch clamps it and says so.
  await expect(page.getByTestId('toast')).toBeVisible();
  // A 100 mm round needs a bigger rack than the default one, which then overlaps the fuel tanks: the Check says so.
  await expect(page.getByTestId('errors')).toContainText('Ammo rack');
  await shrinkRack(page);
  await expect(page.getByTestId('errors')).toContainText('Design is ready.');

  await page.getByTestId('turret-type-autocannon').click();
  await expect(slider(page, 'turret-caliber')).toHaveAttribute('max', String(GUN_TYPES.autocannon.caliber[1]));
  await expect(page.getByTestId('turret-gun-stats')).toContainText(/^Autocannon/);
  await expect(page.getByTestId('errors')).toContainText('Design is ready.');
});

test('an autocannon turret gun reloads fast, shows its type in the HUD and fires', async ({ page }) => {
  await openTurretTab(page);
  await page.getByTestId('turret-type-autocannon').click();
  await expect(page.getByTestId('turret-gun-stats')).toContainText(/^Autocannon/);
  await expect(page.getByTestId('errors')).toContainText('Design is ready.');
  await page.getByTestId('fight').click();
  await page.getByTestId('level-1').click();
  await page.getByTestId('hud').waitFor();
  await page.evaluate(async () => {
    const f = (window as unknown as GameWindow).__game.fight!;
    await f.ready;
    f.enemies.forEach((e) => (e.fire = () => false));
  });

  const gun = await page.evaluate(() => {
    const g = (window as unknown as GameWindow).__game.design().turrets[0].gun;
    return { type: g.type, caliber: g.caliber, length: g.length, mantlet: g.mantlet };
  });
  expect(gun.type).toBe('autocannon');
  const auto = gunSpec(gun as never);
  const cannon = gunSpec({ ...gun, type: 'cannon' } as never);
  expect(auto.reload).toBeCloseTo(cannon.reload * GUN_TYPES.autocannon.reload, 5);
  expect(auto.reload).toBeLessThan(cannon.reload / 2);

  await expect(page.getByTestId('hud')).toContainText('(Autocannon)');

  const shells = () => page.evaluate(() => (window as unknown as GameWindow).__game.fight!.world!.shells.length);
  expect(await shells()).toBe(0);
  expect(await page.evaluate(() => (window as unknown as GameWindow).__game.fight!.player!.fireTurrets())).toBe(true);
  await expect.poll(shells).toBeGreaterThan(0);
  const reload = await page.evaluate(() => (window as unknown as GameWindow).__game.fight!.player!.guns.find((g) => g.slot === 't1')!.reload);
  expect(reload).toBeGreaterThan(0);
  expect(reload).toBeLessThanOrEqual(auto.reload + 1e-6);
});
