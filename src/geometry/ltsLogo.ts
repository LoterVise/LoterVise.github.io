import {
  MeshBuilder,
  VERTEX_FLOATS,
  appendExtrudedRings,
  buildRoundedBevelProfile,
  dedupeClosePoints,
  ensureCCW,
  type MeshBuffers,
  type Vec2,
} from './extrude.ts';

export { VERTEX_FLOATS, VERTEX_STRIDE_BYTES, type MeshBuffers } from './extrude.ts';

export interface LogoGeometryData {
  /** Closed 3D beveled Apple Liquid Glass geometry for L, T-tab, T-stem, S */
  glass: MeshBuffers;
  /** Bounds for camera framing */
  bounds: { minX: number; maxX: number; minY: number; maxY: number };
}

/** Material IDs consumed in shaders */
export const MATERIAL_ACCENT_ORANGE = 1.0;
export const MATERIAL_LIQUID_GLASS = 2.0;

const ITALIC_SHEAR = 0.44;

function shear(u: number, v: number): Vec2 {
  return { x: u + ITALIC_SHEAR * v, y: v };
}

function sampleArc(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  startAngle: number,
  endAngle: number,
  segments: number,
  includeStart = false,
): Vec2[] {
  const pts: Vec2[] = [];
  const startIdx = includeStart ? 0 : 1;
  for (let i = startIdx; i <= segments; i++) {
    const t = i / segments;
    const a = startAngle + (endAngle - startAngle) * t;
    pts.push({ x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) });
  }
  return pts;
}

function sampleCubic(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, segments: number): Vec2[] {
  const pts: Vec2[] = [];
  for (let i = 1; i <= segments; i++) {
    const t = i / segments;
    const u = 1 - t;
    const uu = u * u;
    const tt = t * t;
    const uuu = uu * u;
    const ttt = tt * t;
    pts.push({
      x: uuu * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + ttt * p3.x,
      y: uuu * p0.y + 3 * uu * t * p1.y + 3 * u * tt * p2.y + ttt * p3.y,
    });
  }
  return pts;
}

function sampleQuad(p0: Vec2, p1: Vec2, p2: Vec2, segments: number): Vec2[] {
  const pts: Vec2[] = [];
  for (let i = 1; i <= segments; i++) {
    const t = i / segments;
    const u = 1 - t;
    pts.push({
      x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
      y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
    });
  }
  return pts;
}

function subdivideLongEdges(poly: Vec2[], maxLen = 0.12): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    out.push(a);
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.ceil(len / maxLen);
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}

function buildLContour(): Vec2[] {
  const upright: Vec2[] = [
    { x: -1.16, y: -0.50 },
    { x: -0.52, y: -0.50 },
    { x: -0.52, y: -0.28 },
    { x: -0.93, y: -0.28 },
    { x: -0.93, y: 0.50 },
    { x: -1.16, y: 0.50 },
  ];
  return ensureCCW(dedupeClosePoints(subdivideLongEdges(upright).map((p) => shear(p.x, p.y))));
}

function buildTTabContour(): Vec2[] {
  const upright: Vec2[] = [
    { x: -0.76, y: 0.28 },
    { x: -0.52, y: 0.28 },
    { x: -0.44, y: 0.50 },
    { x: -0.76, y: 0.50 },
  ];
  return ensureCCW(dedupeClosePoints(subdivideLongEdges(upright).map((p) => shear(p.x, p.y))));
}

function buildTStemContour(): Vec2[] {
  const upright: Vec2[] = [
    { x: -0.44, y: -0.50 },
    { x: -0.21, y: -0.50 },
    { x: -0.21, y: 0.06 },
    ...sampleArc(0.01, 0.06, 0.22, 0.22, Math.PI, Math.PI * 0.5, 16, false),
    { x: 0.18, y: 0.28 },
    { x: 0.18, y: 0.50 },
    { x: -0.34, y: 0.50 },
    ...sampleQuad({ x: -0.34, y: 0.50 }, { x: -0.41, y: 0.50 }, { x: -0.44, y: 0.22 }, 14),
  ];
  return ensureCCW(dedupeClosePoints(subdivideLongEdges(upright).map((p) => shear(p.x, p.y))));
}

function buildSContour(): Vec2[] {
  const upright: Vec2[] = [
    { x: 0.24, y: -0.50 },
    { x: 0.81, y: -0.50 },
    ...sampleArc(0.81, -0.19, 0.32, 0.31, -Math.PI * 0.5, Math.PI * 0.5, 24, false),
    { x: 0.59, y: 0.12 },
    ...sampleArc(0.59, 0.205, 0.105, 0.085, Math.PI * 1.5, Math.PI * 0.5, 18, false),
    { x: 1.12, y: 0.29 },
    { x: 1.12, y: 0.50 },
    { x: 0.48, y: 0.50 },
    ...sampleCubic(
      { x: 0.48, y: 0.50 },
      { x: 0.32, y: 0.50 },
      { x: 0.24, y: 0.39 },
      { x: 0.24, y: 0.19 },
      20,
    ),
    ...sampleCubic(
      { x: 0.24, y: 0.19 },
      { x: 0.24, y: 0.01 },
      { x: 0.35, y: -0.12 },
      { x: 0.53, y: -0.12 },
      16,
    ),
    { x: 0.77, y: -0.12 },
    ...sampleArc(0.77, -0.205, 0.105, 0.085, Math.PI * 0.5, -Math.PI * 0.5, 18, false),
    { x: 0.24, y: -0.29 },
  ];
  return ensureCCW(dedupeClosePoints(upright.map((p) => shear(p.x, p.y))));
}

export function buildLogoGeometry(): LogoGeometryData {
  const glassBuilder = new MeshBuilder();

  const lContour = buildLContour();
  const tTabContour = buildTTabContour();
  const tStemContour = buildTStemContour();
  const sContour = buildSContour();

  const liquidGlassProfile = buildRoundedBevelProfile();

  const mainContours = [lContour, tStemContour, sContour];
  for (const contour of mainContours) {
    appendExtrudedRings(glassBuilder, contour, liquidGlassProfile, MATERIAL_LIQUID_GLASS);
  }

  appendExtrudedRings(glassBuilder, tTabContour, liquidGlassProfile, MATERIAL_ACCENT_ORANGE);

  const allContours = [lContour, tTabContour, tStemContour, sContour];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const poly of allContours) {
    for (const p of poly) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }

  const centerX = (minX + maxX) * 0.5;
  const centerY = (minY + maxY) * 0.5;
  const centeredMinY = minY - centerY;
  const centeredMaxY = maxY - centerY;
  const invSpanY = 1.0 / Math.max(centeredMaxY - centeredMinY, 1e-6);

  const glass = glassBuilder.build();

  for (let i = 0; i < glass.vertices.length; i += VERTEX_FLOATS) {
    glass.vertices[i] -= centerX;
    const cy = glass.vertices[i + 1] - centerY;
    glass.vertices[i + 1] = cy;
    // Compute normalized Y from actual centered bounds rather than hardcoded +0.5 offset
    glass.vertices[i + 7] = Math.max(0, Math.min(1, (cy - centeredMinY) * invSpanY));
  }

  return {
    glass,
    bounds: {
      minX: minX - centerX,
      maxX: maxX - centerX,
      minY: centeredMinY,
      maxY: centeredMaxY,
    },
  };
}
