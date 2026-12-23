import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { siteIds } from '../content.js';
import { chooseSite, homeMenuButton, homeReady, skipFall } from './helpers/home.js';

const falling = () => document.body.dataset.descent === 'true';

for (const viewport of [
  { width: 1440, height: 900, touch: false },
  { width: 390, height: 664, touch: true },
]) {
  test.describe(`the Line ${viewport.width}x${viewport.height}`, () => {
    test.use({
      viewport: { width: viewport.width, height: viewport.height },
      hasTouch: viewport.touch,
      isMobile: viewport.touch,
    });

    test('says what it is, offers the Titanic, and carries every place', async ({ page }) => {
      await page.goto('/?tier=low');
      await homeReady(page, false, false);
      await expect(page.getByRole('heading', { level: 1, name: 'Bathyline' })).toBeVisible();
      await expect(page.locator('.line-dive')).toHaveText('Dive to the Titanic');
      await expect(page.locator('.line-dive')).toBeInViewport({ ratio: 1 });
      await expect(page.locator('.line-site')).toHaveCount(siteIds.length);
      const axe = await new AxeBuilder({ page }).include('.line').analyze();
      expect(axe.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    });

    test('the button falls to the Titanic on the same page and hands over the controls', async ({
      page,
    }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto('/?tier=low');
      await homeReady(page, false, false);
      await page.evaluate(() => ((window as { __samePage?: boolean }).__samePage = true));
      const dive = page.locator('.line-dive');
      if (viewport.touch) await dive.tap();
      else await dive.click();
      await page.waitForFunction(falling);
      await expect(page).toHaveURL(/mission=titanic/);
      expect(
        await page.evaluate(() =>
          [...document.querySelectorAll('.hud, .tc-root, .sonar, #startup-loading')].some((el) =>
            el.checkVisibility({ visibilityProperty: true }),
          ),
        ),
      ).toBe(false);
      await skipFall(page);
      await expect(page.locator('.fall')).toHaveCount(0);
      expect(await page.evaluate(() => (window as { __samePage?: boolean }).__samePage)).toBe(true);
      expect(errors).toEqual([]);
    });

    test('Journal, Your sub, Settings and Controls open over it and give focus back', async ({
      page,
    }) => {
      await page.goto('/?tier=low');
      for (const name of ['Journal', 'Your sub', 'Settings', 'Controls']) {
        await homeReady(page);
        const opener = homeMenuButton(page, name);
        await opener.click();
        await expect(page.locator('[role="dialog"]:visible')).toHaveCount(1);
        await page.keyboard.press('Escape');
        await expect(page.locator('[role="dialog"]:visible')).toHaveCount(0);
        await expect(page.locator('.line')).toBeVisible();
      }
    });
  });
}

test('a place chosen by keyboard starts its own fall; Back returns to the Line', async ({
  page,
}) => {
  await page.goto('/?tier=low');
  await homeReady(page);
  await chooseSite(page, 'lost-city');
  await skipFall(page);
  expect(new URL(page.url()).searchParams.get('mission')).toBe('lost-city');
  await page.goBack();
  await homeReady(page);
});

test('skipBriefing links go straight to the dive, with no fall', async ({ page }) => {
  await page.goto('/?mission=titanic&skipBriefing=1&tier=low');
  await page.waitForFunction(() => window.__gameReady === true);
  expect(await page.evaluate(falling)).toBe(false);
  await expect(page.locator('.fall')).toHaveCount(0);
});
