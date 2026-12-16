import { expect, test } from '@playwright/test';
import type { GameHook } from '../src/app';

type GameWindow = Window & { __game: GameHook };

test('Mark V preset: both sponson guns fire with the hull-gun input and the tank lives', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('start').click();
  await page.getByTestId('preset-markv').click();
  await expect(page.getByTestId('errors')).toContainText('Design is ready.');
  await page.getByTestId('fight').click();
  await page.getByTestId('level-1').click();
  await page.getByTestId('hud').waitFor();
  const design = await page.evaluate(() => {
    const d = (window as unknown as GameWindow).__game.design();
    return { name: d.name, style: d.running.style, sponsons: d.sponsons?.map((s) => s.side).sort(), beam: d.beam, turrets: d.turrets.length };
  });
  expect(design).toEqual({ name: 'Mark V', style: 'wrap', sponsons: ['left', 'right'], beam: true, turrets: 0 });
  await page.evaluate(async () => {
    const f = (window as unknown as GameWindow).__game.fight!;
    await f.ready;
    f.enemies.forEach((e) => (e.fire = () => false));
  });

  const reloading = () =>
    page.evaluate(() =>
      (window as unknown as GameWindow).__game.fight!.player!.guns.filter((g) => g.slot.startsWith('sponson') && g.reload > 0).map((g) => g.slot).sort(),
    );
  expect(await reloading()).toEqual([]);
  const ammo = await page.evaluate(() => (window as unknown as GameWindow).__game.fight!.player!.ammo);

  await page.mouse.move(640, 300);
  await page.mouse.down({ button: 'right' });
  await expect.poll(reloading).toEqual(['sponson-left', 'sponson-right']);
  await page.mouse.up({ button: 'right' });

  expect(await page.evaluate(() => (window as unknown as GameWindow).__game.fight!.player!.ammo)).toBeLessThan(ammo);
  const state = await page.evaluate(() => (window as unknown as GameWindow).__game.fight!.state());
  expect(state.playerAlive).toBe(true);
});
