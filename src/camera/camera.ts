import { FOV_Y_RAD, LOCKED_PITCH } from '../config/renderConfig.ts';
import {
  createMat4,
  mat4Multiply,
  mat4Perspective,
  mat4RotationX,
  mat4Translation,
  type Mat4,
} from '../math.ts';

export class CameraController {
  cameraZ = 4.2;
  visibleHalfW = 2.4;
  visibleHalfH = 1.35;

  readonly modelMat: Mat4 = createMat4();
  readonly mvpMat: Mat4 = createMat4();

  private readonly projMat: Mat4 = createMat4();
  private readonly viewMat: Mat4 = createMat4();
  private readonly vpMat: Mat4 = createMat4();
  private readonly transMat: Mat4 = createMat4();
  private readonly rotXMat: Mat4 = createMat4();

  private readonly logoHalfW: number;
  private readonly logoHalfH: number;

  constructor(logoHalfW: number, logoHalfH: number) {
    this.logoHalfW = logoHalfW;
    this.logoHalfH = logoHalfH;
  }

  updateMetrics(width: number, height: number): void {
    const aspect = width / Math.max(1, height);
    const tanHalfFov = Math.tan(FOV_Y_RAD * 0.5);
    const widthFill = aspect > 1.0 ? 0.54 : 0.80;
    const heightFill = 0.50;

    this.cameraZ = Math.max(
      this.logoHalfW / (tanHalfFov * aspect * widthFill),
      this.logoHalfH / (tanHalfFov * heightFill),
    );
    this.visibleHalfH = this.cameraZ * tanHalfFov;
    this.visibleHalfW = this.visibleHalfH * aspect;
  }

  updateMatrices(width: number, height: number, modelX: number, shakeX: number, shakeY: number): void {
    const aspect = width / Math.max(1, height);
    mat4Perspective(FOV_Y_RAD, aspect, 0.1, 40.0, this.projMat);
    mat4Translation(-shakeX, -shakeY, -this.cameraZ, this.viewMat);
    mat4Multiply(this.projMat, this.viewMat, this.vpMat);

    mat4RotationX(LOCKED_PITCH, this.rotXMat);
    mat4Translation(modelX, 0, 0, this.transMat);
    mat4Multiply(this.transMat, this.rotXMat, this.modelMat);
    mat4Multiply(this.vpMat, this.modelMat, this.mvpMat);
  }
}
