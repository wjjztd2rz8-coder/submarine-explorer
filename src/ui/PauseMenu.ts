import { FocusTrap } from './FocusTrap.js';

interface PauseObjective {
  title: string;
  hint: string;
  complete: boolean;
  primary: boolean;
}

interface PauseActions {
  resume(): void;
  journal(): void;
  subScreen(): void;
  resetCamera(): void;
  settings(): void;
  controls(): void;
  /** The Controls entry's label: "How to play" on touch. */
  controlsLabel?(): string;
  /** The current tile's data credit (CC BY attribution), shown in its own view. */
  credits(): HTMLElement;
  /** End the dive by going up; offered while `canSurface`. */
  surface(): void;
  canSurface(): boolean;
  quit(): void;
  objectives(): PauseObjective[];
}

type PauseView = 'menu' | 'objectives' | 'credits';

export class PauseMenu {
  readonly root: HTMLDivElement;
  private readonly menu: HTMLElement;
  private readonly detail: HTMLElement;
  private readonly title: HTMLElement;
  private readonly list: HTMLElement;
  private readonly trap: FocusTrap;
  private readonly surfaceButton: HTMLButtonElement;
  private readonly controlsButton: HTMLButtonElement;
  private readonly creditsSlot: HTMLDivElement;
  private view: PauseView = 'menu';

  constructor(
    private readonly actions: PauseActions,
    parent: HTMLElement = document.body,
  ) {
    this.root = document.createElement('div');
    this.root.className = 'pause-menu';
    this.root.hidden = true;
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.setAttribute('aria-label', 'Pause menu');
    const panel = document.createElement('div');
    panel.className = 'pause-panel';
    const heading = document.createElement('h1');
    heading.textContent = 'Paused';
    this.menu = document.createElement('nav');
    this.menu.className = 'pause-actions';
    this.menu.setAttribute('aria-label', 'Pause actions');
    const entry = (label: string, act: () => void): HTMLButtonElement => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.addEventListener('click', act);
      this.menu.append(button);
      return button;
    };
    entry('Resume', actions.resume);
    this.surfaceButton = entry('Surface and end the dive', actions.surface);
    this.surfaceButton.className = 'pause-surface';
    entry('What to find', () => this.showView('objectives'));
    entry('Journal', actions.journal);
    entry('Your subs', actions.subScreen);
    entry('Reset camera', actions.resetCamera);
    entry('Settings', actions.settings);
    this.controlsButton = entry('Controls', actions.controls);
    entry('Data credits', () => this.showView('credits'));
    entry('All dives', actions.quit);

    this.detail = document.createElement('section');
    this.detail.className = 'pause-detail';
    this.detail.hidden = true;
    const back = document.createElement('button');
    back.type = 'button';
    back.textContent = 'Back to pause menu';
    back.addEventListener('click', () => this.showView('menu'));
    this.title = document.createElement('h2');
    this.list = document.createElement('ul');
    this.list.className = 'pause-objectives';
    this.creditsSlot = document.createElement('div');
    this.creditsSlot.className = 'pause-credits';
    this.detail.append(back, this.title, this.list, this.creditsSlot);
    panel.append(heading, this.menu, this.detail);
    this.root.append(panel);
    parent.append(this.root);
    this.trap = new FocusTrap(this.root, { onEscape: () => this.escape() });
  }

  get isOpen(): boolean {
    return this.trap.active;
  }

  open(): void {
    if (this.isOpen) return;
    this.controlsButton.textContent = this.actions.controlsLabel?.() ?? 'Controls';
    this.surfaceButton.hidden = !this.actions.canSurface();
    this.showView('menu');
    this.trap.show();
  }

  close(): void {
    if (!this.isOpen) return;
    this.trap.hide();
  }

  dispose(): void {
    this.close();
    this.trap.dispose();
    this.root.remove();
  }

  escape(): void {
    if (this.view === 'menu') this.actions.resume();
    else this.showView('menu');
  }

  showView(view: PauseView): void {
    this.view = view;
    this.menu.hidden = view !== 'menu';
    this.detail.hidden = view === 'menu';
    this.list.hidden = view !== 'objectives';
    this.creditsSlot.hidden = view !== 'credits';
    if (view === 'objectives') {
      this.title.textContent = 'What to find';
      const items = this.actions.objectives();
      this.list.replaceChildren();
      for (const item of items) {
        const row = document.createElement('li');
        row.className = item.complete ? 'is-complete' : '';
        const name = document.createElement('strong');
        name.textContent = `${item.complete ? '✓ ' : ''}${item.title}`;
        const kind = document.createElement('small');
        kind.textContent = item.primary ? 'Main find' : 'Extra';
        const hint = document.createElement('p');
        hint.textContent = item.hint;
        row.append(name, kind, hint);
        this.list.append(row);
      }
      if (!items.length) this.list.textContent = 'Free dive: look around as long as you like.';
    } else if (view === 'credits') {
      this.title.textContent = 'Data credits';
      this.creditsSlot.replaceChildren(this.actions.credits());
    }
    if (this.isOpen) {
      if (view === 'menu') this.menu.querySelector('button')?.focus();
      else this.detail.querySelector('button')?.focus();
    }
  }
}
