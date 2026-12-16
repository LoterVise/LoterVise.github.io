import type { SkillItem } from '../data/skills.ts';

export interface SkillScreenRect {
  left: number;
  top: number;
  size: number;
}

export interface SkillHoverSnapshot {
  activeIndex: number;
  tiltX: number;
  tiltY: number;
}

let cachedSupportsDisplayTransition: boolean | undefined;

function canTransitionDisplay(): boolean {
  if (cachedSupportsDisplayTransition !== undefined) {
    return cachedSupportsDisplayTransition;
  }
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  cachedSupportsDisplayTransition = getComputedStyle(probe).display === 'block';
  probe.remove();
  return cachedSupportsDisplayTransition;
}

function supportsTopLayerExit(): boolean {
  return Boolean(window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay());
}

/**
 * Coordinates invisible accessible hit-targets aligned with 3D WebGPU skill tiles
 * and displays an accessible top-layer hovercard with each technology's metadata on hover, focus, or tap.
 */
export class SkillOverlayController {
  private readonly hitLayer: HTMLElement;
  private readonly cardEl: HTMLElement;
  private readonly dotEl: HTMLElement | null;
  private readonly titleEl: HTMLElement | null;
  private readonly levelEl: HTMLElement | null;
  private readonly descEl: HTMLElement | null;
  private readonly skills: readonly SkillItem[];
  private readonly buttons: HTMLButtonElement[] = [];
  private readonly buttonRects: SkillScreenRect[] = [];
  private readonly supportsPopover: boolean;
  private buttonAbortController = new AbortController();
  private isStaticLayout = false;

  private activeIndex = -1;
  private pointerInsideIndex = -1;
  private focusedIndex = -1;
  private pinnedIndex = -1;
  private tiltX = 0;
  private tiltY = 0;
  private isEnabled = false;
  private isCardOpen = false;
  private lastLayoutKey = '';
  private readonly snapshot: SkillHoverSnapshot = { activeIndex: -1, tiltX: 0, tiltY: 0 };
  private onInteractionChange?: () => void;

  private readonly onWindowKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && this.activeIndex >= 0) {
      this.dismissAll();
    }
  };

  private readonly onDocumentPointerDown = (event: PointerEvent): void => {
    if (this.pinnedIndex < 0) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const target = event.target as Node | null;
    if (!target) return;
    if (this.buttons.some((btn) => btn === target || btn.contains(target))) return;
    this.dismissAll();
  };

  constructor(
    hitLayer: HTMLElement,
    cardEl: HTMLElement,
    skills: readonly SkillItem[],
    onInteractionChange?: () => void,
  ) {
    this.hitLayer = hitLayer;
    this.cardEl = cardEl;
    this.skills = skills;
    this.onInteractionChange = onInteractionChange;
    this.dotEl = cardEl.querySelector<HTMLElement>('.skill-hovercard-dot');
    this.titleEl = cardEl.querySelector<HTMLElement>('.skill-hovercard-title');
    this.levelEl = cardEl.querySelector<HTMLElement>('.skill-hovercard-level');
    this.descEl = cardEl.querySelector<HTMLElement>('.skill-hovercard-desc');

    this.supportsPopover = Object.hasOwn(HTMLElement.prototype, 'popover');
    if (this.supportsPopover) {
      this.cardEl.setAttribute('popover', 'manual');
      this.cardEl.hidden = false;
    }

    for (let i = 0; i < skills.length; i++) {
      const skill = skills[i];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'skill-hit-btn';
      btn.setAttribute('aria-label', skill.name);
      this.hitLayer.appendChild(btn);
      this.buttons.push(btn);
      this.buttonRects.push({ left: 0, top: 0, size: 0 });
    }
    this.bindButtonListeners();

    window.addEventListener('keydown', this.onWindowKeyDown);
    document.addEventListener('pointerdown', this.onDocumentPointerDown);
  }

  private bindButtonListeners(): void {
    const { signal } = this.buttonAbortController;
    for (let i = 0; i < this.buttons.length; i++) {
      const btn = this.buttons[i];
      btn.addEventListener('pointerenter', (e) => this.handleButtonPointerEnter(i, e), { signal });
      btn.addEventListener('pointermove', (e) => this.handleButtonPointerMove(i, e), { signal });
      btn.addEventListener('pointerleave', () => this.handleButtonPointerLeave(i), { signal });
      btn.addEventListener('focus', () => this.handleButtonFocus(i), { signal });
      btn.addEventListener('blur', () => this.handleButtonBlur(i), { signal });
      btn.addEventListener('click', (e) => this.handleButtonClick(i, e), { signal });
    }
  }

  /** Rebinds the hovercard controller to static DOM skill buttons for minimalist mode. */
  useStaticButtons(staticButtons: readonly HTMLButtonElement[]): void {
    this.dismissAll();
    this.buttonAbortController.abort();
    this.buttonAbortController = new AbortController();
    this.isStaticLayout = true;
    this.isEnabled = true;
    this.hitLayer.hidden = true;
    this.hitLayer.replaceChildren();
    this.buttons.length = 0;
    this.buttonRects.length = 0;

    for (let i = 0; i < staticButtons.length; i++) {
      this.buttons.push(staticButtons[i]);
      this.buttonRects.push({ left: 0, top: 0, size: 0 });
    }
    this.bindButtonListeners();
  }

  getSnapshot(): SkillHoverSnapshot {
    this.snapshot.activeIndex = this.activeIndex;
    this.snapshot.tiltX = this.tiltX;
    this.snapshot.tiltY = this.tiltY;
    return this.snapshot;
  }

  setEnabled(enabled: boolean): void {
    if (this.isEnabled === enabled) return;
    this.isEnabled = enabled;
    this.hitLayer.hidden = !enabled;
    if (!enabled) {
      this.dismissAll();
    }
  }

  updateButtonRect(index: number, rect: SkillScreenRect): void {
    const btn = this.buttons[index];
    if (!btn) return;
    const prev = this.buttonRects[index];
    prev.left = rect.left;
    prev.top = rect.top;
    prev.size = rect.size;

    const key = `${Math.round(rect.left)}:${Math.round(rect.top)}:${Math.round(rect.size)}`;
    if (btn.dataset.rectKey === key) return;
    btn.dataset.rectKey = key;

    btn.style.left = `${rect.left.toFixed(1)}px`;
    btn.style.top = `${rect.top.toFixed(1)}px`;
    btn.style.width = `${rect.size.toFixed(1)}px`;
    btn.style.height = `${rect.size.toFixed(1)}px`;

    if (this.activeIndex === index && this.isCardOpen) {
      this.positionCardNearIndex(index);
    }
  }

  syncLayoutBatchComplete(): void {
    if (!this.isCardOpen || this.activeIndex < 0) return;
    const r = this.buttonRects[this.activeIndex];
    const key = `${this.activeIndex}:${Math.round(r.left)}:${Math.round(r.top)}:${Math.round(r.size)}`;
    if (key !== this.lastLayoutKey) {
      this.lastLayoutKey = key;
      this.positionCardNearIndex(this.activeIndex);
    }
  }

  reset(): void {
    this.dismissAll();
    this.setEnabled(false);
  }

  dispose(): void {
    this.buttonAbortController.abort();
    window.removeEventListener('keydown', this.onWindowKeyDown);
    document.removeEventListener('pointerdown', this.onDocumentPointerDown);
    if (!this.isStaticLayout) {
      this.hitLayer.replaceChildren();
    }
  }

  private dismissAll(): void {
    this.pointerInsideIndex = -1;
    this.focusedIndex = -1;
    this.pinnedIndex = -1;
    this.tiltX = 0;
    this.tiltY = 0;
    this.setActiveSkill(-1);
  }

  private handleButtonPointerEnter(index: number, event: PointerEvent): void {
    if (!this.isEnabled || event.pointerType === 'touch') return;
    this.pointerInsideIndex = index;
    if (this.pinnedIndex >= 0) {
      if (this.pinnedIndex === index) {
        this.updatePointerTilt(index, event);
      }
      return;
    }
    this.updatePointerTilt(index, event);
    this.setActiveSkill(index);
  }

  private handleButtonPointerMove(index: number, event: PointerEvent): void {
    if (!this.isEnabled || event.pointerType === 'touch') return;
    this.pointerInsideIndex = index;
    if (this.pinnedIndex >= 0) {
      if (this.pinnedIndex === index) {
        this.updatePointerTilt(index, event);
      }
      return;
    }
    if (this.activeIndex !== index) {
      this.setActiveSkill(index);
    }
    this.updatePointerTilt(index, event);
  }

  private handleButtonPointerLeave(index: number): void {
    if (this.pointerInsideIndex === index) {
      this.pointerInsideIndex = -1;
    }
    if (this.pinnedIndex < 0 || this.pinnedIndex === index) {
      this.tiltX = 0;
      this.tiltY = 0;
      this.onInteractionChange?.();
    }
    this.reconcileActiveSkill();
  }

  private handleButtonFocus(index: number): void {
    if (!this.isEnabled) return;
    this.focusedIndex = index;
    if (this.pinnedIndex >= 0) return;
    this.setActiveSkill(index);
  }

  private handleButtonBlur(index: number): void {
    if (this.focusedIndex === index) {
      this.focusedIndex = -1;
    }
    this.reconcileActiveSkill();
  }

  private handleButtonClick(index: number, _event: MouseEvent): void {
    if (!this.isEnabled) return;
    if (this.pinnedIndex === index) {
      this.pinnedIndex = -1;
      this.focusedIndex = -1;
      this.tiltX = 0;
      this.tiltY = 0;
      this.buttons[index]?.blur();
      this.setActiveSkill(-1);
    } else {
      this.pinnedIndex = index;
      this.setActiveSkill(index);
    }
  }

  private reconcileActiveSkill(): void {
    if (this.pinnedIndex >= 0) {
      this.setActiveSkill(this.pinnedIndex);
    } else if (this.pointerInsideIndex >= 0) {
      this.setActiveSkill(this.pointerInsideIndex);
    } else if (this.focusedIndex >= 0) {
      this.setActiveSkill(this.focusedIndex);
    } else {
      this.setActiveSkill(-1);
    }
  }

  private updatePointerTilt(index: number, event: PointerEvent): void {
    if (this.isStaticLayout) return;
    const rect = this.buttonRects[index];
    if (!rect || rect.size <= 0) return;
    const cx = rect.left + rect.size * 0.5;
    const cy = rect.top + rect.size * 0.5;
    const nx = Math.max(-1, Math.min(1, (event.clientX - cx) / (rect.size * 0.5)));
    const ny = Math.max(-1, Math.min(1, (event.clientY - cy) / (rect.size * 0.5)));
    this.tiltX = -ny * 0.16;
    this.tiltY = nx * 0.18;
    this.onInteractionChange?.();
  }

  private setActiveSkill(index: number): void {
    const prevIndex = this.activeIndex;
    const changed = prevIndex !== index;
    this.activeIndex = index;

    if (changed && prevIndex >= 0 && prevIndex < this.buttons.length) {
      this.buttons[prevIndex].removeAttribute('aria-describedby');
      delete this.buttons[prevIndex].dataset.active;
    }
    if (index >= 0 && index < this.buttons.length) {
      this.buttons[index].setAttribute('aria-describedby', this.cardEl.id);
      this.buttons[index].dataset.active = 'true';
    }

    if (index < 0 || index >= this.skills.length) {
      this.closeCard();
      if (changed) this.onInteractionChange?.();
      return;
    }

    const skill = this.skills[index];
    if (this.dotEl) {
      this.dotEl.style.setProperty('--skill-accent', skill.accentCss);
    }
    if (this.titleEl) {
      this.titleEl.textContent = skill.name;
    }
    if (this.levelEl) {
      this.levelEl.textContent = skill.level;
      this.levelEl.hidden = skill.level.length === 0;
    }
    if (this.descEl) {
      this.descEl.textContent = skill.description;
      this.descEl.hidden = skill.description.length === 0;
    }

    this.cardEl.style.setProperty('--skill-accent', skill.accentCss);
    this.openCard();
    this.positionCardNearIndex(index);
    if (changed) this.onInteractionChange?.();
  }

  private openCard(): void {
    this.cardEl.removeAttribute('data-closing');
    if (this.supportsPopover) {
      if (!this.cardEl.matches(':popover-open')) {
        try {
          (this.cardEl as HTMLElement & { showPopover(): void }).showPopover();
        } catch {
          this.cardEl.hidden = false;
        }
      }
    } else {
      this.cardEl.hidden = false;
      this.cardEl.classList.add('is-open');
    }
    this.isCardOpen = true;
  }

  private closeCard(): void {
    if (!this.isCardOpen) return;
    this.isCardOpen = false;
    this.lastLayoutKey = '';

    if (!this.supportsPopover) {
      this.cardEl.classList.remove('is-open');
      this.cardEl.hidden = true;
      return;
    }

    const hidePopoverEl = () => {
      if (this.cardEl.matches(':popover-open')) {
        try {
          (this.cardEl as HTMLElement & { hidePopover(): void }).hidePopover();
        } catch {
          this.cardEl.hidden = true;
        }
      }
    };

    if (!supportsTopLayerExit()) {
      this.cardEl.setAttribute('data-closing', '');
      const animations = this.cardEl.getAnimations({ subtree: true });
      if (animations.length > 0) {
        void Promise.race([
          Promise.allSettled(animations.map((a) => a.finished)),
          new Promise<void>((r) => window.setTimeout(r, 320)),
        ]).then(() => {
          if (!this.cardEl.hasAttribute('data-closing')) return;
          this.cardEl.removeAttribute('data-closing');
          hidePopoverEl();
        });
        return;
      }
      this.cardEl.removeAttribute('data-closing');
    }

    hidePopoverEl();
  }

  refreshActivePosition(): void {
    if (this.isCardOpen && this.activeIndex >= 0) {
      this.positionCardNearIndex(this.activeIndex);
    }
  }

  private positionCardNearIndex(index: number): void {
    let rect = this.buttonRects[index];
    if (this.isStaticLayout) {
      const btn = this.buttons[index];
      const anchorEl = btn?.querySelector<HTMLElement>('.minimal-tile-box') ?? btn;
      const domRect = anchorEl?.getBoundingClientRect();
      if (!domRect || domRect.width <= 0) return;
      rect = { left: domRect.left, top: domRect.top, size: domRect.height };
      this.buttonRects[index] = rect;
    }
    if (!rect || rect.size <= 0) return;

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cardWidth = Math.min(332, vw - 24);
    const halfCardW = cardWidth * 0.5;
    const btnEl = this.buttons[index];
    const centerRect = this.isStaticLayout && btnEl ? btnEl.getBoundingClientRect() : null;
    const cx = centerRect ? centerRect.left + centerRect.width * 0.5 : rect.left + rect.size * 0.5;
    const clampedX = Math.max(12 + halfCardW, Math.min(vw - 12 - halfCardW, cx));

    const gap = 12;
    const estHeight = this.cardEl.offsetHeight || 110;
    const preferTop = Boolean(this.skills[index]?.preferHoverTop);
    const belowTop =
      (this.isStaticLayout && centerRect ? centerRect.bottom : rect.top + rect.size) + gap;
    const fitsBelow = belowTop + estHeight <= vh - 8;
    const hasReasonableRoomBelow = belowTop + 90 <= vh;
    const aboveTop = rect.top - gap - estHeight;
    const fitsAbove = aboveTop >= 8;

    const showBelow = preferTop ? (!fitsAbove && fitsBelow) : (fitsBelow || hasReasonableRoomBelow || !fitsAbove);
    const targetTop = showBelow
      ? Math.min(vh - 8 - estHeight, belowTop)
      : Math.max(8, aboveTop);

    this.cardEl.dataset.placement = showBelow ? 'bottom' : 'top';
    this.cardEl.style.setProperty('--card-x', `${Math.round(clampedX)}px`);
    this.cardEl.style.setProperty('--card-y', `${Math.round(targetTop)}px`);
    this.cardEl.style.setProperty('--card-origin-y', showBelow ? 'top' : 'bottom');
  }
}
