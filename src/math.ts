export type Mat4 = Float32Array;

export function createMat4(): Mat4 {
  return new Float32Array(16);
}

export function mat4Identity(out: Mat4 = createMat4()): Mat4 {
  out.fill(0);
  out[0] = 1;
  out[5] = 1;
  out[10] = 1;
  out[15] = 1;
  return out;
}

export function mat4Multiply(a: Mat4, b: Mat4, out: Mat4 = createMat4()): Mat4 {
  const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
  const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
  const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
  const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];

  for (let col = 0; col < 4; col++) {
    const offset = col * 4;
    const b0 = b[offset];
    const b1 = b[offset + 1];
    const b2 = b[offset + 2];
    const b3 = b[offset + 3];

    out[offset] = a00 * b0 + a10 * b1 + a20 * b2 + a30 * b3;
    out[offset + 1] = a01 * b0 + a11 * b1 + a21 * b2 + a31 * b3;
    out[offset + 2] = a02 * b0 + a12 * b1 + a22 * b2 + a32 * b3;
    out[offset + 3] = a03 * b0 + a13 * b1 + a23 * b2 + a33 * b3;
  }

  return out;
}

/**
 * WebGPU-compatible perspective projection (clip z in [0, 1]).
 */
export function mat4Perspective(
  fovYRad: number,
  aspect: number,
  near: number,
  far: number,
  out: Mat4 = createMat4(),
): Mat4 {
  const f = 1.0 / Math.tan(fovYRad * 0.5);
  const rangeInv = 1.0 / (near - far);

  out.fill(0);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = far * rangeInv;
  out[11] = -1;
  out[14] = near * far * rangeInv;
  return out;
}

export function mat4Translation(x: number, y: number, z: number, out: Mat4 = createMat4()): Mat4 {
  mat4Identity(out);
  out[12] = x;
  out[13] = y;
  out[14] = z;
  return out;
}

export function mat4Scale(sx: number, sy: number, sz: number, out: Mat4 = createMat4()): Mat4 {
  mat4Identity(out);
  out[0] = sx;
  out[5] = sy;
  out[10] = sz;
  return out;
}

export function mat4RotationX(rad: number, out: Mat4 = createMat4()): Mat4 {
  mat4Identity(out);
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  out[5] = c;
  out[6] = s;
  out[9] = -s;
  out[10] = c;
  return out;
}

export function mat4RotationY(rad: number, out: Mat4 = createMat4()): Mat4 {
  mat4Identity(out);
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  out[0] = c;
  out[2] = -s;
  out[8] = s;
  out[10] = c;
  return out;
}

export function mat4RotationZ(rad: number, out: Mat4 = createMat4()): Mat4 {
  mat4Identity(out);
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  out[0] = c;
  out[1] = s;
  out[4] = -s;
  out[5] = c;
  return out;
}
