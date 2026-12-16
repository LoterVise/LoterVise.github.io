import { TEXT_REVEAL_DURATION_SEC } from '../config/renderConfig.ts';

interface CharSlot {
  el: HTMLSpanElement;
  startSec: number;
  state: 'hidden' | 'active' | 'done';
}

const CHAR_FLY_SEC = 0.28;
const FLY_OFFSET_PX = 14;
const WAVE_BASE_SPEED = 0.20;
const WAVE_PEAK_BOOST = 0.80;
const WAVE_INTEGRAL_NORM = WAVE_BASE_SPEED + (2 * WAVE_PEAK_BOOST) / Math.PI;

/** Maps time fraction [0..1] to character reveal progress under a slow -> fast -> slow sine wave. */
function waveIntegral(t: number): number {
  return (WAVE_BASE_SPEED * t + (WAVE_PEAK_BOOST / Math.PI) * (1 - Math.cos(Math.PI * t))) / WAVE_INTEGRAL_NORM;
}

/** Inverts waveIntegral to find trigger timestamp fraction for normalized character index u. */
function invertWaveTrigger(targetU: number): number {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = 0.5 * (lo + hi);
    if (waveIntegral(mid) < targetU) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return 0.5 * (lo + hi);
}

export class TextRevealController {
  private readonly root: HTMLElement;
  private readonly chars: CharSlot[] = [];
  private lastTopPct = -1;
  private allSettled = false;
  private revealed = false;

  constructor(root: HTMLElement) {
    this.root = root;
    const rawSpans: HTMLSpanElement[] = [];
    const lines = root.querySelectorAll<HTMLElement>('[data-reveal-line]');

    for (const line of lines) {
      const text = (line.textContent ?? '').trim();
      line.setAttribute('aria-label', text);
      line.textContent = '';

      const visualWrap = document.createElement('span');
      visualWrap.setAttribute('aria-hidden', 'true');

      const words = text.split(/\s+/);
      words.forEach((word, wordIdx) => {
        if (wordIdx > 0) {
          visualWrap.appendChild(document.createTextNode(' '));
        }
        const wordSpan = document.createElement('span');
        wordSpan.className = 'hero-word';
        for (const ch of word) {
          const charSpan = document.createElement('span');
          charSpan.className = 'hero-char';
          charSpan.textContent = ch;
          wordSpan.appendChild(charSpan);
          rawSpans.push(charSpan);
        }
        visualWrap.appendChild(wordSpan);
      });

      line.appendChild(visualWrap);
    }

    const total = rawSpans.length;
    const launchWindow = Math.max(0.1, TEXT_REVEAL_DURATION_SEC - CHAR_FLY_SEC);
    for (let i = 0; i < total; i++) {
      const u = total > 1 ? i / (total - 1) : 0;
      const startSec = invertWaveTrigger(u) * launchWindow;
      this.chars.push({ el: rawSpans[i], startSec, state: 'hidden' });
    }

    this.reset();
    this.root.dataset.ready = 'true';
  }

  setTopPercent(pct: number): void {
    const rounded = Number(pct.toFixed(2));
    if (rounded === this.lastTopPct) return;
    this.lastTopPct = rounded;
    this.root.style.setProperty('--text-top', `${rounded}%`);
  }

  reset(): void {
    this.allSettled = false;
    delete this.root.dataset.animating;
    if (this.revealed) {
      this.revealed = false;
      this.root.setAttribute('aria-hidden', 'true');
    } else if (!this.root.hasAttribute('aria-hidden')) {
      this.root.setAttribute('aria-hidden', 'true');
    }
    for (const slot of this.chars) {
      if (slot.state !== 'hidden') {
        slot.state = 'hidden';
      }
      slot.el.style.opacity = '0';
      slot.el.style.transform = `translate3d(0, ${FLY_OFFSET_PX}px, 0)`;
    }
  }

  update(active: boolean, elapsedSec: number, settled: boolean): void {
    if (!active && !settled) {
      if (this.revealed) this.reset();
      return;
    }

    if (!this.revealed) {
      this.revealed = true;
      this.root.setAttribute('aria-hidden', 'false');
    }

    if (settled) {
      if (this.allSettled) return;
      delete this.root.dataset.animating;
      for (const slot of this.chars) {
        if (slot.state !== 'done') {
          slot.state = 'done';
          slot.el.style.opacity = '1';
          slot.el.style.transform = 'translate3d(0, 0, 0)';
        }
      }
      this.allSettled = true;
      return;
    }

    if (this.root.dataset.animating !== 'true') {
      this.root.dataset.animating = 'true';
    }

    let remaining = 0;
    for (const slot of this.chars) {
      if (slot.state === 'done') continue;

      const rawQ = (elapsedSec - slot.startSec) / CHAR_FLY_SEC;
      if (rawQ <= 0) {
        remaining++;
        continue;
      }

      if (rawQ >= 1) {
        slot.state = 'done';
        slot.el.style.opacity = '1';
        slot.el.style.transform = 'translate3d(0, 0, 0)';
        continue;
      }

      remaining++;
      slot.state = 'active';
      const inv = 1 - rawQ;
      const flyEase = 1 - inv * inv * inv;
      const dy = (1 - flyEase) * FLY_OFFSET_PX;
      const alphaT = Math.min(1, rawQ / 0.56);
      const alpha = alphaT * alphaT * (3 - 2 * alphaT);

      slot.el.style.opacity = alpha.toFixed(3);
      slot.el.style.transform = `translate3d(0, ${dy.toFixed(2)}px, 0)`;
    }

    if (remaining === 0) {
      this.allSettled = true;
      delete this.root.dataset.animating;
    }
  }
}
