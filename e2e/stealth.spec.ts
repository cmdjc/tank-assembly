import { expect, test } from '@playwright/test';
import type { GameHook } from '../src/app';

type GameWindow = Window & { __game: GameHook };

const SHOTS = '/tmp/claude-1000/s/185929262286/scratchpad';

test('stealth gear fitted in the builder works in a fight: sneak, decoy and blanket', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('start').click();
  await page.getByTestId('preset-scout').click();
  await expect(page.getByTestId('errors')).toContainText('Design is ready.');

  await page.getByTestId('tab-camo').click();
  await page.getByTestId('decoy-heavy').click();
  await page.getByTestId('blanket').check();
  await page.getByTestId('mud').check();
  await page.getByTestId('tab-internals').click();
  await page.getByTestId('muffler-muffler').click();
  await page.getByTestId('tab-running').click();
  await page.getByTestId('skirts').check();
  await expect(page.getByTestId('errors')).toContainText('Design is ready.');
  await page.getByTestId('fight').click();
  await page.getByTestId('level-1').click();
  await page.getByTestId('hud').waitFor();
  const gear = await page.evaluate(() => {
    const d = (window as unknown as GameWindow).__game.design();
    return { decoy: d.decoy, blanket: d.blanket, mud: d.mud, muffler: d.muffler, skirts: d.skirts };
  });
  expect(gear).toEqual({ decoy: 'heavy', blanket: true, mud: true, muffler: 'muffler', skirts: true });
  await page.evaluate(async () => {
    const f = (window as unknown as GameWindow).__game.fight!;
    await f.ready;
    // The AI fires through fireTurrets/fireHull (not `fire`): a shot at the player would destroy the blanket.
    f.enemies.forEach((e) => {
      e.fire = () => false;
      e.fireTurrets = () => false;
      e.fireHull = () => false;
    });
  });
  await page.mouse.move(640, 300);

  // Sneak (C).
  await expect(page.getByTestId('hud-noise')).toContainText('Noise:');
  await expect(page.getByTestId('hud-noise')).not.toContainText('sneaking');
  await page.keyboard.press('c');
  await expect(page.getByTestId('hud-noise')).toContainText('sneaking');

  // Decoy (X).
  const decoys = () => page.evaluate(() => (window as unknown as GameWindow).__game.fight!.world!.decoys.length);
  expect(await decoys()).toBe(0);
  await expect(page.getByTestId('hud-decoy')).toContainText('2 left');
  await page.keyboard.press('x');
  await expect.poll(decoys).toBe(1);
  await expect(page.getByTestId('hud-decoy')).toContainText('1 left');

  // Blanket (B): standing still, throw, hidden, then drive to take it off.
  await expect(page.getByTestId('hud-blanket')).toContainText('ready');
  await page.keyboard.press('b');
  await expect(page.getByTestId('hud-blanket')).toContainText('throwing');
  await expect(page.getByTestId('hud-blanket')).toContainText('hidden', { timeout: 30_000 });
  await page.screenshot({ path: `${SHOTS}/stealth-e2e-hidden.png` });
  await page.keyboard.down('w');
  await expect(page.getByTestId('hud-blanket')).toContainText('ready');
  await page.keyboard.up('w');
});
