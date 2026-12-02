import type { SkillItem } from '../data/skills.ts';

export const SKILL_ICON_SIZE = 256;
export const SKILL_ICON_MIP_LEVELS = 9; // 256 -> 128 -> ... -> 1

export interface SkillIconAtlas {
  size: number;
  mipLevels: number;
  layerCount: number;
  /** [layerIndex][mipLevel] HTMLCanvasElement sources ready for WebGPU & WebGL2 upload */
  layers: HTMLCanvasElement[][];
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => {
      console.warn(`[skillAtlas] Failed to load skill icon: ${url}`);
      resolve(null);
    };
    img.src = url;
  });
}

function rasterizeBaseIcon(img: HTMLImageElement | null): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = SKILL_ICON_SIZE;
  canvas.height = SKILL_ICON_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx || !img) return canvas;

  const naturalW = img.naturalWidth || SKILL_ICON_SIZE;
  const naturalH = img.naturalHeight || SKILL_ICON_SIZE;
  const margin = SKILL_ICON_SIZE * 0.21;
  const maxBox = SKILL_ICON_SIZE - margin * 2;
  const scale = Math.min(maxBox / Math.max(1, naturalW), maxBox / Math.max(1, naturalH));
  const drawW = naturalW * scale;
  const drawH = naturalH * scale;
  const dx = (SKILL_ICON_SIZE - drawW) * 0.5;
  const dy = (SKILL_ICON_SIZE - drawH) * 0.5;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, dx, dy, drawW, drawH);
  return canvas;
}

function buildMipChain(baseCanvas: HTMLCanvasElement): HTMLCanvasElement[] {
  const chain: HTMLCanvasElement[] = [baseCanvas];
  let prev = baseCanvas;
  for (let level = 1; level < SKILL_ICON_MIP_LEVELS; level++) {
    const nextW = Math.max(1, prev.width >> 1);
    const nextH = Math.max(1, prev.height >> 1);
    const mip = document.createElement('canvas');
    mip.width = nextW;
    mip.height = nextH;
    const ctx = mip.getContext('2d');
    if (ctx) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(prev, 0, 0, nextW, nextH);
    }
    chain.push(mip);
    prev = mip;
  }
  return chain;
}

export async function buildSkillIconAtlas(skills: readonly SkillItem[]): Promise<SkillIconAtlas> {
  const images = await Promise.all(
    skills.map((skill) => (skill.iconUrl ? loadImage(skill.iconUrl) : Promise.resolve(null))),
  );
  const layers = images.map((img) => buildMipChain(rasterizeBaseIcon(img)));

  if (layers.length === 0) {
    layers.push(buildMipChain(rasterizeBaseIcon(null)));
  }

  return {
    size: SKILL_ICON_SIZE,
    mipLevels: SKILL_ICON_MIP_LEVELS,
    layerCount: layers.length,
    layers,
  };
}
