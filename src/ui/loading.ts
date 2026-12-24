/**
 * The line in `index.html` that fills while nothing can be drawn yet. It only shows once the wait is
 * long enough to look like a fault (its style delays it), and each step is something that has finished.
 */
export function loaded(share: number): void {
  const bar = document.getElementById('loading');
  if (share >= 1) bar?.remove();
  else bar?.style.setProperty('--loaded', String(share));
}
