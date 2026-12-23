import { el } from './dom.js';

/** The one container of the dive HUD; hud.css places its children. */
export function hudRegions(): HTMLElement {
  return (
    document.querySelector<HTMLElement>('.hud-regions') ??
    document.body.appendChild(el('div', 'hud-regions'))
  );
}

/** Top right: Pause (touch) and Finish dive. */
export function hudBar(): HTMLElement {
  const regions = hudRegions();
  return (
    regions.querySelector<HTMLElement>(':scope > .hud-bar') ??
    regions.appendChild(el('div', 'hud-bar'))
  );
}
