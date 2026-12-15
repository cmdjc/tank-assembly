import { test, expect } from '@playwright/test';
import type { GameHook } from '../src/app';

for (const reducedMotion of ['reduce', 'no-preference'] as const)
  test('mud, tracks and glass damage with motion ' + reducedMotion, async ({ page }, info) => {
    await page.emulateMedia({ reducedMotion });
    test.setTimeout(120000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    await page.goto('/');
    await page.getByTestId('career').click();
    await page.getByLabel('Profile name').fill('Alpine');
    await page.getByTestId('create').click();
    await page.evaluate(() => {
      const key = 'tank-assembly:rivals:v1';
      const data = JSON.parse(localStorage.getItem(key)!);
      Object.assign(data[0], { weather: 'Clear', surface: 'Mud', kit: 'Marsh skis', seed: 41 });
      localStorage.setItem(key, JSON.stringify(data));
    });
    await page.reload();
    await page.getByTestId('career').click();
    await page.getByTestId('duel').click();
    await page.getByTestId('hud').waitFor();
    await page.evaluate(() => ((window as unknown as { __game: GameHook }).__game.fight!.enemies[0].fire = () => false));
    await page.keyboard.down('w');
    const opacity = (layer: string) => page.getByTestId(layer).evaluate((el) => Number(el.style.opacity));
    await expect.poll(() => opacity('mud'), { timeout: 45000 }).toBeGreaterThan(0);
    await page.keyboard.up('w');
    await page.evaluate(() => {
      const f = (window as unknown as { __game: GameHook }).__game.fight!,
        world = f.world!;
      const combat = world.stepCombat.bind(world);
      world.stepCombat = (dt) => {
        world.stepCombat = combat;
        return [
          ...combat(dt),
          {
            shooter: f.enemies[0].uid,
            target: f.player!.uid,
            damaged: [],
            killed: false,
            result: 'penetrated',
            point: f.player!.pose().pos,
          },
        ];
      };
    });
    await expect.poll(() => opacity('cracks')).toBeGreaterThan(0);
    if (reducedMotion === 'reduce') expect(await opacity('impact-flash')).toBe(0);
    await page.screenshot({ path: info.outputPath('trail.jpg') });
    await page.keyboard.press('2');
    await expect(page.getByTestId('view-overlay')).toBeVisible();
    await page.screenshot({ path: info.outputPath('visor.jpg') });
    await page.keyboard.press('v');
    await expect.poll(() => opacity('mud')).toBe(0);
    await expect.poll(() => opacity('cracks')).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });
