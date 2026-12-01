import { PRE_DELAY_FIRST_SEC, PRE_DELAY_REPLAY_SEC } from '../config/renderConfig.ts';

export type ChoreoPhase =
  | 'preDelay'
  | 'strike1'
  | 'hold1'
  | 'retreat1'
  | 'coil1'
  | 'strike2'
  | 'hold2'
  | 'retreat2'
  | 'coil2'
  | 'breakthrough'
  | 'settled';

export interface BreakthroughMetrics {
  visibleHalfW: number;
  logoMinX: number;
}

function easeInOutQuad(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) * 0.5;
}

export class BreakthroughChoreography {
  phase: ChoreoPhase = 'settled';
  phaseTime = 0;
  delayDur = 0.5;
  x = 0;
  fromX = 0;
  toX = 0;
  shakeTimer = 99;
  shakeStrength = 0;
  shakeX = 0;
  shakeY = 0;

  private offscreenRightX(metrics: BreakthroughMetrics, margin: number): number {
    return metrics.visibleHalfW - metrics.logoMinX + margin;
  }

  private strikeEdgeX(metrics: BreakthroughMetrics, pokeIntoScreen: number): number {
    return metrics.visibleHalfW - metrics.logoMinX - pokeIntoScreen;
  }

  private triggerShake(strength: number): void {
    this.shakeTimer = 0;
    this.shakeStrength = strength;
  }

  get isAnimating(): boolean {
    return this.phase !== 'settled' || this.shakeStrength > 0.0001;
  }

  launch(metrics: BreakthroughMetrics, immediate: boolean, isReplay: boolean): void {
    if (immediate) {
      this.phase = 'settled';
      this.phaseTime = 0;
      this.x = 0;
      this.shakeTimer = 99;
      this.shakeStrength = 0;
      this.shakeX = 0;
      this.shakeY = 0;
      return;
    }

    this.phase = 'preDelay';
    this.phaseTime = 0;
    this.delayDur = isReplay ? PRE_DELAY_REPLAY_SEC : PRE_DELAY_FIRST_SEC;
    this.fromX = this.offscreenRightX(metrics, 0.32);
    this.toX = this.strikeEdgeX(metrics, 1.24);
    this.x = this.fromX;
    this.shakeTimer = 99;
    this.shakeStrength = 0;
    this.shakeX = 0;
    this.shakeY = 0;
  }

  step(dt: number, metrics: BreakthroughMetrics): void {
    if (this.shakeStrength > 0.0001) {
      this.shakeTimer += dt;
      const decay = Math.exp(-this.shakeTimer * 18.5);
      if (decay < 0.008) {
        this.shakeStrength = 0;
        this.shakeX = 0;
        this.shakeY = 0;
      } else {
        this.shakeX = this.shakeStrength * decay * Math.cos(this.shakeTimer * 82.0);
        this.shakeY = this.shakeStrength * 0.52 * decay * Math.sin(this.shakeTimer * 108.0);
      }
    }

    if (this.phase === 'settled') return;

    this.phaseTime += dt;

    switch (this.phase) {
      case 'preDelay': {
        if (this.phaseTime >= this.delayDur) {
          this.phase = 'strike1';
          this.phaseTime = 0;
        }
        break;
      }
      case 'strike1': {
        const dur = 0.075;
        const u = Math.min(1, this.phaseTime / dur);
        const p = 0.18 * u + 0.82 * Math.pow(u, 2.0);
        this.x = this.fromX + (this.toX - this.fromX) * p;
        if (u >= 1) {
          this.x = this.toX;
          this.phase = 'hold1';
          this.phaseTime = 0;
          this.triggerShake(0.085);
        }
        break;
      }
      case 'hold1': {
        if (this.phaseTime >= 0.26) {
          this.phase = 'retreat1';
          this.phaseTime = 0;
          this.fromX = this.x;
          this.toX = this.offscreenRightX(metrics, 0.45);
        }
        break;
      }
      case 'retreat1': {
        const dur = 0.20;
        const u = Math.min(1, this.phaseTime / dur);
        this.x = this.fromX + (this.toX - this.fromX) * easeInOutQuad(u);
        if (u >= 1) {
          this.x = this.toX;
          this.phase = 'coil1';
          this.phaseTime = 0;
        }
        break;
      }
      case 'coil1': {
        if (this.phaseTime >= 0.14) {
          this.phase = 'strike2';
          this.phaseTime = 0;
          this.fromX = this.x;
          this.toX = this.strikeEdgeX(metrics, 1.56);
        }
        break;
      }
      case 'strike2': {
        const dur = 0.068;
        const u = Math.min(1, this.phaseTime / dur);
        const p = 0.20 * u + 0.80 * Math.pow(u, 2.05);
        this.x = this.fromX + (this.toX - this.fromX) * p;
        if (u >= 1) {
          this.x = this.toX;
          this.phase = 'hold2';
          this.phaseTime = 0;
          this.triggerShake(0.118);
        }
        break;
      }
      case 'hold2': {
        if (this.phaseTime >= 0.28) {
          this.phase = 'retreat2';
          this.phaseTime = 0;
          this.fromX = this.x;
          this.toX = this.offscreenRightX(metrics, 0.75);
        }
        break;
      }
      case 'retreat2': {
        const dur = 0.24;
        const u = Math.min(1, this.phaseTime / dur);
        this.x = this.fromX + (this.toX - this.fromX) * easeInOutQuad(u);
        if (u >= 1) {
          this.x = this.toX;
          this.phase = 'coil2';
          this.phaseTime = 0;
        }
        break;
      }
      case 'coil2': {
        if (this.phaseTime >= 0.18) {
          this.phase = 'breakthrough';
          this.phaseTime = 0;
          this.fromX = this.x;
          this.toX = 0;
        }
        break;
      }
      case 'breakthrough': {
        const dur = 0.145;
        const u = Math.min(1, this.phaseTime / dur);
        const p = 0.16 * u + 0.84 * Math.pow(u, 2.30);
        this.x = this.fromX * (1 - p);
        if (u >= 1) {
          this.x = 0;
          this.phase = 'settled';
          this.phaseTime = 0;
          this.triggerShake(0.160);
        }
        break;
      }
    }
  }
}
