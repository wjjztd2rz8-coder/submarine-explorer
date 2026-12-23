import { expect, type Locator, type Page } from '@playwright/test';
import { clockFramesUntil } from './clock.js';

/** The Line is home: it shows the ocean without loading discovery, props or a dive. */
export async function homeReady(page: Page, pausedClock = false, menu = true): Promise<void> {
  const ready = () => window.__gameReady === true && document.body.dataset.appState === 'home';
  if (pausedClock) await clockFramesUntil(page, ready);
  else await page.waitForFunction(ready, undefined, { timeout: 45_000 });
  await expect(page.locator('.line')).toBeVisible();
  // Phones fold the menu away; open it, so callers can reach every entry the same way.
  if (!menu) return;
  const toggle = page.locator('.line-menu-toggle');
  if ((await toggle.isVisible()) && (await toggle.getAttribute('aria-expanded')) !== 'true')
    await toggle.click();
}

export function homeMenuButton(page: Page, name: string | RegExp): Locator {
  return page.locator('.line-menu').getByRole('button', { name });
}

/** Choose a place on the Line. Focus brings it into view, as Tab does; Enter falls to it. */
export async function chooseSite(page: Page, id: string): Promise<void> {
  await page.locator(`.line-site[data-site="${id}"]`).focus();
  await page.keyboard.press('Enter');
}

/** Mission links open on the fall. Skip it and wait for the pilot to have control. */
export async function skipFall(page: Page, pausedClock = false): Promise<void> {
  const until = (ready: () => boolean): Promise<unknown> =>
    pausedClock
      ? clockFramesUntil(page, ready)
      : page.waitForFunction(ready, undefined, { timeout: 45_000 });
  await until(
    () =>
      document.body.dataset.descent === 'true' ||
      (window.__gameReady === true && !!window.__game?.sub),
  );
  if (await page.evaluate(() => document.body.dataset.descent === 'true')) {
    if (await page.evaluate(() => navigator.maxTouchPoints > 0))
      await page.locator('.fall-skip').tap();
    else await page.locator('.fall-skip').click();
  }
  await until(
    () =>
      window.__gameReady === true &&
      !!window.__game?.sub &&
      document.body.dataset.descent !== 'true',
  );
}
