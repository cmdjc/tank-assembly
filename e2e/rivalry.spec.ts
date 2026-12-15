import { expect, test, type Page } from '@playwright/test';
import type { GameHook } from '../src/app';

async function finish(page: Page, win: boolean) {
  await page.getByTestId('duel').click();
  await page.evaluate(async (win) => {
    const fight = (window as unknown as Window & { __game: GameHook }).__game.fight!;
    await fight.ready;
    (win ? fight.enemies[0] : fight.player!).damage.exploded = true;
  }, win);
  await page.getByTestId('next-day').click();
}

test('rivalry advances once per result and keeps profiles separate', async ({ page }) => {
  await page.goto('/');
  const button = (id: string) => page.getByTestId(id);
  await button('career').click();
  await page.getByLabel('Profile name').fill('Iris');
  await page.getByLabel('Terrain').selectOption('Dense urban');
  await button('create').click();
  await finish(page, false);
  await expect(page.locator('.season')).toContainText('4450 credits');
  await button('modify').click();
  await button('name').fill('Coral');
  await button('name').press('Enter');
  await button('fight').click();
  await page.reload();
  await button('career').click();
  await expect(page.locator('.season')).toContainText('Coral');
  await finish(page, true);
  await expect(button('modify')).toHaveCount(0);
  await expect(button('duel')).toHaveText('Play day 3');
  await button('profiles').click();
  await page.getByLabel('Profile name').fill('West');
  await button('create').click();
  await expect(button('duel')).toHaveText('Play day 1');
  await button('profiles').click();
  await page.getByRole('button', { name: /Iris/ }).click();
  await expect(button('duel')).toHaveText('Play day 3');
});

test('rally starts on input and restarts without changing progress', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('rally').click();
  await expect(page.getByTestId('race')).toContainText('W to start');
  await page.keyboard.down('w');
  await expect(page.getByTestId('race')).toContainText('RING 2', { timeout: 60000 });
  await page.keyboard.up('w');
  await page.keyboard.press('r');
  await expect(page.getByTestId('race')).toContainText('W to start');
  expect(await page.evaluate(() => localStorage.getItem('tank-assembly:v2:progress'))).toBeNull();
});

for (const [region, weather, surface] of [
  ['Dense urban', 'Clear', 'Dry'],
  ['Desert', 'Clear', 'Dry'],
  ['Village', 'Rain', 'Mud'],
  ['Wilderness', 'Freeze', 'Ice'],
]) {
  test(region + ' renders with ' + weather + ' weather', async ({ page }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    await page.goto('/');
    await page.getByTestId('career').click();
    await page.getByLabel('Profile name').fill('Sol');
    await page.getByLabel('Terrain').selectOption(region);
    await page.getByTestId('create').click();
    await page.evaluate(
      ({ weather, surface }) => {
        const key = 'tank-assembly:rivals:v1';
        const data = JSON.parse(localStorage.getItem(key)!);
        Object.assign(data[0], { weather, surface, date: '2026-12-25', kit: 'Fireflies' });
        localStorage.setItem(key, JSON.stringify(data));
      },
      { weather, surface },
    );
    await page.reload();
    await page.getByTestId('career').click();
    await expect(page.locator('.season')).toContainText('Santa');
    await page.getByTestId('duel').click();
    await expect(page.locator('.notice')).toContainText(surface);
    await page.screenshot({ path: info.outputPath('scene.jpg') });
    await page.keyboard.press('Escape');
    await page.getByTestId('quit').click();
    await expect(page.getByTestId('duel')).toHaveText('Play day 1');
    expect(errors).toEqual([]);
  });
}
