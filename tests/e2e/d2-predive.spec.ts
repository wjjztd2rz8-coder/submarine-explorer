// @ts-expect-error Node types are intentionally absent from the browser tsconfig.
import { mkdir } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from './helpers/unlocked.js';

/**
 * The game mode is visible on the home screen, in
 * the briefing's Dive settings and at the top of Settings > Gameplay, all
 * bound to one setting; the briefing previews the real start pose; the UI
 * scale readout never clips.
 */

const shots = '.cache/codex/shots/d2-predive';

interface GameSave {
  get(): {
    gameplayMode: string;
    uiScale: number;
    hullWarningStyle: string;
    gameplay: Record<string, unknown>;
  };
  save(partial: Record<string, unknown>): void;
}

async function boot(page: Page, url: string): Promise<void> {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__gameReady === true, undefined, { timeout: 45_000 });
}

async function saved(page: Page): Promise<ReturnType<GameSave['get']>> {
  return page.evaluate(() => (window.__game as { save: GameSave }).save.get());
}

test('Settings: mode on top of Gameplay, separate waypoint toggles, hull warning, UI scale', async ({
  page,
}) => {
  await mkdir(shots, { recursive: true });
  await page.setViewportSize({ width: 1280, height: 720 });
  await boot(page, '/');
  await page.locator('.line-menu').getByRole('button', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  const gameplay = dialog.getByRole('region', { name: 'Gameplay' });
  // The mode is the first control in Gameplay, a segmented control.
  const first = gameplay.locator('input, select').first();
  await expect(first).toHaveAttribute('type', 'radio');
  await expect(gameplay.getByRole('radio', { name: 'Arcade' })).toBeChecked();
  await expect(gameplay.locator('.mode-desc')).toContainText(/fast travel/i);

  await gameplay.getByRole('button', { name: 'Advanced' }).click();
  // The world-waypoint switch retains its description.
  for (const [label, words] of [['Visual waypoints', 'dive view']] as const) {
    const control = gameplay.getByLabel(label, { exact: true });
    await expect(control).toBeVisible();
    const noteId = await control.getAttribute('aria-describedby');
    expect(noteId).toBeTruthy();
    await expect(page.locator(`[id="${noteId}"]`)).toContainText(words);
  }
  await gameplay.getByLabel('Visual waypoints', { exact: true }).uncheck();
  await expect(gameplay.locator('.mode-custom-tag')).toBeVisible();
  let s = await saved(page);
  expect(s.gameplay.visualHints).toBe(false);
  await gameplay.getByRole('radio', { name: 'Arcade' }).check();
  await expect(gameplay.getByLabel('Visual waypoints', { exact: true })).toBeChecked();
  await gameplay.scrollIntoViewIfNeeded();
  await gameplay.screenshot({ path: `${shots}/settings-gameplay.png` });

  // Hull warning style.
  await dialog.getByLabel('Hull warning', { exact: true }).selectOption('gauge');
  s = await saved(page);
  expect(s.hullWarningStyle).toBe('gauge');
  expect(s.gameplayMode).toBe('arcade');

  // UI scale: − / slider / Aa and a readout that is never clipped.
  const row = dialog.locator('.settings-scale-row');
  const value = row.locator('.settings-scale-value');
  const slider = dialog.getByLabel('UI scale', { exact: true });
  await expect(slider).toHaveAttribute('type', 'range');
  await expect(value).toHaveText('100%');
  await row.getByRole('button', { name: 'Aa: cycle UI scale' }).click();
  await expect(value).toHaveText('105%');
  await row.getByRole('button', { name: 'Decrease UI scale' }).click();
  await row.getByRole('button', { name: 'Decrease UI scale' }).click();
  await expect(value).toHaveText('95%');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(value).toHaveText('150%');
  expect((await saved(page)).uiScale).toBe(150);
  await page.keyboard.press('Home');
  await expect(value).toHaveText('80%');

  const fits = async (): Promise<{ clipped: boolean; overlaps: boolean }> =>
    row.evaluate((r) => {
      const out = r.querySelector('.settings-scale-value') as HTMLElement;
      const box = out.getBoundingClientRect();
      const others = [...r.querySelectorAll('.settings-scale button, .settings-scale input')].map(
        (e) => e.getBoundingClientRect(),
      );
      const panel = r.closest('.settings-panel')!.getBoundingClientRect();
      return {
        clipped:
          out.scrollWidth > out.clientWidth ||
          box.right > panel.right + 0.5 ||
          out.clientWidth === 0,
        overlaps: others.some(
          (o) =>
            o.left < box.right - 0.5 &&
            o.right > box.left + 0.5 &&
            o.top < box.bottom &&
            o.bottom > box.top,
        ),
      };
    });
  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 1920, height: 1080 },
  ]) {
    await page.setViewportSize(viewport);
    for (const scale of [80, 100, 125, 150]) {
      await page.evaluate(
        (uiScale) => (window.__game as { save: GameSave }).save.save({ uiScale }),
        scale,
      );
      await expect(value).toHaveText(`${scale}%`);
      expect(await fits(), `${viewport.width}x${viewport.height} at ${scale}%`).toEqual({
        clipped: false,
        overlaps: false,
      });
      if (viewport.width === 1280 && (scale === 100 || scale === 150)) {
        await row.scrollIntoViewIfNeeded();
        await row.screenshot({ path: `${shots}/ui-scale-${scale}.png` });
      }
    }
  }
  const axe = await new AxeBuilder({ page }).include('.settings').analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
});
