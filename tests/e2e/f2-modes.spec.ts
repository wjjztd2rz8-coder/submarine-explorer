// @ts-expect-error Node types are intentionally absent from the browser tsconfig.
import { mkdir } from 'node:fs/promises';
import { expect, test, type Page } from './helpers/unlocked.js';
import { homeMenuButton, homeReady, skipFall } from './helpers/home.js';

const shots = '.cache/codex/shots/f2-modes';
async function boot(page: Page, url = '/?tier=low') {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__gameReady === true);
}
test('Daily completion stores today stars and streak separately from settings', async ({
  page,
}) => {
  await boot(page);
  await page.locator('.line-daily').click();
  await page.waitForFunction(
    () => window.__gameReady === true && Boolean((window.__game as { daily?: unknown }).daily),
  );
  await skipFall(page);
  const data = await page.evaluate(() => {
    const game = window.__game as {
      daily: { date: string; site: string };
      mission: { def: { objectives: Array<{ poi: string }> }; end(): void };
      bus: { emit(name: string, payload: unknown): void };
      progress: { rating(id: string): number };
    };
    for (const objective of game.mission.def.objectives)
      game.bus.emit('scan:complete', {
        landmarkId: game.daily.site,
        poiId: objective.poi,
        firstTime: true,
      });
    game.bus.emit('scan:complete', {
      landmarkId: game.daily.site,
      poiId: 'life:test-daily',
      firstTime: true,
    });
    return { date: game.daily.date, site: game.daily.site };
  });
  await page.keyboard.press('Escape');
  // The scans above are only events, so their reveal card is still up over the menu.
  await page.locator('.pause-surface').dispatchEvent('click');
  // The router persists the rating when opening the debrief.
  await expect(page.locator('.mission-debrief')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(({ date }) => {
        const game = window.__game as { progress: { rating(id: string): number } };
        return game.progress.rating(`daily-${date}`);
      }, data),
    )
    .toBe(3);
  const streak = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('subexplorer.daily.v1')!),
  );
  expect(streak).toEqual({ version: 1, lastCompletedDate: data.date, streak: 1 });
  await boot(page);
  await expect(page.locator('.line-daily')).toBeVisible();
});

for (const mode of ['arcade', 'realistic'] as const) {
  test(`a fresh ${mode} pilot gets an accessible Daily dive and a sufficient hull`, async ({
    page,
  }) => {
    await page.addInitScript(() =>
      localStorage.setItem(
        'subexplorer.progress.v1',
        JSON.stringify({
          version: 1,
          lifetime: 0,
          points: 0,
          awarded: [],
          ratings: {},
          upgrades: {},
          legacyCredited: true,
        }),
      ),
    );
    await boot(page);
    await homeMenuButton(page, 'Settings').click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await settings.getByRole('radio', { name: mode === 'arcade' ? 'Arcade' : 'Realistic' }).check();
    await settings.getByRole('button', { name: 'Close (Esc)' }).click();
    await expect(page.locator('.line-daily')).toBeVisible();
    await page.locator('.line-daily').click();
    await page.waitForFunction(
      () => window.__gameReady === true && Boolean((window.__game as { daily?: unknown }).daily),
    );
    const access = await page.evaluate(() => {
      const game = window.__game as {
        progress: { canDive(depth: number, mode: string): boolean; lifetime: number };
        mission: { def: { briefing: { depth_m: number } } };
        save: { get(): { gameplayMode: string } };
        sub: { getState(): { ratedDepth: number } };
      };
      const depth = game.mission.def.briefing.depth_m;
      const savedMode = game.save.get().gameplayMode;
      return {
        mode: savedMode,
        allowed: game.progress.canDive(depth, savedMode),
        lifetime: game.progress.lifetime,
        depth,
        rating: Math.abs(game.sub.getState().ratedDepth),
      };
    });
    expect(access.mode).toBe(mode);
    expect(access.allowed).toBe(true);
    expect(access.lifetime).toBe(0);
    expect(access.depth).toBeLessThanOrEqual(access.rating);
  });
}

test.describe('phone touch', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('opens Advanced with a tap and shows the Custom tag', async ({ page }) => {
    await mkdir(shots, { recursive: true });
    await boot(page);
    await homeReady(page);
    await homeMenuButton(page, 'Settings').tap();
    const mode = page.getByRole('dialog', { name: 'Settings' }).locator('.mode-selector');
    await mode.getByRole('button', { name: 'Advanced' }).tap();
    await expect(mode.locator('.mode-advanced')).toBeVisible();
    await mode.getByLabel('Currents', { exact: true }).check();
    await expect(mode.locator('.mode-custom-tag')).toBeVisible();
    await mode.getByLabel('Currents', { exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${shots}/phone-touch-advanced.png` });
    await mode.getByRole('button', { name: 'Advanced' }).tap();
    await expect(mode.locator('.mode-advanced')).toBeHidden();
  });
});
