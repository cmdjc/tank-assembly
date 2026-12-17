import { expect, test } from '@playwright/test';
import type { GameHook } from '../src/app';

type GameWindow = Window & { __game: GameHook };

const mgAmmo = (page: import('@playwright/test').Page) =>
  page.evaluate(() => (window as unknown as GameWindow).__game.fight!.player!.damage.mgAmmo);

test('Mark V (female): holding F fires the machine guns, the MG ammo drops and the tank lives', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('start').click();
  await page.getByTestId('preset-markv-female').click();
  await expect(page.getByTestId('errors')).toContainText('Design is ready.');
  await page.getByTestId('fight').click();
  await page.getByTestId('level-1').click();
  await page.getByTestId('hud').waitFor();
  const design = await page.evaluate(() => {
    const d = (window as unknown as GameWindow).__game.design();
    return { name: d.name, sponsons: d.sponsons?.map((s) => s.gun.kind), bow: d.bowGun?.gun.kind, cannon: d.casemate, turrets: d.turrets.length };
  });
  expect(design).toEqual({ name: 'Mark V (female)', sponsons: ['mg', 'mg'], bow: 'mg', cannon: null, turrets: 0 });
  await page.evaluate(async () => {
    const f = (window as unknown as GameWindow).__game.fight!;
    await f.ready;
    f.enemies.forEach((e) => (e.fire = () => false));
  });
  await expect(page.getByTestId('hud-components')).toContainText('MG rounds');
  const before = await mgAmmo(page);
  expect(before).toBe(1000);

  await page.mouse.move(640, 300);
  await page.keyboard.down('f');
  await page.waitForTimeout(1000);
  await page.keyboard.up('f');
  const after = await mgAmmo(page);
  expect(after).toBeLessThan(before - 10);
  // Released: the pool stays put.
  await page.waitForTimeout(300);
  expect(await mgAmmo(page)).toBe(after);
  const state = await page.evaluate(() => (window as unknown as GameWindow).__game.fight!.state());
  expect(state.playerAlive).toBe(true);
});

test('the casemate of another preset can be switched to an MG class', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('start').click();
  await page.getByTestId('preset-casemate').click();
  await page.getByTestId('tab-casemate').click();
  await page.getByTestId('mg-class-casemate').selectOption('mg');
  await expect(page.getByTestId('mg-class-casemate')).toHaveValue('mg');
  await expect(page.getByTestId('errors')).toContainText('ammunition box');
});
