import rawSkills from './skills.json';
import rawStudying from './studying.json';

export interface SkillGlassConfig {
  tint?: string;
  density?: number;
}

export interface RawSkillEntry {
  id: string;
  name: string;
  icon?: string;
  glass?: SkillGlassConfig;
  level?: string;
  description?: string;
}

export interface SkillItem {
  id: string;
  name: string;
  iconUrl: string | null;
  /** Beer-Lambert RGB absorption coefficients for crystal refraction & bevel depth */
  sigma: [number, number, number];
  /** Normalized linear HDR accent tint used on internal Fresnel rim highlights */
  rimTint: [number, number, number];
  /** CSS accent color matching this tile's glass tone for minimal UI indicators */
  accentCss: string;
  /** Comma-separated RGB triplet ("r, g, b") for translucent minimalist fallback surfaces */
  tintRgb?: string;
  preferHoverTop?: boolean;
  level: string;
  description: string;
}

const iconAssetMap = import.meta.glob('../assets/skills/*.{svg,png,webp,jpg,jpeg}', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

const iconByFileName = new Map<string, string>();
for (const [assetPath, url] of Object.entries(iconAssetMap)) {
  const fileName = assetPath.split('/').pop()?.toLowerCase();
  if (fileName) iconByFileName.set(fileName, url);
}

function resolveSkillIconUrl(entry: RawSkillEntry): string | null {
  if (entry.icon) {
    const clean = entry.icon.trim().toLowerCase().split('/').pop() ?? '';
    const match = iconByFileName.get(clean);
    if (match) return match;
  }

  const baseId = entry.id.trim().toLowerCase();
  for (const ext of ['svg', 'png', 'webp', 'jpg', 'jpeg']) {
    const match = iconByFileName.get(`${baseId}.${ext}`);
    if (match) return match;
  }

  return null;
}

function parseHexColor(hex: string): [number, number, number] | null {
  const cleaned = hex.trim().replace(/^#/, '');
  if (cleaned.length === 3) {
    const r = parseInt(cleaned[0] + cleaned[0], 16);
    const g = parseInt(cleaned[1] + cleaned[1], 16);
    const b = parseInt(cleaned[2] + cleaned[2], 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
    return [r / 255, g / 255, b / 255];
  }
  if (cleaned.length === 6) {
    const r = parseInt(cleaned.slice(0, 2), 16);
    const g = parseInt(cleaned.slice(2, 4), 16);
    const b = parseInt(cleaned.slice(4, 6), 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
    return [r / 255, g / 255, b / 255];
  }
  return null;
}

function computeGlassOptics(glass?: SkillGlassConfig): {
  sigma: [number, number, number];
  rimTint: [number, number, number];
  accentCss: string;
  tintRgb?: string;
} {
  const tintStr = (glass?.tint ?? 'clear').trim().toLowerCase();
  const rawDensity = glass?.density;

  if (
    tintStr === '' ||
    tintStr === 'clear' ||
    tintStr === 'transparent' ||
    tintStr === 'none'
  ) {
    const density = Math.max(0.04, Math.min(1.5, rawDensity ?? 0.14));
    const factor = density / 0.14;
    return {
      sigma: [0.06 * factor, 0.06 * factor, 0.08 * factor],
      rimTint: [0.85, 0.92, 1.05],
      accentCss: '#9cd6ea',
    };
  }

  const srgb = parseHexColor(tintStr);
  if (!srgb) {
    return {
      sigma: [0.06, 0.06, 0.08],
      rimTint: [0.85, 0.92, 1.05],
      accentCss: '#9cd6ea',
    };
  }

  const linR = Math.pow(srgb[0], 2.2);
  const linG = Math.pow(srgb[1], 2.2);
  const linB = Math.pow(srgb[2], 2.2);

  const density = Math.max(0.05, Math.min(2.0, rawDensity ?? 0.80));
  const scale = density * 0.72;

  const clampT = (v: number): number => Math.max(0.035, Math.min(0.96, v));
  const sigma: [number, number, number] = [
    -Math.log(clampT(linR)) * scale,
    -Math.log(clampT(linG)) * scale,
    -Math.log(clampT(linB)) * scale,
  ];

  const maxCh = Math.max(linR, linG, linB, 0.05);
  const rimTint: [number, number, number] = [
    Math.min(1.15, (linR / maxCh) * 0.96 + 0.04),
    Math.min(1.15, (linG / maxCh) * 0.96 + 0.04),
    Math.min(1.15, (linB / maxCh) * 0.96 + 0.04),
  ];

  const to255 = (x: number) => Math.round(Math.max(0, Math.min(255, x * 255)));
  const accentCss = `rgb(${to255(Math.min(1, srgb[0] * 1.12 + 0.08))}, ${to255(
    Math.min(1, srgb[1] * 1.12 + 0.08),
  )}, ${to255(Math.min(1, srgb[2] * 1.12 + 0.08))})`;

  return {
    sigma,
    rimTint,
    accentCss,
    tintRgb: `${to255(srgb[0])}, ${to255(srgb[1])}, ${to255(srgb[2])}`,
  };
}

function mapSkillEntries(rawList: unknown, preferHoverTop: boolean): SkillItem[] {
  const entries = (Array.isArray(rawList) ? rawList : []) as RawSkillEntry[];
  return entries.map((entry) => {
    const { sigma, rimTint, accentCss, tintRgb } = computeGlassOptics(entry.glass);
    return {
      id: entry.id,
      name: entry.name,
      iconUrl: resolveSkillIconUrl(entry),
      sigma,
      rimTint,
      accentCss,
      tintRgb,
      preferHoverTop,
      level: entry.level ?? '',
      description: entry.description ?? '',
    };
  });
}

export function loadSkills(): SkillItem[] {
  return mapSkillEntries(rawSkills, false);
}

/** Loads up to 3 active studying items, placing hovercards above their tiles. */
export function loadStudyingSkills(): SkillItem[] {
  return mapSkillEntries(rawStudying, true).slice(0, 3);
}
