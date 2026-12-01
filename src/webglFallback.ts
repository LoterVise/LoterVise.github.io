import { VERTEX_STRIDE_BYTES, type LogoGeometryData } from './geometry/ltsLogo.ts';
import type { LogoRenderer, SceneFrameState } from './renderer.ts';

import bgVsSrc from './shaders/webgl/bg.vert?raw';
import bgFragBody from './shaders/webgl/bg.frag?raw';
import commonGlsl from './shaders/webgl/common.glsl?raw';
import logoVsSrc from './shaders/webgl/logo.vert?raw';
import glassBackFragBody from './shaders/webgl/glassBack.frag?raw';
import glassFrontFragBody from './shaders/webgl/glassFront.frag?raw';
import compositeVsSrc from './shaders/webgl/composite.vert?raw';
import compositeFragBody from './shaders/webgl/composite.frag?raw';

export interface WebGL2Callbacks {
  onContextLost?: () => void;
  onContextRestored?: () => void;
}

interface LogoProgramUniforms {
  uMvp: WebGLUniformLocation | null;
  uModel: WebGLUniformLocation | null;
  uCameraPos: WebGLUniformLocation | null;
  uMotion: WebGLUniformLocation | null;
  uHdrPass: WebGLUniformLocation | null;
}

interface BgProgramUniforms {
  uResolution: WebGLUniformLocation | null;
  uShakeNdc: WebGLUniformLocation | null;
  uHdrPass: WebGLUniformLocation | null;
}

interface CompositeProgramUniforms {
  uSceneTex: WebGLUniformLocation | null;
}

function buildFragmentSource(body: string): string {
  return `#version 300 es\nprecision highp float;\n${commonGlsl}\n${body}`;
}

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.error('WebGL2 shader compile error:', gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createProgram(
  gl: WebGL2RenderingContext,
  vsSrc: string,
  fsSrc: string,
): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error('WebGL2 program link error:', gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

export function createWebGL2Renderer(
  canvas: HTMLCanvasElement,
  logoGeo: LogoGeometryData,
  callbacks?: WebGL2Callbacks,
): LogoRenderer | null {
  const glCtx = canvas.getContext('webgl2', {
    antialias: true,
    alpha: false,
    depth: true,
    powerPreference: 'high-performance',
  });
  if (!glCtx) return null;
  const gl: WebGL2RenderingContext = glCtx;

  const glassGeo = logoGeo.glass;
  const indexCount = glassGeo.indices.length;

  let disposed = false;
  let contextLost = gl.isContextLost();

  let bgProgram: WebGLProgram | null = null;
  let backProgram: WebGLProgram | null = null;
  let frontProgram: WebGLProgram | null = null;
  let compositeProgram: WebGLProgram | null = null;

  let bgUniforms: BgProgramUniforms = { uResolution: null, uShakeNdc: null, uHdrPass: null };
  let backUniforms: LogoProgramUniforms = {
    uMvp: null,
    uModel: null,
    uCameraPos: null,
    uMotion: null,
    uHdrPass: null,
  };
  let frontUniforms: LogoProgramUniforms = {
    uMvp: null,
    uModel: null,
    uCameraPos: null,
    uMotion: null,
    uHdrPass: null,
  };
  let compositeUniforms: CompositeProgramUniforms = { uSceneTex: null };

  let quadVao: WebGLVertexArrayObject | null = null;
  let logoVao: WebGLVertexArrayObject | null = null;
  let vbo: WebGLBuffer | null = null;
  let ibo: WebGLBuffer | null = null;

  let hdrFboCapable = false;
  let hdrFbo: WebGLFramebuffer | null = null;
  let hdrColorTex: WebGLTexture | null = null;
  let hdrDepthRb: WebGLRenderbuffer | null = null;

  let curWidth = 0;
  let curHeight = 0;
  let pendingWidth = Math.floor(canvas.width);
  let pendingHeight = Math.floor(canvas.height);
  let needsResize = true;

  function destroyHdrFbo(): void {
    if (hdrFbo) {
      gl.deleteFramebuffer(hdrFbo);
      hdrFbo = null;
    }
    if (hdrColorTex) {
      gl.deleteTexture(hdrColorTex);
      hdrColorTex = null;
    }
    if (hdrDepthRb) {
      gl.deleteRenderbuffer(hdrDepthRb);
      hdrDepthRb = null;
    }
  }

  function destroyGlObjects(): void {
    destroyHdrFbo();
    if (bgProgram) {
      gl.deleteProgram(bgProgram);
      bgProgram = null;
    }
    if (backProgram) {
      gl.deleteProgram(backProgram);
      backProgram = null;
    }
    if (frontProgram) {
      gl.deleteProgram(frontProgram);
      frontProgram = null;
    }
    if (compositeProgram) {
      gl.deleteProgram(compositeProgram);
      compositeProgram = null;
    }
    if (quadVao) {
      gl.deleteVertexArray(quadVao);
      quadVao = null;
    }
    if (logoVao) {
      gl.deleteVertexArray(logoVao);
      logoVao = null;
    }
    if (vbo) {
      gl.deleteBuffer(vbo);
      vbo = null;
    }
    if (ibo) {
      gl.deleteBuffer(ibo);
      ibo = null;
    }
  }

  function getLogoUniforms(program: WebGLProgram): LogoProgramUniforms {
    return {
      uMvp: gl.getUniformLocation(program, 'uMvp'),
      uModel: gl.getUniformLocation(program, 'uModel'),
      uCameraPos: gl.getUniformLocation(program, 'uCameraPos'),
      uMotion: gl.getUniformLocation(program, 'uMotion'),
      uHdrPass: gl.getUniformLocation(program, 'uHdrPass'),
    };
  }

  function initResources(): boolean {
    destroyGlObjects();

    const pBg = createProgram(gl, bgVsSrc, buildFragmentSource(bgFragBody));
    const pBack = createProgram(gl, logoVsSrc, buildFragmentSource(glassBackFragBody));
    const pFront = createProgram(gl, logoVsSrc, buildFragmentSource(glassFrontFragBody));
    const pComposite = createProgram(gl, compositeVsSrc, buildFragmentSource(compositeFragBody));

    bgProgram = pBg;
    backProgram = pBack;
    frontProgram = pFront;
    compositeProgram = pComposite;

    if (!pBg || !pBack || !pFront || !pComposite) {
      destroyGlObjects();
      return false;
    }

    bgUniforms = {
      uResolution: gl.getUniformLocation(pBg, 'uResolution'),
      uShakeNdc: gl.getUniformLocation(pBg, 'uShakeNdc'),
      uHdrPass: gl.getUniformLocation(pBg, 'uHdrPass'),
    };
    backUniforms = getLogoUniforms(pBack);
    frontUniforms = getLogoUniforms(pFront);
    compositeUniforms = {
      uSceneTex: gl.getUniformLocation(pComposite, 'uSceneTex'),
    };

    quadVao = gl.createVertexArray();
    logoVao = gl.createVertexArray();
    vbo = gl.createBuffer();
    ibo = gl.createBuffer();
    if (!quadVao || !logoVao || !vbo || !ibo) {
      destroyGlObjects();
      return false;
    }

    gl.bindVertexArray(logoVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, glassGeo.vertices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, glassGeo.indices, gl.STATIC_DRAW);

    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, VERTEX_STRIDE_BYTES, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, VERTEX_STRIDE_BYTES, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, VERTEX_STRIDE_BYTES, 24);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, VERTEX_STRIDE_BYTES, 28);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 1, gl.FLOAT, false, VERTEX_STRIDE_BYTES, 32);

    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);

    hdrFboCapable =
      gl.getExtension('EXT_color_buffer_float') !== null ||
      gl.getExtension('EXT_color_buffer_half_float') !== null;

    curWidth = 0;
    curHeight = 0;
    needsResize = true;
    return true;
  }

  function ensureHdrFbo(width: number, height: number): boolean {
    if (!hdrFboCapable) return false;
    if (hdrFbo && curWidth === width && curHeight === height) return true;

    destroyHdrFbo();

    hdrColorTex = gl.createTexture();
    hdrDepthRb = gl.createRenderbuffer();
    hdrFbo = gl.createFramebuffer();
    if (!hdrColorTex || !hdrDepthRb || !hdrFbo) {
      destroyHdrFbo();
      hdrFboCapable = false;
      return false;
    }

    gl.bindTexture(gl.TEXTURE_2D, hdrColorTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);

    gl.bindRenderbuffer(gl.RENDERBUFFER, hdrDepthRb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);

    gl.bindFramebuffer(gl.FRAMEBUFFER, hdrFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, hdrColorTex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, hdrDepthRb);

    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      destroyHdrFbo();
      hdrFboCapable = false;
      return false;
    }
    return true;
  }

  function bindLogoUniforms(
    uniforms: LogoProgramUniforms,
    frame: SceneFrameState,
    width: number,
    height: number,
    hdrFlag: number,
  ): void {
    gl.uniformMatrix4fv(uniforms.uMvp, false, frame.mvpMat);
    gl.uniformMatrix4fv(uniforms.uModel, false, frame.modelMat);
    gl.uniform4f(uniforms.uCameraPos, frame.cameraX, frame.cameraY, frame.cameraZ, frame.elapsedTime);
    gl.uniform4f(uniforms.uMotion, width, height, frame.shakeNdcX, frame.shakeNdcY);
    gl.uniform1f(uniforms.uHdrPass, hdrFlag);
  }

  if (!initResources()) {
    return null;
  }

  const handleContextLost = (event: Event): void => {
    event.preventDefault();
    if (disposed) return;
    contextLost = true;
    hdrFbo = null;
    hdrColorTex = null;
    hdrDepthRb = null;
    bgProgram = null;
    backProgram = null;
    frontProgram = null;
    compositeProgram = null;
    quadVao = null;
    logoVao = null;
    vbo = null;
    ibo = null;
    callbacks?.onContextLost?.();
  };

  const handleContextRestored = (): void => {
    if (disposed) return;
    if (initResources()) {
      contextLost = false;
      callbacks?.onContextRestored?.();
    }
  };

  canvas.addEventListener('webglcontextlost', handleContextLost);
  canvas.addEventListener('webglcontextrestored', handleContextRestored);

  return {
    backend: 'webgl2',

    resize(width: number, height: number): void {
      if (disposed) return;
      pendingWidth = Math.floor(width);
      pendingHeight = Math.floor(height);
      needsResize = true;
    },

    render(frame: SceneFrameState): void {
      if (disposed || contextLost || gl.isContextLost()) return;
      if (!bgProgram || !backProgram || !frontProgram || !compositeProgram || !quadVao || !logoVao) {
        return;
      }

      const targetW = needsResize ? pendingWidth : curWidth || Math.floor(frame.width);
      const targetH = needsResize ? pendingHeight : curHeight || Math.floor(frame.height);
      if (targetW <= 0 || targetH <= 0) return;

      if (canvas.width !== targetW) canvas.width = targetW;
      if (canvas.height !== targetH) canvas.height = targetH;

      const useHdr = ensureHdrFbo(targetW, targetH);
      curWidth = targetW;
      curHeight = targetH;
      needsResize = false;

      const hdrFlag = useHdr ? 1.0 : 0.0;

      gl.bindFramebuffer(gl.FRAMEBUFFER, useHdr ? hdrFbo : null);
      gl.viewport(0, 0, targetW, targetH);
      gl.colorMask(true, true, true, true);
      gl.depthMask(true);
      gl.clearColor(0, 0, 0, 1);
      gl.clearDepth(1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      // Pass 1: Studio backdrop
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.disable(gl.BLEND);
      gl.disable(gl.CULL_FACE);
      gl.useProgram(bgProgram);
      gl.uniform2f(bgUniforms.uResolution, targetW, targetH);
      gl.uniform2f(bgUniforms.uShakeNdc, frame.shakeNdcX, frame.shakeNdcY);
      gl.uniform1f(bgUniforms.uHdrPass, hdrFlag);
      gl.bindVertexArray(quadVao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // Pass 2: Inner back faces (interior thickness & back refraction)
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.depthMask(false);
      gl.enable(gl.CULL_FACE);
      gl.frontFace(gl.CCW);
      gl.cullFace(gl.FRONT);
      gl.disable(gl.BLEND);
      gl.useProgram(backProgram);
      bindLogoUniforms(backUniforms, frame, targetW, targetH, hdrFlag);
      gl.bindVertexArray(logoVao);
      gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_INT, 0);

      // Pass 3: Front liquid glass shell & internal Gyroid silk fluid
      gl.depthMask(true);
      gl.cullFace(gl.BACK);
      gl.enable(gl.BLEND);
      if (useHdr) {
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      } else {
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      }
      gl.useProgram(frontProgram);
      bindLogoUniforms(frontUniforms, frame, targetW, targetH, hdrFlag);
      gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_INT, 0);

      // Pass 4: Composite linear HDR FBO to sRGB default framebuffer
      if (useHdr && hdrColorTex) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, targetW, targetH);
        gl.disable(gl.DEPTH_TEST);
        gl.depthMask(false);
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);
        gl.useProgram(compositeProgram);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, hdrColorTex);
        gl.uniform1i(compositeUniforms.uSceneTex, 0);
        gl.bindVertexArray(quadVao);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindTexture(gl.TEXTURE_2D, null);
      }

      gl.bindVertexArray(null);
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      canvas.removeEventListener('webglcontextrestored', handleContextRestored);
      if (!gl.isContextLost()) {
        destroyGlObjects();
      } else {
        hdrFbo = null;
        hdrColorTex = null;
        hdrDepthRb = null;
        bgProgram = null;
        backProgram = null;
        frontProgram = null;
        compositeProgram = null;
        quadVao = null;
        logoVao = null;
        vbo = null;
        ibo = null;
      }
    },
  };
}
