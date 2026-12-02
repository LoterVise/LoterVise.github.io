import { FOV_Y_RAD, LOCKED_PITCH } from '../config/renderConfig.ts';
import {
  createMat4,
  mat4Multiply,
  mat4Perspective,
  mat4RotationX,
  mat4RotationY,
  mat4RotationZ,
  mat4Scale,
  mat4Translation,
  type Mat4,
} from '../math.ts';

export class CameraController {
  cameraZ = 4.2;
  visibleHalfW = 2.4;
  visibleHalfH = 1.35;
  aspect = 16 / 9;

  readonly modelMat: Mat4 = createMat4();
  readonly mvpMat: Mat4 = createMat4();

  private readonly projMat: Mat4 = createMat4();
  private readonly viewMat: Mat4 = createMat4();
  private readonly vpMat: Mat4 = createMat4();
  private readonly transMat: Mat4 = createMat4();
  private readonly rotXMat: Mat4 = createMat4();
  private readonly scaleMat: Mat4 = createMat4();
  private readonly rotScaleMat: Mat4 = createMat4();
  private readonly tileRotYMat: Mat4 = createMat4();
  private readonly tileRotZMat: Mat4 = createMat4();
  private readonly tileWorkAMat: Mat4 = createMat4();
  private readonly tileWorkBMat: Mat4 = createMat4();

  private readonly logoHalfW: number;
  private readonly logoHalfH: number;

  constructor(logoHalfW: number, logoHalfH: number) {
    this.logoHalfW = logoHalfW;
    this.logoHalfH = logoHalfH;
  }

  updateMetrics(width: number, height: number): void {
    this.aspect = width / Math.max(1, height);
    const tanHalfFov = Math.tan(FOV_Y_RAD * 0.5);
    const widthFill = this.aspect > 1.0 ? 0.54 : 0.80;
    const heightFill = 0.50;

    this.cameraZ = Math.max(
      this.logoHalfW / (tanHalfFov * this.aspect * widthFill),
      this.logoHalfH / (tanHalfFov * heightFill),
    );
    this.visibleHalfH = this.cameraZ * tanHalfFov;
    this.visibleHalfW = this.visibleHalfH * this.aspect;
  }

  updateMatrices(
    width: number,
    height: number,
    modelX: number,
    modelY: number,
    modelScale: number,
    shakeX: number,
    shakeY: number,
  ): void {
    const aspect = width / Math.max(1, height);
    mat4Perspective(FOV_Y_RAD, aspect, 0.1, 40.0, this.projMat);
    mat4Translation(-shakeX, -shakeY, -this.cameraZ, this.viewMat);
    mat4Multiply(this.projMat, this.viewMat, this.vpMat);

    mat4Scale(modelScale, modelScale, modelScale, this.scaleMat);
    mat4RotationX(LOCKED_PITCH, this.rotXMat);
    mat4Multiply(this.rotXMat, this.scaleMat, this.rotScaleMat);
    mat4Translation(modelX, modelY, 0, this.transMat);
    mat4Multiply(this.transMat, this.rotScaleMat, this.modelMat);
    mat4Multiply(this.vpMat, this.modelMat, this.mvpMat);
  }

  /** Normalized viewport top percentage [0..100] just beneath the lifted logo bottom edge. */
  getLogoBottomViewportPercent(modelY: number, modelScale: number): number {
    const bottomWorldY = modelY - this.logoHalfH * modelScale;
    const ndcY = bottomWorldY / Math.max(0.001, this.visibleHalfH);
    return Math.max(12, Math.min(75, (0.5 - 0.5 * ndcY) * 100));
  }

  /**
   * Computes a skill tile's model and MVP matrices in-place without allocations.
   * Requires `updateMatrices` to have been called for the current frame.
   */
  writeTileMatrices(
    x: number,
    y: number,
    z: number,
    scale: number,
    rotX: number,
    rotY: number,
    rotZ: number,
    outBuffer: Float32Array,
    mvpOffset: number,
    modelOffset: number,
  ): void {
    mat4Scale(scale, scale, scale, this.scaleMat);
    mat4RotationX(rotX, this.rotXMat);
    mat4RotationY(rotY, this.tileRotYMat);
    mat4RotationZ(rotZ, this.tileRotZMat);

    mat4Multiply(this.rotXMat, this.scaleMat, this.tileWorkAMat);
    mat4Multiply(this.tileRotYMat, this.tileWorkAMat, this.tileWorkBMat);
    mat4Multiply(this.tileRotZMat, this.tileWorkBMat, this.tileWorkAMat);

    mat4Translation(x, y, z, this.transMat);
    mat4Multiply(this.transMat, this.tileWorkAMat, this.tileWorkBMat);
    outBuffer.set(this.tileWorkBMat, modelOffset);

    mat4Multiply(this.vpMat, this.tileWorkBMat, this.tileWorkAMat);
    outBuffer.set(this.tileWorkAMat, mvpOffset);
  }

  /** Projects a square tile at z = 0 into viewport CSS pixels for interactive hit targets. */
  projectWorldRectToCss(
    worldX: number,
    worldY: number,
    worldSize: number,
    cssWidth: number,
    cssHeight: number,
  ): { left: number; top: number; size: number } {
    const ndcX = worldX / Math.max(0.001, this.visibleHalfW);
    const ndcY = worldY / Math.max(0.001, this.visibleHalfH);
    const size = (worldSize / Math.max(0.001, this.visibleHalfH)) * 0.5 * cssHeight;
    const cx = (0.5 + 0.5 * ndcX) * cssWidth;
    const cy = (0.5 - 0.5 * ndcY) * cssHeight;
    return {
      left: cx - size * 0.5,
      top: cy - size * 0.5,
      size,
    };
  }
}
