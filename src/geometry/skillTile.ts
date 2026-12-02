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

function buildSquircleContour(halfExtent = 0.5, exponent = 4.5, segments = 96): Vec2[] {
  const pts: Vec2[] = [];
  const powExp = 2.0 / exponent;
  for (let i = 0; i < segments; i++) {
    const theta = (i / segments) * Math.PI * 2.0;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    pts.push({
      x: halfExtent * Math.sign(c) * Math.pow(Math.abs(c), powExp),
      y: halfExtent * Math.sign(s) * Math.pow(Math.abs(s), powExp),
    });
  }
  return ensureCCW(dedupeClosePoints(pts));
}

export const SKILL_TRAY_ASPECT = 2.12;

function buildRoundedRectContour(
  halfW: number,
  halfH: number,
  cornerRadius: number,
  arcSegments = 24,
): Vec2[] {
  const r = Math.min(cornerRadius, halfW * 0.9, halfH * 0.9);
  const cx = halfW - r;
  const cy = halfH - r;
  const corners = [
    { x: cx, y: cy, a0: 0, a1: Math.PI * 0.5 },
    { x: -cx, y: cy, a0: Math.PI * 0.5, a1: Math.PI },
    { x: -cx, y: -cy, a0: Math.PI, a1: Math.PI * 1.5 },
    { x: cx, y: -cy, a0: Math.PI * 1.5, a1: Math.PI * 2.0 },
  ];
  const pts: Vec2[] = [];
  for (const c of corners) {
    for (let i = 0; i <= arcSegments; i++) {
      const a = c.a0 + ((c.a1 - c.a0) * i) / arcSegments;
      pts.push({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });
    }
  }
  return ensureCCW(dedupeClosePoints(pts));
}

function finalizeTileNormalsY(mesh: MeshBuffers, halfH = 0.5): MeshBuffers {
  const invH = 1 / Math.max(1e-4, halfH * 2);
  for (let i = 0; i < mesh.vertices.length; i += VERTEX_FLOATS) {
    const y = mesh.vertices[i + 1];
    mesh.vertices[i + 7] = Math.max(0, Math.min(1, (y + halfH) * invH));
  }
  return mesh;
}

/** Builds a 1.0 x 1.0 rounded Apple App-Icon squircle crystal glass lens centered at (0, 0). */
export function buildSkillTileGeometry(): MeshBuffers {
  const builder = new MeshBuilder();
  const contour = buildSquircleContour(0.5, 4.5, 96);
  const profile = buildRoundedBevelProfile({
    bevelSteps: 10,
    zBackCap: -0.105,
    zSideBot: -0.060,
    zSideTop: 0.025,
    zFrontCap: 0.072,
    rBack: 0.048,
    rFront: 0.062,
  });

  appendExtrudedRings(builder, contour, profile, 2.0);
  return finalizeTileNormalsY(builder.build(), 0.5);
}

/**
 * Builds the 3D clear-glass rounded dock backing for the "Studying" section (height 1.0, width SKILL_TRAY_ASPECT).
 */
export function buildSkillTrayGeometry(): MeshBuffers {
  const builder = new MeshBuilder();
  const contour = buildRoundedRectContour(SKILL_TRAY_ASPECT * 0.5, 0.5, 0.16, 24);
  const profile = buildRoundedBevelProfile({
    bevelSteps: 10,
    zBackCap: -0.078,
    zSideBot: -0.044,
    zSideTop: 0.018,
    zFrontCap: 0.052,
    rBack: 0.040,
    rFront: 0.052,
  });

  appendExtrudedRings(builder, contour, profile, 2.0);
  return finalizeTileNormalsY(builder.build(), 0.5);
}
