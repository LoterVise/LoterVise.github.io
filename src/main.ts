import './style.css';

import { BreakthroughChoreography } from './animation/choreography.ts';
import { CameraController } from './camera/camera.ts';
import { MAX_DPR } from './config/renderConfig.ts';
import { buildLogoGeometry } from './geometry/ltsLogo.ts';
import { createWebGPURenderer, type LogoRenderer } from './renderer.ts';
import { TextRevealController } from './ui/textReveal.ts';
import { createWebGL2Renderer } from './webglFallback.ts';

function showFallbackError(message: string): void {
  const fallback = document.querySelector<HTMLElement>('#gpu-fallback');
  if (!fallback) return;
  fallback.textContent = message;
  fallback.hidden = false;
}

function showBackendNotice(message: string): void {
  const notice = document.querySelector<HTMLElement>('#backend-notice');
  if (!notice) return;
  notice.textContent = message;
  notice.hidden = false;
}

function computeCanvasPixelsFromRect(canvas: HTMLCanvasElement): { width: number; height: number } {
  const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
  const rect = canvas.getBoundingClientRect();
  const cssW = rect.width > 0 ? rect.width : window.innerWidth;
  const cssH = rect.height > 0 ? rect.height : window.innerHeight;
  return {
    width: Math.max(0, Math.floor(cssW * dpr)),
    height: Math.max(0, Math.floor(cssH * dpr)),
  };
}

async function init(): Promise<void> {
  const canvasEl = document.querySelector<HTMLCanvasElement>('#gpu-canvas');
  if (!canvasEl) return;
  const canvas = canvasEl;

  const logoGeo = buildLogoGeometry();
  const logoHalfW = (logoGeo.bounds.maxX - logoGeo.bounds.minX) * 0.5;
  const logoHalfH = (logoGeo.bounds.maxY - logoGeo.bounds.minY) * 0.5;
  const logoMinX = logoGeo.bounds.minX;

  const camera = new CameraController(logoHalfW, logoHalfH);
  const choreo = new BreakthroughChoreography();

  const initialSize = computeCanvasPixelsFromRect(canvas);
  let pendingWidth = initialSize.width;
  let pendingHeight = initialSize.height;
  if (pendingWidth > 0 && pendingHeight > 0) {
    canvas.width = pendingWidth;
    canvas.height = pendingHeight;
    camera.updateMetrics(pendingWidth, pendingHeight);
  }

  let currentRenderer: LogoRenderer | null = null;
  let rendererPaused = false;
  let recoveryInProgress = false;
  let webgpuRetryUsed = false;
  let tornDown = false;

  let rafId = 0;
  let lastTime = 0;
  let elapsedTime = 0;
  let isSkipped = false;

  function stopRenderLoop(): void {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  function requestRenderLoop(): void {
    if (tornDown || document.hidden || isSkipped || rendererPaused || recoveryInProgress || !currentRenderer) {
      return;
    }
    if (pendingWidth <= 0 || pendingHeight <= 0) return;
    if (!rafId) {
      lastTime = 0;
      rafId = requestAnimationFrame(renderFrame);
    }
  }

  function activateWebGL2(fallbackPrefix?: string): boolean {
    const glRenderer = createWebGL2Renderer(canvas, logoGeo, {
      onContextLost: () => {
        rendererPaused = true;
        stopRenderLoop();
      },
      onContextRestored: () => {
        if (tornDown) return;
        rendererPaused = false;
        const size = computeCanvasPixelsFromRect(canvas);
        pendingWidth = size.width;
        pendingHeight = size.height;
        if (pendingWidth > 0 && pendingHeight > 0) {
          camera.updateMetrics(pendingWidth, pendingHeight);
          currentRenderer?.resize(pendingWidth, pendingHeight);
        }
        requestRenderLoop();
      },
    });
    if (!glRenderer) return false;

    currentRenderer = glRenderer;
    rendererPaused = false;
    if (fallbackPrefix) {
      showBackendNotice(`${fallbackPrefix} Працює резервний WebGL2-рендерер.`);
    }
    if (pendingWidth > 0 && pendingHeight > 0) {
      currentRenderer.resize(pendingWidth, pendingHeight);
    }
    return true;
  }

  async function handleWebGPUDeviceLost(reason: string): Promise<void> {
    if (tornDown || recoveryInProgress) return;
    recoveryInProgress = true;
    stopRenderLoop();
    currentRenderer = null;

    let failureReason = reason;
    if (!webgpuRetryUsed) {
      webgpuRetryUsed = true;
      const retryResult = await createWebGPURenderer(canvas, logoGeo, handleWebGPUDeviceLost);
      if (tornDown) {
        retryResult.renderer?.dispose();
        recoveryInProgress = false;
        return;
      }
      if (retryResult.renderer) {
        currentRenderer = retryResult.renderer;
        rendererPaused = false;
        if (pendingWidth > 0 && pendingHeight > 0) {
          currentRenderer.resize(pendingWidth, pendingHeight);
        }
        recoveryInProgress = false;
        requestRenderLoop();
        return;
      }
      if (retryResult.reason) {
        failureReason = retryResult.reason;
      }
    }

    const ok = activateWebGL2(failureReason);
    recoveryInProgress = false;
    if (ok) {
      requestRenderLoop();
    } else {
      showFallbackError(
        failureReason || 'У цьому браузері не підтримуються ані WebGPU, ані WebGL2.',
      );
    }
  }

  const webgpuResult = await createWebGPURenderer(canvas, logoGeo, handleWebGPUDeviceLost);
  if (tornDown) {
    webgpuResult.renderer?.dispose();
    return;
  }

  if (webgpuResult.renderer) {
    currentRenderer = webgpuResult.renderer;
  } else {
    const ok = activateWebGL2(webgpuResult.reason ?? 'WebGPU-адаптер недоступний.');
    if (!ok) {
      showFallbackError(
        webgpuResult.reason ?? 'У цьому браузері не підтримуються ані WebGPU, ані WebGL2.',
      );
      return;
    }
  }

  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const heroTextEl = document.querySelector<HTMLElement>('#hero-text');
  const textReveal = heroTextEl ? new TextRevealController(heroTextEl) : null;

  const getChoreoMetrics = () => ({
    visibleHalfW: camera.visibleHalfW,
    visibleHalfH: camera.visibleHalfH,
    logoMinX,
    aspect: camera.aspect,
  });

  function syncTextOverlay(): void {
    if (!textReveal) return;
    const target = choreo.computeLiftTarget(getChoreoMetrics());
    textReveal.setTopPercent(camera.getLogoBottomViewportPercent(target.y, target.scale));
    textReveal.update(
      choreo.phase === 'textReveal',
      choreo.textRevealTime,
      choreo.phase === 'settled',
    );
  }

  choreo.launch(getChoreoMetrics(), reducedMotionQuery.matches, false);
  syncTextOverlay();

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
    syncTextOverlay();
    currentRenderer?.resize(w, h);
    requestRenderLoop();
  }

  function renderFrame(now: number): void {
    rafId = 0;
    if (tornDown || document.hidden || isSkipped || rendererPaused || recoveryInProgress || !currentRenderer) {
      return;
    }
    if (pendingWidth <= 0 || pendingHeight <= 0) return;

    if (canvas.width !== pendingWidth) canvas.width = pendingWidth;
    if (canvas.height !== pendingHeight) canvas.height = pendingHeight;

    if (lastTime === 0) lastTime = now;
    const rawDt = Math.min(0.033, Math.max(0.001, (now - lastTime) * 0.001));
    lastTime = now;

    if (!reducedMotionQuery.matches) {
      elapsedTime += rawDt;
    } else if (elapsedTime === 0) {
      elapsedTime = 2.6;
    }

    camera.updateMetrics(pendingWidth, pendingHeight);
    choreo.step(rawDt, getChoreoMetrics());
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

    currentRenderer.render({
      width: pendingWidth,
      height: pendingHeight,
      mvpMat: camera.mvpMat,
      modelMat: camera.modelMat,
      cameraX: choreo.shakeX,
      cameraY: choreo.shakeY,
      cameraZ: camera.cameraZ,
      elapsedTime,
      shakeNdcX: -choreo.shakeX / Math.max(0.001, camera.visibleHalfW),
      shakeNdcY: -choreo.shakeY / Math.max(0.001, camera.visibleHalfH),
    });

    if (!reducedMotionQuery.matches || choreo.isAnimating) {
      rafId = requestAnimationFrame(renderFrame);
    }
  }

  const resizeObserver = new ResizeObserver((entries) => {
    const entry = entries[entries.length - 1];
    if (!entry) return;

    const rawDpr = window.devicePixelRatio || 1;
    const clampedDpr = Math.min(rawDpr, MAX_DPR);

    let nextW: number;
    let nextH: number;
    if (entry.devicePixelContentBoxSize && entry.devicePixelContentBoxSize.length > 0 && rawDpr <= MAX_DPR) {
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

  let dprMediaQuery: MediaQueryList | null = null;
  const onDprChange = (): void => {
    bindDprWatcher();
    const size = computeCanvasPixelsFromRect(canvas);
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
    textReveal?.reset();
    choreo.launch(getChoreoMetrics(), reducedMotionQuery.matches, true);
    syncTextOverlay();
    requestRenderLoop();
  };

  const onCanvasClick = (): void => {
    if (canvas.dataset.clickReplay === 'true') {
      triggerReplay();
    }
  };
  canvas.addEventListener('click', onCanvasClick);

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

  const onContentVisibilityChange = (event: Event): void => {
    const cvEvent = event as Event & { skipped?: boolean };
    isSkipped = Boolean(cvEvent.skipped);
    if (isSkipped) {
      stopRenderLoop();
    } else {
      requestRenderLoop();
    }
  };
  canvas.addEventListener('contentvisibilityautostatechange', onContentVisibilityChange);

  const onReducedMotionChange = (): void => {
    if (reducedMotionQuery.matches && choreo.isAnimating) {
      choreo.launch(getChoreoMetrics(), true, false);
      syncTextOverlay();
    }
    requestRenderLoop();
  };
  reducedMotionQuery.addEventListener('change', onReducedMotionChange);

  const onPageHide = (event: PageTransitionEvent): void => {
    if (event.persisted) return;
    tornDown = true;
    stopRenderLoop();
    resizeObserver.disconnect();
    if (dprMediaQuery) {
      dprMediaQuery.removeEventListener('change', onDprChange);
      dprMediaQuery = null;
    }
    canvas.removeEventListener('click', onCanvasClick);
    window.removeEventListener('keydown', onWindowKeyDown);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    canvas.removeEventListener('contentvisibilityautostatechange', onContentVisibilityChange);
    reducedMotionQuery.removeEventListener('change', onReducedMotionChange);
    window.removeEventListener('pagehide', onPageHide);
    currentRenderer?.dispose();
    currentRenderer = null;
  };
  window.addEventListener('pagehide', onPageHide);

  requestRenderLoop();
}

void init();
