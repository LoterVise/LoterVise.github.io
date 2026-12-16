import './style.css';

import { BreakthroughChoreography } from './animation/choreography.ts';
import { CameraController } from './camera/camera.ts';
import { LOCKED_PITCH, MAX_DPR } from './config/renderConfig.ts';
import { loadSkills, loadStudyingSkills } from './data/skills.ts';
import { buildLogoGeometry } from './geometry/ltsLogo.ts';
import { buildSkillTileGeometry, buildSkillTrayGeometry } from './geometry/skillTile.ts';
import {
  createWebGPURenderer,
  SKILL_INSTANCE_FLOATS,
  type LogoRenderer,
  type SceneFrameState,
  type SkillRenderResources,
} from './renderer.ts';
import { mountMinimalPage, type MinimalFallbackReason } from './ui/minimalPage.ts';
import { buildSkillIconAtlas } from './ui/skillAtlas.ts';
import { SkillOverlayController } from './ui/skillOverlay.ts';
import { TextRevealController } from './ui/textReveal.ts';

function showFallbackError(message: string): void {
  const fallback = document.querySelector<HTMLElement>('#gpu-fallback');
  if (!fallback) return;
  fallback.textContent = message;
  fallback.hidden = false;
}

function computeCanvasPixelsFromRect(
  canvas: HTMLCanvasElement,
  maxDpr = MAX_DPR,
): { width: number; height: number } {
  const rect = canvas.getBoundingClientRect();
  const cssW = rect.width > 0 ? rect.width : window.innerWidth;
  const cssH = rect.height > 0 ? rect.height : window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
  return {
    width: Math.max(0, Math.floor(cssW * dpr)),
    height: Math.max(0, Math.floor(cssH * dpr)),
  };
}

const FPS_LOW_THRESHOLD = 17;
const FPS_WINDOW_MS = 1000;
const FPS_CONSECUTIVE_BAD_WINDOWS = 3;
const FPS_WARMUP_MS = 1500;
const FPS_MAX_FRAME_DELTA_MS = 250;
const TRAY_SIGMA: readonly [number, number, number] = [0.04, 0.04, 0.06];
const TRAY_RIM_TINT: readonly [number, number, number] = [0.85, 0.92, 1.05];

async function init(): Promise<void> {
  const canvasEl = document.querySelector<HTMLCanvasElement>('#gpu-canvas');
  if (!canvasEl) return;
  const canvas = canvasEl;

  const mainSkills = loadSkills();
  const studyingSkills = loadStudyingSkills();
  const allSkills = [...mainSkills, ...studyingSkills];

  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const heroTextEl = document.querySelector<HTMLElement>('#hero-text');
  const cornerWidgetsEl = document.querySelector<HTMLElement>('#corner-widgets');
  const studyingHeaderEl = document.querySelector<HTMLElement>('#studying-header');
  const hitLayerEl = document.querySelector<HTMLElement>('#skill-hit-layer');
  const hovercardEl = document.querySelector<HTMLElement>('#skill-hovercard');
  const minimalPageEl = document.querySelector<HTMLElement>('#minimal-page');

  let requestRenderLoopRef: (() => void) | null = null;
  const skillOverlay =
    hitLayerEl && hovercardEl && allSkills.length > 0
      ? new SkillOverlayController(hitLayerEl, hovercardEl, allSkills, () => {
          if (reducedMotionQuery.matches) {
            requestRenderLoopRef?.();
          }
        })
      : null;

  let tornDown = false;
  let minimalMode = false;
  let cleanupWebGpuListeners: (() => void) | null = null;

  const onMinimalResize = (): void => {
    skillOverlay?.refreshActivePosition();
  };

  function enterMinimalMode(reason: MinimalFallbackReason = 'unsupported'): void {
    if (minimalMode || tornDown) return;
    minimalMode = true;
    cleanupWebGpuListeners?.();
    cleanupWebGpuListeners = null;

    document.documentElement.classList.add('is-minimal');
    canvas.hidden = true;
    if (heroTextEl) heroTextEl.hidden = true;
    if (cornerWidgetsEl) cornerWidgetsEl.hidden = true;
    if (studyingHeaderEl) studyingHeaderEl.hidden = true;
    if (hitLayerEl) hitLayerEl.hidden = true;

    if (minimalPageEl) {
      mountMinimalPage(minimalPageEl, mainSkills, studyingSkills, skillOverlay, reason);
      window.addEventListener('resize', onMinimalResize);
    } else {
      showFallbackError('WebGPU недоступний у цьому браузері.');
    }
  }

  function registerMinimalPageHide(): void {
    const onMinimalPageHide = (event: PageTransitionEvent): void => {
      if (event.persisted) return;
      tornDown = true;
      window.removeEventListener('resize', onMinimalResize);
      window.removeEventListener('pagehide', onMinimalPageHide);
      skillOverlay?.dispose();
    };
    window.addEventListener('pagehide', onMinimalPageHide);
  }

  if (!('gpu' in navigator)) {
    enterMinimalMode('unsupported');
    registerMinimalPageHide();
    return;
  }

  // Start async SVG decoding/rasterization in parallel with synchronous 3D mesh generation
  const skillAtlasPromise = allSkills.length > 0 ? buildSkillIconAtlas(allSkills) : Promise.resolve(null);
  const logoGeo = buildLogoGeometry();
  const logoHalfW = (logoGeo.bounds.maxX - logoGeo.bounds.minX) * 0.5;
  const logoHalfH = (logoGeo.bounds.maxY - logoGeo.bounds.minY) * 0.5;
  const logoMinX = logoGeo.bounds.minX;

  const tileGeo = buildSkillTileGeometry();
  const trayGeo = studyingSkills.length > 0 ? buildSkillTrayGeometry() : undefined;
  const skillAtlas = await skillAtlasPromise;
  const skillResources: SkillRenderResources | undefined =
    skillAtlas && skillAtlas.layerCount > 0 ? { tileGeo, trayGeo, atlas: skillAtlas } : undefined;
  const skillInstances =
    skillResources && allSkills.length > 0
      ? new Float32Array(allSkills.length * SKILL_INSTANCE_FLOATS)
      : undefined;
  const trayInstance =
    skillResources?.trayGeo && studyingSkills.length > 0
      ? new Float32Array(SKILL_INSTANCE_FLOATS)
      : undefined;
  const skillHoverValues = new Float32Array(allSkills.length);
  const skillTiltX = new Float32Array(allSkills.length);
  const skillTiltY = new Float32Array(allSkills.length);

  const camera = new CameraController(logoHalfW, logoHalfH);
  const choreo = new BreakthroughChoreography();
  choreo.setSkillCount(mainSkills.length, studyingSkills.length);

  let effectiveMaxDpr = MAX_DPR;
  const initialSize = computeCanvasPixelsFromRect(canvas, effectiveMaxDpr);
  let pendingWidth = initialSize.width;
  let pendingHeight = initialSize.height;
  if (pendingWidth > 0 && pendingHeight > 0) {
    canvas.width = pendingWidth;
    canvas.height = pendingHeight;
    camera.updateMetrics(pendingWidth, pendingHeight);
  }

  let currentRenderer: LogoRenderer | null = null;
  let recoveryInProgress = false;
  let webgpuRetryUsed = false;
  let rafId = 0;
  let lastTime = 0;
  let elapsedTime = 0;
  let isSkipped = false;
  let fpsWindowMs = 0;
  let fpsWindowFrames = 0;
  let fpsBadWindows = 0;
  let fpsCooldownUntil = 0;

  function resetFpsMonitor(now = 0): void {
    fpsWindowMs = 0;
    fpsWindowFrames = 0;
    fpsBadWindows = 0;
    fpsCooldownUntil = now > 0 ? now + FPS_WARMUP_MS : 0;
  }

  function stopRenderLoop(): void {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    resetFpsMonitor();
  }

  function requestRenderLoop(): void {
    if (
      tornDown ||
      minimalMode ||
      document.hidden ||
      isSkipped ||
      recoveryInProgress ||
      !currentRenderer
    ) {
      return;
    }
    if (pendingWidth <= 0 || pendingHeight <= 0) return;
    if (!rafId) {
      lastTime = 0;
      rafId = requestAnimationFrame(renderFrame);
    }
  }
  requestRenderLoopRef = requestRenderLoop;

  let canvasListenersAttached = false;

  const onContentVisibilityChange = (event: Event): void => {
    const cvEvent = event as Event & { skipped?: boolean };
    isSkipped = Boolean(cvEvent.skipped);
    if (isSkipped) {
      stopRenderLoop();
    } else {
      requestRenderLoop();
    }
  };

  function bindCanvasListeners(target: HTMLCanvasElement): void {
    if (canvasListenersAttached) return;
    target.addEventListener('contentvisibilityautostatechange', onContentVisibilityChange);
    canvasListenersAttached = true;
  }

  function unbindCanvasListeners(target: HTMLCanvasElement): void {
    if (!canvasListenersAttached) return;
    target.removeEventListener('contentvisibilityautostatechange', onContentVisibilityChange);
    canvasListenersAttached = false;
  }

  async function handleWebGPUDeviceLost(_reason: string): Promise<void> {
    if (tornDown || minimalMode || recoveryInProgress) return;
    recoveryInProgress = true;
    stopRenderLoop();
    currentRenderer = null;

    if (!webgpuRetryUsed) {
      webgpuRetryUsed = true;
      const retryResult = await createWebGPURenderer(
        canvas,
        logoGeo,
        handleWebGPUDeviceLost,
        skillResources,
      );
      if (tornDown) {
        retryResult.renderer?.dispose();
        recoveryInProgress = false;
        return;
      }
      if (retryResult.renderer) {
        currentRenderer = retryResult.renderer;
        if (pendingWidth > 0 && pendingHeight > 0) {
          currentRenderer.resize(pendingWidth, pendingHeight);
        }
        recoveryInProgress = false;
        requestRenderLoop();
        return;
      }
    }

    recoveryInProgress = false;
    enterMinimalMode('lost');
  }

  const webgpuResult = await createWebGPURenderer(
    canvas,
    logoGeo,
    handleWebGPUDeviceLost,
    skillResources,
  );
  if (tornDown) {
    webgpuResult.renderer?.dispose();
    return;
  }

  if (!webgpuResult.renderer) {
    enterMinimalMode('unsupported');
    registerMinimalPageHide();
    return;
  }

  currentRenderer = webgpuResult.renderer;
  const textReveal = heroTextEl ? new TextRevealController(heroTextEl) : null;
  let lastDockVisible = false;
  let settledTime = 0;
  let lastStudyingVisible = false;
  let lastStudyingHeaderKey = '';
  let lastTextPhase = '';
  let skillLayoutSynced = false;
  let heroBottomRatio = 0.50;

  const measureHeroBottomRatio = (): void => {
    if (!heroTextEl || window.innerHeight <= 0) return;
    const rect = heroTextEl.getBoundingClientRect();
    if (rect.height > 0) {
      heroBottomRatio = rect.bottom / window.innerHeight;
    }
  };

  const choreoMetrics = {
    visibleHalfW: camera.visibleHalfW,
    visibleHalfH: camera.visibleHalfH,
    logoMinX,
    aspect: camera.aspect,
  };

  const getChoreoMetrics = () => {
    choreoMetrics.visibleHalfW = camera.visibleHalfW;
    choreoMetrics.visibleHalfH = camera.visibleHalfH;
    choreoMetrics.aspect = camera.aspect;
    return choreoMetrics;
  };

  const writeGlassInstance = (
    outBuf: Float32Array,
    base: number,
    x: number,
    y: number,
    z: number,
    scale: number,
    rotX: number,
    rotY: number,
    rotZ: number,
    sigma: readonly [number, number, number],
    layerIdx: number,
    rimTint: readonly [number, number, number],
    rimBoost: number,
    iconReveal: number,
  ): void => {
    camera.writeTileMatrices(x, y, z, scale, rotX, rotY, rotZ, outBuf, base, base + 16);
    outBuf[base + 32] = sigma[0];
    outBuf[base + 33] = sigma[1];
    outBuf[base + 34] = sigma[2];
    outBuf[base + 35] = layerIdx;
    outBuf[base + 36] = rimTint[0] * rimBoost;
    outBuf[base + 37] = rimTint[1] * rimBoost;
    outBuf[base + 38] = rimTint[2] * rimBoost;
    outBuf[base + 39] = iconReveal;
  };

  const frameState: SceneFrameState = {
    width: pendingWidth,
    height: pendingHeight,
    mvpMat: camera.mvpMat,
    modelMat: camera.modelMat,
    cameraX: 0,
    cameraY: 0,
    cameraZ: camera.cameraZ,
    elapsedTime: 0,
    shakeNdcX: 0,
    shakeNdcY: 0,
    skillInstances,
    skillCount: 0,
    trayInstance: undefined,
  };

  function syncTextOverlay(force = false): void {
    if (!textReveal) return;
    if (!force && choreo.phase !== 'textReveal' && lastTextPhase === choreo.phase) {
      return;
    }
    lastTextPhase = choreo.phase;
    const target = choreo.computeLiftTarget(getChoreoMetrics());
    textReveal.setTopPercent(camera.getLogoBottomViewportPercent(target.y, target.scale));
    textReveal.update(
      choreo.phase === 'textReveal',
      choreo.textRevealTime,
      choreo.phase === 'skillsReveal' || choreo.phase === 'settled',
    );
  }

  function syncCornerDock(): void {
    if (!cornerWidgetsEl) return;
    const visible =
      choreo.phase === 'settled' && (reducedMotionQuery.matches || settledTime >= 0.28);
    if (visible === lastDockVisible) return;
    lastDockVisible = visible;
    cornerWidgetsEl.dataset.visible = visible ? 'true' : 'false';
  }

  function syncStudyingHeader(force = false): void {
    if (!studyingHeaderEl || studyingSkills.length === 0) return;
    if (!force && choreo.phase === 'settled' && lastStudyingVisible) return;
    const visible =
      choreo.phase === 'settled' ||
      (choreo.phase === 'skillsReveal' && choreo.studyingHeaderReveal >= 0.45);
    if (visible) {
      const layout = choreo.evalStudyingLayout(getChoreoMetrics(), heroBottomRatio);
      const cssW = window.innerWidth || pendingWidth;
      const cssH = window.innerHeight || pendingHeight;
      const persp = camera.cameraZ / Math.max(0.001, camera.cameraZ - layout.trayZ);
      const headerTopScreenY = layout.headerTopY * persp;
      const tileTopScreenY = layout.headerBottomY;
      const bandCenterY = headerTopScreenY * 0.58 + tileTopScreenY * 0.42;
      const bandRect = camera.projectWorldRectToCss(0, bandCenterY, layout.trayWidth * persp, cssW, cssH);
      const cx = Math.round(bandRect.left + bandRect.size * 0.5);
      const cy = Math.round(bandRect.top + bandRect.size * 0.5);
      const cw = Math.round(bandRect.size);
      const key = `${cx}:${cy}:${cw}`;
      if (key !== lastStudyingHeaderKey) {
        lastStudyingHeaderKey = key;
        studyingHeaderEl.style.setProperty('--studying-x', `${cx}px`);
        studyingHeaderEl.style.setProperty('--studying-y', `${cy}px`);
        studyingHeaderEl.style.setProperty('--studying-w', `${cw}px`);
      }
    }
    if (visible !== lastStudyingVisible) {
      lastStudyingVisible = visible;
      studyingHeaderEl.dataset.visible = visible ? 'true' : 'false';
    }
  }

  choreo.launch(getChoreoMetrics(), reducedMotionQuery.matches, false);
  syncTextOverlay();
  syncCornerDock();
  measureHeroBottomRatio();
  syncStudyingHeader();

  function applyPendingResize(nextW: number, nextH: number): void {
    const w = Math.max(0, Math.floor(nextW));
    const h = Math.max(0, Math.floor(nextH));
    if (w === pendingWidth && h === pendingHeight) {
      if (w <= 0 || h <= 0) {
        stopRenderLoop();
      } else {
        requestRenderLoop();
      }
      return;
    }
    pendingWidth = w;
    pendingHeight = h;

    if (w <= 0 || h <= 0) {
      stopRenderLoop();
      return;
    }

    camera.updateMetrics(w, h);
    skillLayoutSynced = false;
    syncTextOverlay(true);
    measureHeroBottomRatio();
    syncStudyingHeader(true);
    currentRenderer?.resize(w, h);
    requestRenderLoop();
  }

  function renderFrame(now: number): void {
    rafId = 0;
    if (
      tornDown ||
      minimalMode ||
      document.hidden ||
      isSkipped ||
      recoveryInProgress ||
      !currentRenderer
    ) {
      return;
    }
    if (pendingWidth <= 0 || pendingHeight <= 0) return;

    if (canvas.width !== pendingWidth) canvas.width = pendingWidth;
    if (canvas.height !== pendingHeight) canvas.height = pendingHeight;

    if (lastTime === 0) lastTime = now;
    const frameDeltaMs = now - lastTime;
    const rawDt = Math.min(0.033, Math.max(0.001, frameDeltaMs * 0.001));
    lastTime = now;

    const reduceMotion = reducedMotionQuery.matches;
    if (!reduceMotion && frameDeltaMs > 0) {
      if (fpsCooldownUntil === 0) {
        fpsCooldownUntil = now + FPS_WARMUP_MS;
      } else if (now >= fpsCooldownUntil && frameDeltaMs <= FPS_MAX_FRAME_DELTA_MS) {
        fpsWindowMs += frameDeltaMs;
        fpsWindowFrames += 1;
        if (fpsWindowMs >= FPS_WINDOW_MS) {
          const avgFps = (fpsWindowFrames * 1000) / fpsWindowMs;
          fpsWindowMs = 0;
          fpsWindowFrames = 0;
          if (avgFps < FPS_LOW_THRESHOLD) {
            fpsBadWindows += 1;
            if (fpsBadWindows >= FPS_CONSECUTIVE_BAD_WINDOWS) {
              const deviceDpr = window.devicePixelRatio || 1;
              if (effectiveMaxDpr > 1 && deviceDpr > 1) {
                effectiveMaxDpr = 1;
                resetFpsMonitor(now);
                const nextSize = computeCanvasPixelsFromRect(canvas, effectiveMaxDpr);
                applyPendingResize(nextSize.width, nextSize.height);
                if (canvas.width !== pendingWidth) canvas.width = pendingWidth;
                if (canvas.height !== pendingHeight) canvas.height = pendingHeight;
              } else {
                enterMinimalMode('performance');
                return;
              }
            }
          } else {
            fpsBadWindows = 0;
          }
        }
      }
    }
    if (!reduceMotion) {
      elapsedTime += rawDt;
    } else if (elapsedTime === 0) {
      elapsedTime = 2.6;
    }

    const metrics = getChoreoMetrics();
    camera.updateMetrics(pendingWidth, pendingHeight);
    choreo.step(rawDt, metrics);
    if (choreo.phase === 'settled') {
      settledTime += rawDt;
    } else {
      settledTime = 0;
    }
    camera.updateMatrices(
      pendingWidth,
      pendingHeight,
      choreo.x,
      choreo.y,
      choreo.scale,
      choreo.shakeX,
      choreo.shakeY,
    );
    syncTextOverlay();
    syncCornerDock();
    syncStudyingHeader();

    let activeSkillCount = 0;
    let hasActiveTray = false;
    const isSkillsSettled = choreo.phase === 'settled';
    skillOverlay?.setEnabled(isSkillsSettled);

    const shouldPopulateSkills =
      skillInstances &&
      allSkills.length > 0 &&
      (choreo.phase === 'skillsReveal' || isSkillsSettled);

    if (shouldPopulateSkills) {
      if (trayInstance && studyingSkills.length > 0) {
        const trayPose = choreo.evalStudyingTrayPose(metrics, heroBottomRatio);
        if (trayPose.visible) {
          writeGlassInstance(
            trayInstance,
            0,
            trayPose.x,
            trayPose.y,
            trayPose.z,
            trayPose.scale,
            LOCKED_PITCH,
            trayPose.rotY,
            trayPose.rotZ,
            TRAY_SIGMA,
            0,
            TRAY_RIM_TINT,
            1.0,
            0,
          );
          hasActiveTray = true;
        }
      }

      const hoverSnap = skillOverlay?.getSnapshot();
      const hoverActiveIdx = isSkillsSettled ? (hoverSnap?.activeIndex ?? -1) : -1;
      const snapHover = reduceMotion;
      const springAlpha = snapHover ? 1 : 1 - Math.exp(-rawDt * 14);
      const tiltAlpha = snapHover ? 1 : 1 - Math.exp(-rawDt * 16);
      const needSyncButtons = isSkillsSettled && !skillLayoutSynced && Boolean(skillOverlay);
      const cssW = needSyncButtons ? window.innerWidth || pendingWidth : 0;
      const cssH = needSyncButtons ? window.innerHeight || pendingHeight : 0;

      for (let i = 0; i < allSkills.length; i++) {
        const pose =
          i < mainSkills.length
            ? choreo.evalSkillPose(i, metrics, heroBottomRatio)
            : choreo.evalStudyingSkillPose(i - mainSkills.length, metrics, heroBottomRatio);
        if (!pose.visible) continue;

        const isHovered = i === hoverActiveIdx;
        const targetH = isHovered ? 1 : 0;
        skillHoverValues[i] += (targetH - skillHoverValues[i]) * springAlpha;
        if (skillHoverValues[i] < 0.001) skillHoverValues[i] = 0;
        const h = skillHoverValues[i];

        const tgtTiltX = isHovered && !snapHover ? (hoverSnap?.tiltX ?? 0) : 0;
        const tgtTiltY = isHovered && !snapHover ? (hoverSnap?.tiltY ?? 0) : 0;
        skillTiltX[i] += (tgtTiltX - skillTiltX[i]) * tiltAlpha;
        skillTiltY[i] += (tgtTiltY - skillTiltY[i]) * tiltAlpha;

        const hoverLift = snapHover ? 0 : h;
        const renderScale = pose.scale * (1 + 0.085 * hoverLift);
        const renderZ = pose.z + 0.09 * hoverLift;
        const renderRotX = LOCKED_PITCH + skillTiltX[i] * hoverLift;
        const renderRotY = pose.rotY + skillTiltY[i] * hoverLift;
        const rimBoost = 1.0 + 0.48 * h;

        const skill = allSkills[i];
        writeGlassInstance(
          skillInstances,
          activeSkillCount * SKILL_INSTANCE_FLOATS,
          pose.x,
          pose.y,
          renderZ,
          renderScale,
          renderRotX,
          renderRotY,
          pose.rotZ,
          skill.sigma,
          i,
          skill.rimTint,
          rimBoost,
          pose.iconReveal,
        );
        activeSkillCount++;

        if (needSyncButtons) {
          skillOverlay!.updateButtonRect(
            i,
            camera.projectWorldRectToCss(pose.targetX, pose.targetY, pose.scale, cssW, cssH),
          );
        }
      }
      if (needSyncButtons) {
        skillOverlay!.syncLayoutBatchComplete();
        skillLayoutSynced = true;
      }
    }

    frameState.width = pendingWidth;
    frameState.height = pendingHeight;
    frameState.cameraX = choreo.shakeX;
    frameState.cameraY = choreo.shakeY;
    frameState.cameraZ = camera.cameraZ;
    frameState.elapsedTime = reduceMotion ? 2.6 : elapsedTime;
    frameState.shakeNdcX = -choreo.shakeX / Math.max(0.001, camera.visibleHalfW);
    frameState.shakeNdcY = -choreo.shakeY / Math.max(0.001, camera.visibleHalfH);
    frameState.skillCount = activeSkillCount;
    frameState.trayInstance = hasActiveTray ? trayInstance : undefined;
    currentRenderer.render(frameState);

    if (!reduceMotion || choreo.isAnimating) {
      rafId = requestAnimationFrame(renderFrame);
    }
  }

  const resizeObserver = new ResizeObserver((entries) => {
    const entry = entries[entries.length - 1];
    if (!entry) return;

    const rawDpr = window.devicePixelRatio || 1;
    const clampedDpr = Math.min(rawDpr, effectiveMaxDpr);

    let nextW: number;
    let nextH: number;
    if (entry.devicePixelContentBoxSize && entry.devicePixelContentBoxSize.length > 0 && rawDpr <= effectiveMaxDpr) {
      nextW = entry.devicePixelContentBoxSize[0].inlineSize;
      nextH = entry.devicePixelContentBoxSize[0].blockSize;
    } else {
      const box = entry.contentBoxSize?.[0];
      const cssW = box ? box.inlineSize : entry.contentRect.width;
      const cssH = box ? box.blockSize : entry.contentRect.height;
      nextW = cssW * clampedDpr;
      nextH = cssH * clampedDpr;
    }

    applyPendingResize(nextW, nextH);
  });

  try {
    resizeObserver.observe(canvas, { box: 'device-pixel-content-box' });
  } catch {
    resizeObserver.observe(canvas);
  }

  const heroObserver = heroTextEl
    ? new ResizeObserver(() => {
        skillLayoutSynced = false;
        measureHeroBottomRatio();
        syncStudyingHeader(true);
        if (reducedMotionQuery.matches) {
          requestRenderLoop();
        }
      })
    : null;
  if (heroObserver && heroTextEl) {
    heroObserver.observe(heroTextEl);
  }

  let dprMediaQuery: MediaQueryList | null = null;
  const onDprChange = (): void => {
    bindDprWatcher();
    const size = computeCanvasPixelsFromRect(canvas, effectiveMaxDpr);
    applyPendingResize(size.width, size.height);
  };
  function bindDprWatcher(): void {
    if (dprMediaQuery) {
      dprMediaQuery.removeEventListener('change', onDprChange);
    }
    dprMediaQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    dprMediaQuery.addEventListener('change', onDprChange);
  }
  bindDprWatcher();

  const triggerReplay = (): void => {
    if (minimalMode) return;
    textReveal?.reset();
    skillOverlay?.reset();
    skillHoverValues.fill(0);
    skillTiltX.fill(0);
    skillTiltY.fill(0);
    lastStudyingVisible = false;
    lastStudyingHeaderKey = '';
    lastTextPhase = '';
    skillLayoutSynced = false;
    settledTime = 0;
    choreo.launch(getChoreoMetrics(), reducedMotionQuery.matches, true);
    syncTextOverlay(true);
    syncCornerDock();
    measureHeroBottomRatio();
    syncStudyingHeader(true);
    requestRenderLoop();
  };

  bindCanvasListeners(canvas);

  const onWindowKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'r' || event.key === 'R') {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      triggerReplay();
    }
  };
  window.addEventListener('keydown', onWindowKeyDown);

  const onVisibilityChange = (): void => {
    if (document.hidden) {
      stopRenderLoop();
    } else {
      requestRenderLoop();
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  const onReducedMotionChange = (): void => {
    if (reducedMotionQuery.matches && choreo.isAnimating) {
      choreo.launch(getChoreoMetrics(), true, false);
      syncTextOverlay();
      syncCornerDock();
      syncStudyingHeader();
    }
    requestRenderLoop();
  };
  reducedMotionQuery.addEventListener('change', onReducedMotionChange);

  cleanupWebGpuListeners = () => {
    stopRenderLoop();
    resizeObserver.disconnect();
    heroObserver?.disconnect();
    if (dprMediaQuery) {
      dprMediaQuery.removeEventListener('change', onDprChange);
      dprMediaQuery = null;
    }
    unbindCanvasListeners(canvas);
    window.removeEventListener('keydown', onWindowKeyDown);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    reducedMotionQuery.removeEventListener('change', onReducedMotionChange);
    textReveal?.reset();
    currentRenderer?.dispose();
    currentRenderer = null;
  };

  const onPageHide = (event: PageTransitionEvent): void => {
    if (event.persisted) return;
    tornDown = true;
    cleanupWebGpuListeners?.();
    cleanupWebGpuListeners = null;
    window.removeEventListener('resize', onMinimalResize);
    window.removeEventListener('pagehide', onPageHide);
    skillOverlay?.dispose();
  };
  window.addEventListener('pagehide', onPageHide);

  requestRenderLoop();
}

void init();
