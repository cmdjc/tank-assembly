import { expect, test, type Page } from '@playwright/test';
import type { GameHook } from '../src/app';

type GameWindow = Window & { __game: GameHook };

async function setSlider(page: Page, id: string, value: number) {
  await page.getByTestId(`slider-${id}`).evaluate((el: HTMLInputElement, v: number) => {
    el.value = String(v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
}

const firstTurret = (page: Page) =>
  page.evaluate(() => {
    const t = (window as unknown as GameWindow).__game.design().turrets[0];
    return { ringX: t.ringX, ringZ: t.ringZ, mountYaw: t.mountYaw };
  });

async function openTurretTab(page: Page) {
  await page.goto('/');
  await page.getByTestId('start').click();
  await page.getByTestId('tab-turret').click();
  await expect(page.getByTestId('turret-select-t1')).toBeVisible();
}

test('sideways position and heading are set in the builder and a ring off the hull is refused', async ({ page }) => {
  await openTurretTab(page);
  // The builder hands its design to the app only when it is left, so read the sliders while in it.
  const value = (id: string) => page.getByTestId(`slider-${id}`).inputValue();
  expect(await value('turret-x')).toBe('0');
  expect(await value('turret-heading')).toBe('0');

  await setSlider(page, 'turret-x', 0.2);
  await setSlider(page, 'turret-heading', 180);
  expect(await value('turret-x')).toBe('0.2');
  expect(await value('turret-heading')).toBe('180');
  await expect(page.getByTestId('errors')).toContainText('Design is ready.');

  // The widest X the slider allows is far outside this hull: refused, the slider snaps back, a message shows.
  await setSlider(page, 'turret-x', 1.5);
  await expect(page.getByTestId('toast')).toContainText('does not fit');
  expect(await value('turret-x')).toBe('0.2');
  await expect(page.getByTestId('errors')).toContainText('Design is ready.');

  await page.getByTestId('fight').click();
  const turret = await firstTurret(page);
  expect(turret.ringX).toBeCloseTo(0.2, 5);
  expect(Math.abs(turret.mountYaw)).toBeCloseTo(Math.PI, 5);
});

test('an off-centre rear-facing turret starts pointing backwards and a shell leaves from behind the centre', async ({ page }) => {
  await openTurretTab(page);
  await setSlider(page, 'turret-x', 0.2);
  await setSlider(page, 'turret-heading', 180);
  await expect(page.getByTestId('errors')).toContainText('Design is ready.');
  await page.getByTestId('fight').click();
  await page.getByTestId('level-1').click();
  await page.getByTestId('hud').waitFor();
  await page.evaluate(async () => {
    const f = (window as unknown as GameWindow).__game.fight!;
    await f.ready;
    f.enemies.forEach((e) => (e.fire = () => false));
  });

  const yaw = await page.evaluate(() => {
    const g = (window as unknown as GameWindow).__game.fight!.player!.guns.find((x) => x.slot === 't1')!;
    return Math.atan2(Math.sin(g.yaw), Math.cos(g.yaw));
  });
  expect(Math.abs(Math.abs(yaw) - Math.PI)).toBeLessThan(0.3);

  // Record the first shell the player's tank fires, in hull coordinates.
  await page.evaluate(() => {
    const f = (window as unknown as GameWindow).__game.fight!;
    const p = f.player!;
    const w = window as unknown as { __shell?: number[] };
    const spawn = p.spawnShell;
    p.spawnShell = (s) => {
      w.__shell ??= p.toLocal(s.pos);
      spawn(s);
    };
  });
  // Fire before any pointer event: the first pointer event makes the turret traverse toward the cursor
  // (here ahead of the tank), so a click would swing the gun forward before the shot leaves.
  expect(await page.evaluate(() => (window as unknown as GameWindow).__game.fight!.player!.fireTurrets())).toBe(true);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __shell?: number[] }).__shell !== undefined)).toBe(true);
  const shell = (await page.evaluate(() => (window as unknown as { __shell: number[] }).__shell)) as number[];
  // Hull-local z is forward: a rear-facing gun leaves from behind the tank's centre.
  expect(shell[2]).toBeLessThan(0);
  expect(shell[0]).toBeGreaterThan(0.1);
});
