// Shared by the playtest scripts: from the Line, through the Fall, to the moment the player has control.
/** The one obvious button on the first screen. */
export const DIVE_BUTTON = '.line-dive:not(.line-start)';

/** Home, past the title that asks for a press where the browser holds back sound. */
export const lineReady = async (page) => {
  await page.waitForFunction(() => window.__gameReady === true, null, { timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('.line.is-title:not(.is-asking)'));
  if (await page.locator('.line.is-asking').count()) await page.locator('.line-start').click();
  await page.locator(DIVE_BUTTON).waitFor({ state: 'visible', timeout: 15000 });
};

/** Waits out the fall, or skips it. Returns how long it took (s). `shot(name)` is called on the way. */
export async function rideFall(page, { skip = false, shot } = {}) {
  const from = Date.now();
  await page.waitForFunction(() => document.body.dataset.descent === 'true', null, {
    timeout: 60000,
  });
  if (skip) await page.locator('.fall-skip').click();
  else if (shot) {
    await page.waitForTimeout(7000);
    await shot('fall');
  }
  await page.waitForFunction(
    () => window.__gameReady === true && window.__game?.sub && !document.body.dataset.descent,
    null,
    { timeout: 90000 },
  );
  return (Date.now() - from) / 1000;
}
