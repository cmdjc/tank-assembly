import { expect, test, type Page } from '@playwright/test';
import type { GameHook } from '../src/app';

async function home(page: Page) {
  await page.keyboard.press('Escape');
  await page.getByTestId('pause-menu').getByRole('button', { name: 'Main menu' }).click();
  await expect(page.getByTestId('quick')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __game: GameHook }).__game.fight === null)).toBe(true);
}

for (const map of ['wilderness', 'village', 'desert', 'dense-urban', 'open-field']) {
  test('quick battle on ' + map + ' returns directly to the main menu', async ({ page }, info) => {
    await page.goto('/');
    await page.getByTestId('quick').click();
    if (map === 'open-field') {
      await page.screenshot({ path: info.outputPath('picker.jpg') });
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toBeHidden();
      await page.getByTestId('quick').click();
    }
    await page.getByTestId(map).click();
    await page.getByTestId('hud').waitFor();
    const layout = () =>
      page.evaluate(() => {
        const world = (window as unknown as { __game: GameHook }).__game.fight!.world!;
        return {
          hills: world.terrain.vertices.some((v, i) => i % 3 === 1 && v !== 0),
          trees: world.trees.length > 0,
          town: world.obstacles.length > 0,
        };
      });
    const expected = {
      hills: map === 'wilderness',
      trees: !['dense-urban', 'desert'].includes(map),
      town: ['dense-urban', 'village'].includes(map),
    };
    expect(await layout()).toEqual(expected);
    if (map === 'village') {
      await page.getByTestId('flag').click();
      await page.getByTestId('surrender').click();
      await page.getByTestId('retry').click();
      await page.getByTestId('hud').waitFor();
      expect(await layout()).toEqual(expected);
    }
    await home(page);
  });
}

test('rally and rivalry can exit to the title without advancing the day', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('rally').click();
  await page.getByTestId('race').waitFor();
  await home(page);
  await page.getByTestId('career').click();
  await page.getByLabel('Profile name').fill('Fern');
  await page.getByTestId('create').click();
  await page.getByTestId('duel').click();
  await page.getByTestId('hud').waitFor();
  await home(page);
  await page.getByTestId('career').click();
  await expect(page.getByTestId('duel')).toHaveText('Play day 1');
});

test('title motion works with desktop animations off and remembers the player setting', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const scene = page.locator('.title-scene');
  const sample = () =>
    scene.evaluate((node: HTMLCanvasElement) =>
      node
        .getContext('2d')!
        .getImageData(1448, 128, 125, 75)
        .data.reduce((sum, v) => sum + v, 0),
    );
  await expect.poll(sample).toBeGreaterThan(0);
  const first = await sample();
  await expect.poll(sample).not.toBe(first);
  const motion = page.getByTestId('motion');
  await expect(scene).toBeVisible();
  await motion.click();
  await expect(scene).toHaveCount(0);
  await page.reload();
  await expect(motion).toHaveText('Motion off');
  await expect(scene).toHaveCount(0);
  await motion.click();
  await expect(scene).toBeVisible();
  await page.reload();
  await expect(motion).toHaveText('Motion on');
  await expect(scene).toBeVisible();
  await page.getByTestId('quick').click();
  await page.getByTestId('desert').click();
  await expect(scene).toHaveCount(0);
});

test('village ruins persist after leaving and reloading a rivalry', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('career').click();
  await page.getByLabel('Profile name').fill('Glen');
  await page.getByLabel('Terrain').selectOption('Village');
  await page.getByTestId('create').click();
  await page.getByTestId('duel').click();
  await page.getByTestId('hud').waitFor();
  const count = await page.evaluate(() => {
    const fight = (window as unknown as { __game: GameHook }).__game.fight!;
    const world = fight.world!;
    const house = world.obstacles[0];
    const before = world.obstacles.length;
    for (let i = 0; i < 3; i++) world.hitScenery(house, house.center, true);
    return before;
  });
  await expect(page.getByTestId('hud-feed')).toContainText('Building destroyed');
  await page.getByTestId('flag').click();
  await page.getByTestId('surrender').click();
  await page.getByTestId('next-day').click();
  await page.reload();
  await page.getByTestId('career').click();
  await expect(page.locator('.season')).toContainText('Buildings 1');
  await page.getByTestId('duel').click();
  await page.getByTestId('hud').waitFor();
  const after = await page.evaluate(() => (window as unknown as { __game: GameHook }).__game.fight!.world!.obstacles.length);
  expect(after).toBe(count - 1);
});
