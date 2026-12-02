export interface Vec2 {
  x: number;
  y: number;
}

export interface MeshBuffers {
  /** Interleaved float32: pos(3), normal(3), materialId(1), glyphNormY(1), partKind(1) -> 9 floats */
  vertices: Float32Array;
  indices: Uint32Array;
}

export interface ProfileRing {
  inset: number;
  z: number;
  partKind: number;
}

export const VERTEX_FLOATS = 9;
export const VERTEX_STRIDE_BYTES = VERTEX_FLOATS * 4;

export function signedArea(poly: Vec2[]): number {
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area * 0.5;
}

export function ensureCCW(poly: Vec2[]): Vec2[] {
  return signedArea(poly) < 0 ? [...poly].reverse() : poly;
}

export function dedupeClosePoints(poly: Vec2[], eps = 1e-5): Vec2[] {
  const out: Vec2[] = [];
  for (const p of poly) {
    if (out.length === 0) {
      out.push(p);
      continue;
    }
    const prev = out[out.length - 1];
    if (Math.hypot(p.x - prev.x, p.y - prev.y) > eps) {
      out.push(p);
    }
  }
  if (out.length > 2) {
    const first = out[0];
    const last = out[out.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) <= eps) {
      out.pop();
    }
  }
  return out;
}

function pointInTriangle(p: Vec2, a: Vec2, b: Vec2, c: Vec2): boolean {
  const cross1 = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  const cross2 = (c.x - b.x) * (p.y - b.y) - (c.y - b.y) * (p.x - b.x);
  const cross3 = (a.x - c.x) * (p.y - c.y) - (a.y - c.y) * (p.x - c.x);
  return cross1 >= -1e-7 && cross2 >= -1e-7 && cross3 >= -1e-7;
}

export function pointInPolygon(p: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;

    const intersect =
      yi > p.y !== yj > p.y &&
      p.x < ((xj - xi) * (p.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function isDevMode(): boolean {
  return typeof import.meta !== 'undefined' && Boolean((import.meta as { env?: { DEV?: boolean } }).env?.DEV);
}

export function triangulateCCW(poly: Vec2[]): number[] {
  const n = poly.length;
  if (n < 3) return [];
  const indices: number[] = [];
  const remaining = Array.from({ length: n }, (_, i) => i);

  let guard = n * n * 4;
  let i = 0;
  while (remaining.length > 3 && guard-- > 0) {
    const m = remaining.length;
    const prevIdx = remaining[(i - 1 + m) % m];
    const currIdx = remaining[i % m];
    const nextIdx = remaining[(i + 1) % m];

    const a = poly[prevIdx];
    const b = poly[currIdx];
    const c = poly[nextIdx];

    const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    if (cross > 1e-8) {
      let containsAny = false;
      for (let j = 0; j < m; j++) {
        const testIdx = remaining[j];
        if (testIdx === prevIdx || testIdx === currIdx || testIdx === nextIdx) continue;
        if (pointInTriangle(poly[testIdx], a, b, c)) {
          containsAny = true;
          break;
        }
      }
      if (!containsAny) {
        const centroid = { x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3 };
        if (pointInPolygon(centroid, poly)) {
          indices.push(prevIdx, currIdx, nextIdx);
          remaining.splice(i % m, 1);
          i = i % remaining.length;
          continue;
        }
      }
    }
    i = (i + 1) % m;
  }

  if (remaining.length > 3 && isDevMode()) {
    console.warn(`[geometry] triangulateCCW exhausted guard with ${remaining.length} vertices remaining.`);
  }

  if (remaining.length === 3) {
    const a = poly[remaining[0]];
    const b = poly[remaining[1]];
    const c = poly[remaining[2]];
    const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    const centroid = { x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3 };
    if (cross > 1e-8 && pointInPolygon(centroid, poly)) {
      indices.push(remaining[0], remaining[1], remaining[2]);
    } else if (isDevMode()) {
      console.warn('[geometry] triangulateCCW rejected final degenerate or outside cap triangle.');
    }
  }
  return indices;
}

/**
 * Computes a clean inward polygon offset while clamping miter lengths and collapsing inverted edges.
 */
export function insetPolygon(poly: Vec2[], inset: number): Vec2[] {
  if (Math.abs(inset) < 1e-6) return poly;
  const n = poly.length;
  const out: Vec2[] = [];

  for (let i = 0; i < n; i++) {
    const prev = poly[(i - 1 + n) % n];
    const curr = poly[i];
    const next = poly[(i + 1) % n];

    const e1x = curr.x - prev.x;
    const e1y = curr.y - prev.y;
    const len1 = Math.hypot(e1x, e1y) || 1;
    const in1x = -e1y / len1;
    const in1y = e1x / len1;

    const e2x = next.x - curr.x;
    const e2y = next.y - curr.y;
    const len2 = Math.hypot(e2x, e2y) || 1;
    const in2x = -e2y / len2;
    const in2y = e2x / len2;

    let mx = in1x + in2x;
    let my = in1y + in2y;
    const mLen = Math.hypot(mx, my);
    if (mLen < 1e-5) {
      out.push({ x: curr.x + in1x * inset, y: curr.y + in1y * inset });
      continue;
    }
    mx /= mLen;
    my /= mLen;

    const dot = Math.max(0.45, mx * in1x + my * in1y);
    const scale = Math.min(1.55, 1.0 / dot) * inset;
    out.push({ x: curr.x + mx * scale, y: curr.y + my * scale });
  }

  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const origDx = poly[j].x - poly[i].x;
    const origDy = poly[j].y - poly[i].y;
    const newDx = out[j].x - out[i].x;
    const newDy = out[j].y - out[i].y;
    if (origDx * newDx + origDy * newDy < 0) {
      const midX = 0.5 * (out[i].x + out[j].x);
      const midY = 0.5 * (out[i].y + out[j].y);
      out[i] = { x: midX, y: midY };
      out[j] = { x: midX, y: midY };
    }
  }

  return out;
}

function buildCleanCapPolygon(poly: Vec2[], eps = 1e-5): { pts: Vec2[]; mapIdx: number[] } {
  const pts: Vec2[] = [];
  const mapIdx: number[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    if (pts.length === 0) {
      pts.push(p);
      mapIdx.push(i);
      continue;
    }
    const prev = pts[pts.length - 1];
    if (Math.hypot(p.x - prev.x, p.y - prev.y) > eps) {
      pts.push(p);
      mapIdx.push(i);
    }
  }
  if (pts.length > 2) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) <= eps) {
      pts.pop();
      mapIdx.pop();
    }
  }
  return { pts, mapIdx };
}

export class MeshBuilder {
  private verts: number[] = [];
  private tris: number[] = [];

  pushVertex(
    px: number,
    py: number,
    pz: number,
    nx: number,
    ny: number,
    nz: number,
    materialId: number,
    partKind: number,
    glyphNormY = 0,
  ): number {
    const idx = this.verts.length / VERTEX_FLOATS;
    this.verts.push(px, py, pz, nx, ny, nz, materialId, glyphNormY, partKind);
    return idx;
  }

  pushTri(a: number, b: number, c: number): void {
    this.tris.push(a, b, c);
  }

  computeAngleWeightedNormals(startVert: number, endVert: number, startTriIdx: number, endTriIdx: number): void {
    const accumX = new Float64Array(endVert - startVert);
    const accumY = new Float64Array(endVert - startVert);
    const accumZ = new Float64Array(endVert - startVert);

    for (let k = startTriIdx; k < endTriIdx; k += 3) {
      const ia = this.tris[k];
      const ib = this.tris[k + 1];
      const ic = this.tris[k + 2];

      const ax = this.verts[ia * VERTEX_FLOATS];
      const ay = this.verts[ia * VERTEX_FLOATS + 1];
      const az = this.verts[ia * VERTEX_FLOATS + 2];

      const bx = this.verts[ib * VERTEX_FLOATS];
      const by = this.verts[ib * VERTEX_FLOATS + 1];
      const bz = this.verts[ib * VERTEX_FLOATS + 2];

      const cx = this.verts[ic * VERTEX_FLOATS];
      const cy = this.verts[ic * VERTEX_FLOATS + 1];
      const cz = this.verts[ic * VERTEX_FLOATS + 2];

      const abx = bx - ax;
      const aby = by - ay;
      const abz = bz - az;
      const acx = cx - ax;
      const acy = cy - ay;
      const acz = cz - az;
      const bcx = cx - bx;
      const bcy = cy - by;
      const bcz = cz - bz;

      const fnx = aby * acz - abz * acy;
      const fny = abz * acx - abx * acz;
      const fnz = abx * acy - aby * acx;
      const fLen = Math.hypot(fnx, fny, fnz);
      if (fLen < 1e-10) continue;

      const nx = fnx / fLen;
      const ny = fny / fLen;
      const nz = fnz / fLen;

      const lab = Math.hypot(abx, aby, abz) || 1;
      const lac = Math.hypot(acx, acy, acz) || 1;
      const lbc = Math.hypot(bcx, bcy, bcz) || 1;

      const cosA = Math.max(-1, Math.min(1, (abx * acx + aby * acy + abz * acz) / (lab * lac)));
      const cosB = Math.max(-1, Math.min(1, (-abx * bcx - aby * bcy - abz * bcz) / (lab * lbc)));
      const cosC = Math.max(-1, Math.min(1, (acx * bcx + acy * bcy + acz * bcz) / (lac * lbc)));

      const wA = Math.acos(cosA);
      const wB = Math.acos(cosB);
      const wC = Math.acos(cosC);

      const la = ia - startVert;
      const lb = ib - startVert;
      const lc = ic - startVert;

      accumX[la] += nx * wA;
      accumY[la] += ny * wA;
      accumZ[la] += nz * wA;

      accumX[lb] += nx * wB;
      accumY[lb] += ny * wB;
      accumZ[lb] += nz * wB;

      accumX[lc] += nx * wC;
      accumY[lc] += ny * wC;
      accumZ[lc] += nz * wC;
    }

    for (let v = startVert; v < endVert; v++) {
      const localIdx = v - startVert;
      const len = Math.hypot(accumX[localIdx], accumY[localIdx], accumZ[localIdx]);
      if (len > 1e-8) {
        this.verts[v * VERTEX_FLOATS + 3] = accumX[localIdx] / len;
        this.verts[v * VERTEX_FLOATS + 4] = accumY[localIdx] / len;
        this.verts[v * VERTEX_FLOATS + 5] = accumZ[localIdx] / len;
      }
    }
  }

  getVertexCount(): number {
    return this.verts.length / VERTEX_FLOATS;
  }

  getIndexCount(): number {
    return this.tris.length;
  }

  build(): MeshBuffers {
    return {
      vertices: new Float32Array(this.verts),
      indices: new Uint32Array(this.tris),
    };
  }
}

export interface BevelProfileOptions {
  bevelSteps?: number;
  zBackCap?: number;
  zSideBot?: number;
  zSideTop?: number;
  zFrontCap?: number;
  rBack?: number;
  rFront?: number;
}

export function buildRoundedBevelProfile(opts: BevelProfileOptions = {}): ProfileRing[] {
  const rings: ProfileRing[] = [];
  const bevelSteps = opts.bevelSteps ?? 10;
  const zBackCap = opts.zBackCap ?? -0.076;
  const zSideBot = opts.zSideBot ?? -0.048;
  const zSideTop = opts.zSideTop ?? 0.012;
  const zFrontCap = opts.zFrontCap ?? 0.044;
  const backHeight = zSideBot - zBackCap;
  const frontHeight = zFrontCap - zSideTop;
  const rBack = opts.rBack ?? 0.028;
  const rFront = opts.rFront ?? 0.036;

  // Back rounded superellipse fillet: back cap (theta = pi/2) -> back side wall (theta = 0)
  for (let s = bevelSteps; s >= 0; s--) {
    const theta = (s / bevelSteps) * (Math.PI * 0.5);
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    rings.push({
      inset: rBack * (1.0 - cosT),
      z: zSideBot - backHeight * sinT,
      partKind: 0.25 + 1.75 * sinT,
    });
  }

  // Front rounded superellipse fillet: front side wall (theta = 0) -> front cap (theta = pi/2)
  for (let s = 0; s <= bevelSteps; s++) {
    const theta = (s / bevelSteps) * (Math.PI * 0.5);
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    rings.push({
      inset: rFront * (1.0 - cosT),
      z: zSideTop + frontHeight * sinT,
      partKind: 0.25 + 1.75 * sinT,
    });
  }

  return rings;
}

export function appendExtrudedRings(
  builder: MeshBuilder,
  baseContour: Vec2[],
  rings: ProfileRing[],
  materialId: number,
): void {
  const ringPolys = rings.map((r) => insetPolygon(baseContour, r.inset));
  const n = baseContour.length;

  const startVert = builder.getVertexCount();
  const startTriIdx = builder.getIndexCount();

  const ringVerts: number[][] = [];
  for (let r = 0; r < rings.length; r++) {
    const poly = ringPolys[r];
    const ring = rings[r];
    const row: number[] = [];
    for (let i = 0; i < n; i++) {
      row.push(builder.pushVertex(poly[i].x, poly[i].y, ring.z, 0, 0, 1, materialId, ring.partKind));
    }
    ringVerts.push(row);
  }

  const topRow = ringVerts[rings.length - 1];
  const topClean = buildCleanCapPolygon(ringPolys[rings.length - 1]);
  const frontCapIndices = triangulateCCW(topClean.pts);
  for (let k = 0; k < frontCapIndices.length; k += 3) {
    builder.pushTri(
      topRow[topClean.mapIdx[frontCapIndices[k]]],
      topRow[topClean.mapIdx[frontCapIndices[k + 1]]],
      topRow[topClean.mapIdx[frontCapIndices[k + 2]]],
    );
  }

  for (let r = 0; r < rings.length - 1; r++) {
    const r0 = ringVerts[r];
    const r1 = ringVerts[r + 1];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      builder.pushTri(r0[i], r0[j], r1[j]);
      builder.pushTri(r0[i], r1[j], r1[i]);
    }
  }

  const backRow = ringVerts[0];
  const backClean = buildCleanCapPolygon(ringPolys[0]);
  const backCapIndices = triangulateCCW(backClean.pts);
  for (let k = 0; k < backCapIndices.length; k += 3) {
    builder.pushTri(
      backRow[backClean.mapIdx[backCapIndices[k]]],
      backRow[backClean.mapIdx[backCapIndices[k + 2]]],
      backRow[backClean.mapIdx[backCapIndices[k + 1]]],
    );
  }

  const endVert = builder.getVertexCount();
  const endTriIdx = builder.getIndexCount();
  builder.computeAngleWeightedNormals(startVert, endVert, startTriIdx, endTriIdx);
}
