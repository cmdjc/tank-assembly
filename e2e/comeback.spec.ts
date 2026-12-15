import { test, expect, type Page } from '@playwright/test';
import type { GameHook } from '../src/app';

type GameWindow = Window & { __game: GameHook };

async function enter(page: Page, career = false) {
  await page.goto('/');
  if (career) {
    await page.getByTestId('career').click();
    await page.getByLabel('Profile name').fill('Nova');
    await page.getByTestId('create').click();
    await page.getByTestId('duel').click();
  } else {
    await page.getByTestId('quick').click();
    await page.getByTestId('open-field').click();
  }
  await page.getByTestId('hud').waitFor();
  await page.evaluate(() => {
    const f = (window as unknown as GameWindow).__game.fight!;
    f.enemies[0].fire = () => false;
  });
}
test('starter smoke works with the keyboard and the button', async ({ page }) => {
  for (const keyboard of [false, true]) {
    await enter(page);
    const smoke = page.getByTestId('hud-smoke');
    await expect(smoke).toContainText('1 use');
    if (keyboard) await page.keyboard.press('g');
    else await smoke.click();
    await expect(smoke).toContainText('used up');
    await expect(page.getByTestId('hud-feed')).toContainText('You: Smoke deployed');
    await page.keyboard.press('g');
    expect(await page.evaluate(() => (window as unknown as GameWindow).__game.fight!.world!.smoke.length)).toBe(1);
  }
});
test('only visible smoke deployments appear in the feed', async ({ page }) => {
  await enter(page);
  const feed = page.getByTestId('hud-feed');
  const visible = () => page.evaluate(() => (window as unknown as GameWindow).__game.fight!.sighting()[0].shown);
  await expect.poll(visible).toBe(true);
  const enemySmoke = () => page.evaluate(() => {
    const enemy = (window as unknown as GameWindow).__game.fight!.enemies[0];
    enemy.smokeLeft = 1;
    enemy.smokeCooldown = 0;
    return enemy.fireSmoke();
  });
  expect(await enemySmoke()).toBe(true);
  await expect(feed).toContainText('Enemy: Smoke deployed');
  await page.keyboard.press('g');
  await expect(feed).toContainText('You: Smoke deployed');
  await expect.poll(visible).toBe(false);
  expect(await enemySmoke()).toBe(true);
  await expect.poll(() => page.evaluate(() => (window as unknown as GameWindow).__game.fight!.world!.smoke.length)).toBe(3);
  await expect(feed.getByText('Enemy: Smoke deployed')).toHaveCount(1);
});

test('white flag can be canceled and confirmed for a rivalry loss', async ({ page }) => {
  await enter(page, true);
  await page.getByTestId('flag').click();
  await page.getByTestId('resume').click();
  await page.getByTestId('flag').click();
  await page.getByTestId('surrender').click();
  await expect(page.getByTestId('result')).toContainText('You surrendered');
  await page.getByTestId('next-day').click();
  await expect(page.locator('.season')).toContainText('4450 credits');
  await expect(page.getByTestId('duel')).toHaveText('Play day 2');
});
test('two empty tanks draw and persist the next day', async ({ page }) => {
  await enter(page, true);
  await page.evaluate(() => {
    const f = (window as unknown as GameWindow).__game.fight!;
    f.enemies[0].ammo = f.player!.ammo = 0;
  });
  await expect(page.getByTestId('result')).toContainText('Draw');
  await page.reload();
  await page.getByTestId('career').click();
  await expect(page.getByTestId('duel')).toHaveText('Play day 2');
  await expect(page.locator('.season')).toContainText('4000 credits');
  await expect(page.locator('.season')).toContainText('Draws 1');
});
test('a comeback restores play once, then a disabled side surrenders', async ({ page }) => {
  await enter(page);
  await page.evaluate(() => {
    const f = (window as unknown as GameWindow).__game.fight!;
    f.player!.damage.guns.turret = 0;
  });
  await expect(page.getByTestId('hud-status')).toContainText('Second chance');
  await expect
    .poll(() => page.evaluate(() => (window as unknown as GameWindow).__game.fight!.player!.damage.guns.turret), {
      timeout: 25000,
    })
    .toBeGreaterThan(0);
  await page.evaluate(() => {
    (window as unknown as GameWindow).__game.fight!.player!.ammo = 0;
  });
  await expect(page.getByTestId('result')).toContainText('You surrendered', { timeout: 25000 });
});
