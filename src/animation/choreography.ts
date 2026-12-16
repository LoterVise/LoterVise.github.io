import {
  CENTER_PAUSE_SEC,
  LIFT_DESKTOP_SCALE,
  LIFT_DURATION_SEC,
  LIFT_MOBILE_SCALE,
  LIFT_MOBILE_VERTICAL_FRACTION,
  LIFT_VERTICAL_FRACTION,
  PRE_DELAY_FIRST_SEC,
  PRE_DELAY_REPLAY_SEC,
  SKILL_FLY_BASE_SEC,
  SKILL_FLY_MIN_SEC,
  SKILL_GAP_INITIAL_SEC,
  SKILL_GAP_MIN_SEC,
  TEXT_REVEAL_DURATION_SEC,
} from '../config/renderConfig.ts';
import { SKILL_TRAY_ASPECT } from '../geometry/skillTile.ts';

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
  | 'centerPause'
  | 'liftToTop'
  | 'textReveal'
  | 'skillsReveal'
  | 'settled';

export interface BreakthroughMetrics {
  visibleHalfW: number;
  visibleHalfH: number;
  logoMinX: number;
  aspect: number;
}

export interface SkillTilePose {
  visible: boolean;
  x: number;
  y: number;
  z: number;
  scale: number;
  rotY: number;
  rotZ: number;
  iconReveal: number;
  targetX: number;
  targetY: number;
}

export interface MainRowLayout {
  tileScale: number;
  targetY: number;
  bottomY: number;
  pitchRatio: number;
  rows: number;
  row0Count: number;
  rowGapY: number;
}

export interface StudyingLayout {
  trayY: number;
  trayZ: number;
  trayHeight: number;
  trayWidth: number;
  tileScale: number;
  tilesY: number;
  pitchRatio: number;
  headerTopY: number;
  headerBottomY: number;
}

function easeInOutQuad(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) * 0.5;
}

function easeSoftGlide(t: number): number {
  const s = 0.5 - 0.5 * Math.cos(Math.PI * t);
  return 1 - Math.pow(1 - s, 1.40);
}

function smoothstep01(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function getSkillTiming(index: number, count = 7): { startSec: number; durationSec: number } {
  const n = Math.max(1, count);
  const gapSteps = Math.max(1, n - 2);
  let startSec = 0;
  for (let k = 0; k < index; k++) {
    const t = n <= 2 ? 1 : Math.min(1, k / gapSteps);
    startSec += SKILL_GAP_INITIAL_SEC + (SKILL_GAP_MIN_SEC - SKILL_GAP_INITIAL_SEC) * t;
  }
  const durT = n <= 1 ? 0 : Math.min(1, index / (n - 1));
  const durationSec = SKILL_FLY_BASE_SEC + (SKILL_FLY_MIN_SEC - SKILL_FLY_BASE_SEC) * durT;
  return { startSec, durationSec };
}

export function getStudyingTrayTiming(mainCount: number): { startSec: number; durationSec: number } {
  if (mainCount <= 0) return { startSec: 0, durationSec: 0.48 };
  const last = getSkillTiming(mainCount - 1, mainCount);
  return { startSec: last.startSec + last.durationSec + 0.24, durationSec: 0.48 };
}

export function getStudyingSkillTiming(
  mainCount: number,
  studyIndex: number,
): { startSec: number; durationSec: number } {
  const trayStart = getStudyingTrayTiming(mainCount).startSec;
  const startSec = trayStart + 0.16 + studyIndex * 0.16;
  const durationSec = Math.max(SKILL_FLY_MIN_SEC, 0.58 - studyIndex * 0.02);
  return { startSec, durationSec };
}

export function getSkillRevealDuration(mainCount: number, studyCount = 0): number {
  let maxEnd = 0;
  for (let i = 0; i < mainCount; i++) {
    const { startSec, durationSec } = getSkillTiming(i, mainCount);
    if (startSec + durationSec > maxEnd) {
      maxEnd = startSec + durationSec;
    }
  }
  if (studyCount > 0) {
    const tray = getStudyingTrayTiming(mainCount);
    maxEnd = Math.max(maxEnd, tray.startSec + tray.durationSec);
    for (let i = 0; i < studyCount; i++) {
      const st = getStudyingSkillTiming(mainCount, i);
      if (st.startSec + st.durationSec > maxEnd) {
        maxEnd = st.startSec + st.durationSec;
      }
    }
  }
  return maxEnd;
}

export function evalMainRowLayout(
  count: number,
  metrics: BreakthroughMetrics,
  heroBottomRatio: number,
): MainRowLayout {
  const isMobileTwoRow = metrics.aspect < 1.0 && count > 4;
  const rows = isMobileTwoRow ? 2 : 1;
  const row0Count = isMobileTwoRow ? Math.ceil(count / 2) : count;
  const maxCols = isMobileTwoRow ? row0Count : count;

  const baseScale = Math.min(
    metrics.visibleHalfH * 0.255,
    metrics.visibleHalfW * (isMobileTwoRow ? 0.275 : 0.30),
  );
  const pitchRatio = 1.28;
  const spanRatio = Math.max(1, (maxCols - 1) * pitchRatio + 1);
  const maxRowW = metrics.visibleHalfW * (isMobileTwoRow ? 1.66 : 1.72);
  const tileScale = Math.min(baseScale, maxRowW / spanRatio);
  const rowGapY = isMobileTwoRow ? tileScale * 1.18 : 0;

  const clampedBottomRatio = Math.max(0.25, Math.min(0.74, heroBottomRatio));
  const textBottomWorldY = (1.0 - 2.0 * clampedBottomRatio) * metrics.visibleHalfH;
  const gapY = Math.max(0.085, tileScale * (isMobileTwoRow ? 0.26 : 0.34));
  const rawTargetY = textBottomWorldY - gapY - tileScale * 0.5;
  const minRow0Y = -metrics.visibleHalfH + tileScale * 0.62 + rowGapY;
  const targetY = Math.max(rawTargetY, minRow0Y);
  const bottomY = targetY - rowGapY - tileScale * 0.5;

  return { tileScale, targetY, bottomY, pitchRatio, rows, row0Count, rowGapY };
}

export function evalStudyingLayout(
  mainCount: number,
  metrics: BreakthroughMetrics,
  heroBottomRatio: number,
): StudyingLayout {
  const main = evalMainRowLayout(mainCount, metrics, heroBottomRatio);
  const isPortrait = metrics.aspect < 1.0;
  const pitchRatio = 1.28;
  const heightPerTile = 2.18;
  const bottomMargin = isPortrait ? metrics.visibleHalfH * 0.36 : metrics.visibleHalfH * 0.035;
  const mainBottomY = main.bottomY;
  const studyGapY = Math.max(0.11, main.tileScale * (isPortrait ? 0.34 : 0.36));
  const maxTrayHByVert = Math.max(
    0.12,
    mainBottomY - studyGapY - (-metrics.visibleHalfH + bottomMargin),
  );
  const maxTrayW = metrics.visibleHalfW * (isPortrait ? 1.06 : 1.44);
  const desiredScale = Math.min(
    metrics.visibleHalfH * 0.194,
    metrics.visibleHalfW * 0.25,
    maxTrayW / (heightPerTile * SKILL_TRAY_ASPECT),
    isPortrait ? main.tileScale * 0.76 : Infinity,
  );
  const tileScale = Math.min(desiredScale, maxTrayHByVert / heightPerTile);
  const trayHeight = heightPerTile * tileScale;
  const trayWidth = SKILL_TRAY_ASPECT * trayHeight;
  const rawTrayY = mainBottomY - studyGapY - trayHeight * 0.5;
  const trayY = Math.max(rawTrayY, -metrics.visibleHalfH + trayHeight * 0.5 + bottomMargin);
  const tilesY = trayY - trayHeight * 0.045;
  const headerTopY = trayY + trayHeight * 0.44;
  const headerBottomY = tilesY + tileScale * 0.50;

  return {
    trayY,
    trayZ: -0.20,
    trayHeight,
    trayWidth,
    tileScale,
    tilesY,
    pitchRatio,
    headerTopY,
    headerBottomY,
  };
}

interface GlidePoseParams {
  targetX: number;
  targetY: number;
  targetZ: number;
  targetScale: number;
  startX: number;
  dropRatio: number;
  maxRotY: number;
  maxRotZ: number;
  startScaleRatio: number;
  endIconReveal: number;
  localTime: number;
  durationSec: number;
}

function evalTileGlidePose(p: GlidePoseParams): SkillTilePose {
  if (p.localTime <= 0) {
    return {
      visible: false,
      x: p.startX,
      y: p.targetY + p.targetScale * p.dropRatio,
      z: p.targetZ,
      scale: p.targetScale,
      rotY: p.maxRotY,
      rotZ: p.maxRotZ,
      iconReveal: 0,
      targetX: p.targetX,
      targetY: p.targetY,
    };
  }

  const u = Math.min(1, p.localTime / p.durationSec);
  const easeOutX = 1 - Math.pow(1 - u, 2.5);
  const easeDropY = 1 - Math.pow(1 - u, 2.4);
  const easeRot = 1 - Math.pow(1 - u, 2.8);

  const x = p.startX + (p.targetX - p.startX) * easeOutX;
  const dropOffset = p.targetScale * p.dropRatio * (1 - easeDropY);
  const y = p.targetY + dropOffset;
  const scale = p.targetScale * (p.startScaleRatio + (1 - p.startScaleRatio) * easeOutX);
  const rotY = p.maxRotY * (1 - easeRot);
  const rotZ = p.maxRotZ * (1 - easeRot);
  const iconReveal = p.endIconReveal > 0 ? smoothstep01(0.08, 0.52, u) * p.endIconReveal : 0;

  return {
    visible: true,
    x,
    y,
    z: p.targetZ,
    scale,
    rotY,
    rotZ,
    iconReveal,
    targetX: p.targetX,
    targetY: p.targetY,
  };
}

export function evalSkillTilePose(
  index: number,
  count: number,
  revealTime: number,
  metrics: BreakthroughMetrics,
  heroBottomRatio: number,
): SkillTilePose {
  const { tileScale, targetY, pitchRatio, rows, row0Count, rowGapY } = evalMainRowLayout(
    count,
    metrics,
    heroBottomRatio,
  );
  let targetX: number;
  let tileTargetY = targetY;
  if (rows === 2) {
    const isRow1 = index >= row0Count;
    const rowCount = isRow1 ? count - row0Count : row0Count;
    const col = isRow1 ? index - row0Count : index;
    targetX = (col - (rowCount - 1) * 0.5) * tileScale * pitchRatio;
    if (isRow1) tileTargetY = targetY - rowGapY;
  } else {
    targetX = (index - (count - 1) * 0.5) * tileScale * pitchRatio;
  }
  const { startSec, durationSec } = getSkillTiming(index, count);

  return evalTileGlidePose({
    targetX,
    targetY: tileTargetY,
    targetZ: 0,
    targetScale: tileScale,
    startX: metrics.visibleHalfW + tileScale * 0.95,
    dropRatio: 0,
    maxRotY: -0.34,
    maxRotZ: -0.12,
    startScaleRatio: 0.88,
    endIconReveal: 1,
    localTime: revealTime - startSec,
    durationSec,
  });
}

export function evalStudyingTrayPose(
  mainCount: number,
  revealTime: number,
  metrics: BreakthroughMetrics,
  heroBottomRatio: number,
): SkillTilePose {
  const layout = evalStudyingLayout(mainCount, metrics, heroBottomRatio);
  const { startSec, durationSec } = getStudyingTrayTiming(mainCount);

  return evalTileGlidePose({
    targetX: 0,
    targetY: layout.trayY,
    targetZ: layout.trayZ,
    targetScale: layout.trayHeight,
    startX: metrics.visibleHalfW + layout.trayWidth * 0.65,
    dropRatio: 0,
    maxRotY: -0.18,
    maxRotZ: -0.04,
    startScaleRatio: 0.92,
    endIconReveal: 0,
    localTime: revealTime - startSec,
    durationSec,
  });
}

export function evalStudyingTilePose(
  studyIndex: number,
  studyCount: number,
  mainCount: number,
  revealTime: number,
  metrics: BreakthroughMetrics,
  heroBottomRatio: number,
): SkillTilePose {
  const layout = evalStudyingLayout(mainCount, metrics, heroBottomRatio);
  const targetX = (studyIndex - (studyCount - 1) * 0.5) * layout.tileScale * layout.pitchRatio;
  const { startSec, durationSec } = getStudyingSkillTiming(mainCount, studyIndex);

  return evalTileGlidePose({
    targetX,
    targetY: layout.tilesY,
    targetZ: 0,
    targetScale: layout.tileScale,
    startX: metrics.visibleHalfW + layout.tileScale * 0.95,
    dropRatio: 0,
    maxRotY: -0.34,
    maxRotZ: -0.12,
    startScaleRatio: 0.88,
    endIconReveal: 1,
    localTime: revealTime - startSec,
    durationSec,
  });
}

export function evalStudyingHeaderReveal(mainCount: number, studyCount: number, revealTime: number): number {
  if (studyCount <= 0) return 0;
  const tray = getStudyingTrayTiming(mainCount);
  const fadeStart = tray.startSec + tray.durationSec * 0.55;
  return smoothstep01(fadeStart, fadeStart + 0.24, revealTime);
}

export class BreakthroughChoreography {
  phase: ChoreoPhase = 'settled';
  phaseTime = 0;
  delayDur = 0.5;
  x = 0;
  y = 0;
  scale = 1;
  textRevealTime = 0;
  skillRevealTime = 0;
  skillCount = 0;
  studyCount = 0;
  simplifiedMode = false;
  fromX = 0;
  toX = 0;
  private fromY = 0;
  private liftFromY = 0;
  private liftFromScale = 1;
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
    if (this.simplifiedMode) return;
    this.shakeTimer = 0;
    this.shakeStrength = strength;
  }

  computeLiftTarget(metrics: BreakthroughMetrics): { y: number; scale: number } {
    const isDesktop = metrics.aspect >= 1.0;
    return {
      y: metrics.visibleHalfH * (isDesktop ? LIFT_VERTICAL_FRACTION : LIFT_MOBILE_VERTICAL_FRACTION),
      scale: isDesktop ? LIFT_DESKTOP_SCALE : LIFT_MOBILE_SCALE,
    };
  }

  get isAnimating(): boolean {
    return this.phase !== 'settled' || this.shakeStrength > 0.0001;
  }

  setSkillCount(mainCount: number, studyCount = 0): void {
    this.skillCount = Math.max(0, Math.floor(mainCount));
    this.studyCount = Math.max(0, Math.floor(studyCount));
  }

  setSimplifiedMode(enabled: boolean): void {
    this.simplifiedMode = enabled;
  }

  evalSkillPose(
    index: number,
    metrics: BreakthroughMetrics,
    heroBottomRatio: number,
  ): SkillTilePose {
    return evalSkillTilePose(index, this.skillCount, this.skillRevealTime, metrics, heroBottomRatio);
  }

  evalStudyingLayout(metrics: BreakthroughMetrics, heroBottomRatio: number): StudyingLayout {
    return evalStudyingLayout(this.skillCount, metrics, heroBottomRatio);
  }

  evalStudyingTrayPose(metrics: BreakthroughMetrics, heroBottomRatio: number): SkillTilePose {
    return evalStudyingTrayPose(this.skillCount, this.skillRevealTime, metrics, heroBottomRatio);
  }

  evalStudyingSkillPose(
    index: number,
    metrics: BreakthroughMetrics,
    heroBottomRatio: number,
  ): SkillTilePose {
    return evalStudyingTilePose(
      index,
      this.studyCount,
      this.skillCount,
      this.skillRevealTime,
      metrics,
      heroBottomRatio,
    );
  }

  get studyingHeaderReveal(): number {
    return evalStudyingHeaderReveal(this.skillCount, this.studyCount, this.skillRevealTime);
  }

  launch(metrics: BreakthroughMetrics, immediate: boolean, isReplay: boolean): void {
    if (immediate) {
      const target = this.computeLiftTarget(metrics);
      this.phase = 'settled';
      this.phaseTime = 0;
      this.x = 0;
      this.y = target.y;
      this.scale = target.scale;
      this.textRevealTime = TEXT_REVEAL_DURATION_SEC;
      this.skillRevealTime = getSkillRevealDuration(this.skillCount, this.studyCount);
      this.shakeTimer = 99;
      this.shakeStrength = 0;
      this.shakeX = 0;
      this.shakeY = 0;
      return;
    }

    if (this.simplifiedMode) {
      const target = this.computeLiftTarget(metrics);
      this.phase = 'textReveal';
      this.phaseTime = 0;
      this.x = 0;
      this.y = target.y;
      this.scale = target.scale;
      this.textRevealTime = 0;
      this.skillRevealTime = getSkillRevealDuration(this.skillCount, this.studyCount);
      this.shakeTimer = 99;
      this.shakeStrength = 0;
      this.shakeX = 0;
      this.shakeY = 0;
      return;
    }

    this.phase = 'preDelay';
    this.phaseTime = 0;
    this.delayDur = isReplay ? PRE_DELAY_REPLAY_SEC : PRE_DELAY_FIRST_SEC;
    if (metrics.aspect < 1.0) {
      this.fromX = 0;
      this.toX = 0;
      this.x = 0;
      this.fromY = -(metrics.visibleHalfH + 1.2);
      this.y = this.fromY;
    } else {
      this.fromX = this.offscreenRightX(metrics, 0.32);
      this.toX = this.strikeEdgeX(metrics, 1.24);
      this.x = this.fromX;
      this.fromY = 0;
      this.y = 0;
    }
    this.scale = 1;
    this.textRevealTime = 0;
    this.skillRevealTime = 0;
    this.liftFromY = 0;
    this.liftFromScale = 1;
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
        const yFactor = metrics.aspect < 1.0 ? 1.05 : 0.52;
        this.shakeX = this.shakeStrength * decay * Math.cos(this.shakeTimer * 82.0);
        this.shakeY = this.shakeStrength * yFactor * decay * Math.sin(this.shakeTimer * 108.0);
      }
    }

    if (this.phase === 'settled') {
      const target = this.computeLiftTarget(metrics);
      this.y = target.y;
      this.scale = target.scale;
      this.textRevealTime = TEXT_REVEAL_DURATION_SEC;
      this.skillRevealTime = getSkillRevealDuration(this.skillCount, this.studyCount);
      return;
    }

    this.phaseTime += dt;

    switch (this.phase) {
      case 'preDelay': {
        if (this.phaseTime >= this.delayDur) {
          this.phase = metrics.aspect < 1.0 ? 'breakthrough' : 'strike1';
          this.phaseTime = 0;
          if (metrics.aspect < 1.0) {
            this.fromX = 0;
            this.toX = 0;
            this.x = 0;
            this.fromY = -(metrics.visibleHalfH + 1.2);
            this.y = this.fromY;
          }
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
        this.y = this.fromY * (1 - p);
        if (u >= 1) {
          this.x = 0;
          this.y = 0;
          this.scale = 1;
          this.textRevealTime = 0;
          this.phase = 'centerPause';
          this.phaseTime = 0;
          this.triggerShake(metrics.aspect < 1.0 ? 0.28 : 0.160);
        }
        break;
      }
      case 'centerPause': {
        this.y = 0;
        this.scale = 1;
        this.textRevealTime = 0;
        if (this.phaseTime >= CENTER_PAUSE_SEC) {
          this.phase = 'liftToTop';
          this.phaseTime = 0;
          this.liftFromY = 0;
          this.liftFromScale = 1;
        }
        break;
      }
      case 'liftToTop': {
        const u = Math.min(1, this.phaseTime / LIFT_DURATION_SEC);
        const glide = easeSoftGlide(u);
        const target = this.computeLiftTarget(metrics);
        this.y = this.liftFromY + (target.y - this.liftFromY) * glide;
        this.scale = this.liftFromScale + (target.scale - this.liftFromScale) * glide;
        this.textRevealTime = 0;
        if (u >= 1) {
          this.y = target.y;
          this.scale = target.scale;
          this.phase = 'textReveal';
          this.phaseTime = 0;
          this.textRevealTime = 0;
        }
        break;
      }
      case 'textReveal': {
        const target = this.computeLiftTarget(metrics);
        this.y = target.y;
        this.scale = target.scale;
        this.textRevealTime = Math.min(TEXT_REVEAL_DURATION_SEC, this.phaseTime);
        if (this.phaseTime >= TEXT_REVEAL_DURATION_SEC) {
          this.textRevealTime = TEXT_REVEAL_DURATION_SEC;
          this.phaseTime = 0;
          if (this.simplifiedMode) {
            this.phase = 'settled';
            this.skillRevealTime = getSkillRevealDuration(this.skillCount, this.studyCount);
          } else if (this.skillCount > 0 || this.studyCount > 0) {
            this.phase = 'skillsReveal';
            this.skillRevealTime = 0;
          } else {
            this.phase = 'settled';
            this.skillRevealTime = 0;
          }
        }
        break;
      }
      case 'skillsReveal': {
        const target = this.computeLiftTarget(metrics);
        this.y = target.y;
        this.scale = target.scale;
        this.textRevealTime = TEXT_REVEAL_DURATION_SEC;
        const totalDur = getSkillRevealDuration(this.skillCount, this.studyCount);
        this.skillRevealTime = Math.min(totalDur, this.phaseTime);
        if (this.phaseTime >= totalDur) {
          this.skillRevealTime = totalDur;
          this.phase = 'settled';
          this.phaseTime = 0;
        }
        break;
      }
    }
  }
}
