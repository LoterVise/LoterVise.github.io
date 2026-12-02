import { FOV_Y_RAD, LOCKED_PITCH } from '../config/renderConfig.ts';
import {
  createMat4,
  mat4Multiply,
  mat4Perspective,
  mat4RotationX,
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
}
