import { test, expect } from '@playwright/test';
import type { GameHook } from '../src/app';

type GameWindow = Window & { __game: GameHook };

test('cursor tracks across controls and the rear deck without reversing', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('quick').click();
  await page.getByTestId('open-field').click();
  await page.getByTestId('hud').waitFor();
  await page.evaluate(() => {
    (window as unknown as GameWindow).__game.fight!.enemies[0].fire = () => false;
  });
  const target = () =>
    page.evaluate(() => {
      const tank = (window as unknown as GameWindow).__game.fight!.player!;
      return tank.aimTarget && tank.toLocal(tank.aimTarget);
    });
  const horizontal = async () => (await target())?.[0] ?? 0;
  await page.mouse.move(580, 375);
  await expect.poll(horizontal).toBeGreaterThan(1);
  const button = page.getByTestId('hud-smoke');
  await button.hover({ position: { x: 20, y: 10 } });
  await expect.poll(horizontal).toBeLessThan(-100);
  const left = await horizontal();
  await button.hover({ position: { x: 130, y: 10 } });
  await expect.poll(horizontal).toBeLessThan(left - 30);
  await expect(button).toContainText('1 use');
  await page.mouse.move(640, 590);
  await expect(page.getByTestId('hud-status')).toContainText('Lower aim limit');
  expect((await target())![2]).toBeGreaterThan(0);
  await page.mouse.move(680, 350);
  await expect.poll(horizontal).toBeLessThan(-1);
  await expect(page.getByTestId('hud-status')).not.toContainText('Lower aim limit');
});

test('a cursor reversal takes one frame in chase, driver and commander views', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('quick').click();
  await page.getByTestId('open-field').click();
  await page.getByTestId('hud').waitFor();
  await page.evaluate(() => {
    (window as unknown as GameWindow).__game.fight!.enemies[0].fire = () => false;
  });
  for (const key of ['1', '2', '3']) {
    await page.keyboard.press(key);
    const errors = await page.evaluate(async () => {
      const fight = (window as unknown as GameWindow).__game.fight!;
      const tank = fight.player!;
      const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      await frame();
      if (fight.view().status !== 'ok') throw new Error(fight.view().name + ' unavailable');
      const offsets = [];
      for (const x of [500, 780, 500]) {
        document.elementFromPoint(x, 360)!.dispatchEvent(
          new PointerEvent('pointermove', {
            bubbles: true,
            clientX: x,
            clientY: 360,
            pointerType: 'mouse',
          }),
        );
        await frame();
        const target = tank.toLocal(tank.aimTarget!);
        const pivot = tank.turretPivotLocal()!;
        const yaw = Math.atan2(target[0] - pivot[0], target[2] - pivot[2]);
        offsets.push(Math.acos(Math.cos(yaw - tank.turretYaw)));
      }
      return offsets;
    });
    expect.soft(Math.max(...errors), 'mode ' + key).toBeLessThan(0.005);
  }
});
