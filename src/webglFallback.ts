import { VERTEX_STRIDE_BYTES, type LogoGeometryData, type MeshBuffers } from './geometry/ltsLogo.ts';
import {
  SKILL_INSTANCE_BYTES,
  SKILL_INSTANCE_FLOATS,
  type LogoRenderer,
  type SceneFrameState,
  type SkillRenderResources,
} from './renderer.ts';

import bgVsSrc from './shaders/webgl/bg.vert?raw';
import bgFragBody from './shaders/webgl/bg.frag?raw';
import commonGlsl from './shaders/webgl/common.glsl?raw';
import logoVsSrc from './shaders/webgl/logo.vert?raw';
import glassBackFragBody from './shaders/webgl/glassBack.frag?raw';
import glassFrontFragBody from './shaders/webgl/glassFront.frag?raw';
import skillVsSrc from './shaders/webgl/skill.vert?raw';
import skillBackFragBody from './shaders/webgl/skillBack.frag?raw';
import skillFrontFragBody from './shaders/webgl/skillFront.frag?raw';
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

interface SkillProgramUniforms {
  uCameraPos: WebGLUniformLocation | null;
  uMotion: WebGLUniformLocation | null;
  uHdrPass: WebGLUniformLocation | null;
  uSkillIcons: WebGLUniformLocation | null;
}

function buildFragmentSource(body: string): string {
  return `#version 300 es\nprecision highp float;\nprecision highp sampler2DArray;\n${commonGlsl}\n${body}`;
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

function getWebGL2Context(canvas: HTMLCanvasElement): WebGL2RenderingContext | null {
  const attempts: WebGLContextAttributes[] = [
    {
      antialias: false,
      alpha: false,
      depth: true,
      preserveDrawingBuffer: true,
      powerPreference: 'low-power',
    },
    {
      antialias: false,
      alpha: false,
      depth: true,
      preserveDrawingBuffer: true,
    },
  ];
  for (const attrs of attempts) {
    const ctx = canvas.getContext('webgl2', attrs);
    if (ctx) return ctx;
  }
  return canvas.getContext('webgl2');
}

export function createWebGL2Renderer(
  canvas: HTMLCanvasElement,
  logoGeo: LogoGeometryData,
  callbacks?: WebGL2Callbacks,
  skillResources?: SkillRenderResources,
): LogoRenderer | null {
  const glCtx = getWebGL2Context(canvas);
  if (!glCtx) return null;
  const gl: WebGL2RenderingContext = glCtx;

  const glassGeo = logoGeo.glass;
  const indexCount = glassGeo.indices.length;
  const hasSkills = Boolean(skillResources && skillResources.atlas.layerCount > 0);
  const hasTray = Boolean(hasSkills && skillResources?.trayGeo);
  let skillsReady = false;
  const skillIndexCount = hasSkills ? skillResources!.tileGeo.indices.length : 0;
  const trayIndexCount = hasTray ? skillResources!.trayGeo!.indices.length : 0;
  const skillInstanceCapacity = hasSkills ? skillResources!.atlas.layerCount : 0;

  let disposed = false;
  let contextLost = gl.isContextLost();

  let bgProgram: WebGLProgram | null = null;
  let backProgram: WebGLProgram | null = null;
  let frontProgram: WebGLProgram | null = null;
  let skillBackProgram: WebGLProgram | null = null;
  let skillFrontProgram: WebGLProgram | null = null;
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
  let skillBackUniforms: SkillProgramUniforms = {
    uCameraPos: null,
    uMotion: null,
    uHdrPass: null,
    uSkillIcons: null,
  };
  let skillFrontUniforms: SkillProgramUniforms = {
    uCameraPos: null,
    uMotion: null,
    uHdrPass: null,
    uSkillIcons: null,
  };
  let compositeUniforms: CompositeProgramUniforms = { uSceneTex: null };

  let quadVao: WebGLVertexArrayObject | null = null;
  let logoVao: WebGLVertexArrayObject | null = null;
  let vbo: WebGLBuffer | null = null;
  let ibo: WebGLBuffer | null = null;
  let skillVao: WebGLVertexArrayObject | null = null;
  let skillVbo: WebGLBuffer | null = null;
  let skillIbo: WebGLBuffer | null = null;
  let skillInstanceVbo: WebGLBuffer | null = null;
  let trayVao: WebGLVertexArrayObject | null = null;
  let trayVbo: WebGLBuffer | null = null;
  let trayIbo: WebGLBuffer | null = null;
  let trayInstanceVbo: WebGLBuffer | null = null;
  let skillIconArrayTex: WebGLTexture | null = null;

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

  function resetGlHandles(): void {
    hdrFbo = null;
    hdrColorTex = null;
    hdrDepthRb = null;
    bgProgram = null;
    backProgram = null;
    frontProgram = null;
    skillBackProgram = null;
    skillFrontProgram = null;
    compositeProgram = null;
    quadVao = null;
    logoVao = null;
    vbo = null;
    ibo = null;
    skillVao = null;
    skillVbo = null;
    skillIbo = null;
    skillInstanceVbo = null;
    trayVao = null;
    trayVbo = null;
    trayIbo = null;
    trayInstanceVbo = null;
    skillIconArrayTex = null;
    skillsReady = false;
  }

  function destroyGlObjects(): void {
    destroyHdrFbo();
    if (bgProgram) gl.deleteProgram(bgProgram);
    if (backProgram) gl.deleteProgram(backProgram);
    if (frontProgram) gl.deleteProgram(frontProgram);
    if (skillBackProgram) gl.deleteProgram(skillBackProgram);
    if (skillFrontProgram) gl.deleteProgram(skillFrontProgram);
    if (compositeProgram) gl.deleteProgram(compositeProgram);
    if (quadVao) gl.deleteVertexArray(quadVao);
    if (logoVao) gl.deleteVertexArray(logoVao);
    if (vbo) gl.deleteBuffer(vbo);
    if (ibo) gl.deleteBuffer(ibo);
    if (skillVao) gl.deleteVertexArray(skillVao);
    if (skillVbo) gl.deleteBuffer(skillVbo);
    if (skillIbo) gl.deleteBuffer(skillIbo);
    if (skillInstanceVbo) gl.deleteBuffer(skillInstanceVbo);
    if (trayVao) gl.deleteVertexArray(trayVao);
    if (trayVbo) gl.deleteBuffer(trayVbo);
    if (trayIbo) gl.deleteBuffer(trayIbo);
    if (trayInstanceVbo) gl.deleteBuffer(trayInstanceVbo);
    if (skillIconArrayTex) gl.deleteTexture(skillIconArrayTex);
    resetGlHandles();
  }

  function bindMeshAttributes(): void {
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
  }

  function createSkillVaoSet(meshData: MeshBuffers, instanceCapacity: number) {
    const meshVao = gl.createVertexArray();
    const meshVbo = gl.createBuffer();
    const meshIbo = gl.createBuffer();
    const instVbo = gl.createBuffer();
    if (!meshVao || !meshVbo || !meshIbo || !instVbo) {
      if (meshVao) gl.deleteVertexArray(meshVao);
      if (meshVbo) gl.deleteBuffer(meshVbo);
      if (meshIbo) gl.deleteBuffer(meshIbo);
      if (instVbo) gl.deleteBuffer(instVbo);
      return null;
    }

    gl.bindVertexArray(meshVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, meshVbo);
    gl.bufferData(gl.ARRAY_BUFFER, meshData.vertices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, meshIbo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, meshData.indices, gl.STATIC_DRAW);
    bindMeshAttributes();

    gl.bindBuffer(gl.ARRAY_BUFFER, instVbo);
    gl.bufferData(gl.ARRAY_BUFFER, instanceCapacity * SKILL_INSTANCE_BYTES, gl.DYNAMIC_DRAW);
    for (let loc = 5; loc <= 14; loc++) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, SKILL_INSTANCE_BYTES, (loc - 5) * 16);
      gl.vertexAttribDivisor(loc, 1);
    }
    gl.bindVertexArray(null);
    return { vao: meshVao, vbo: meshVbo, ibo: meshIbo, instanceVbo: instVbo };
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

  function getSkillUniforms(program: WebGLProgram): SkillProgramUniforms {
    return {
      uCameraPos: gl.getUniformLocation(program, 'uCameraPos'),
      uMotion: gl.getUniformLocation(program, 'uMotion'),
      uHdrPass: gl.getUniformLocation(program, 'uHdrPass'),
      uSkillIcons: gl.getUniformLocation(program, 'uSkillIcons'),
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

    if (hasSkills) {
      const pSkillBack = createProgram(gl, skillVsSrc, buildFragmentSource(skillBackFragBody));
      const pSkillFront = createProgram(gl, skillVsSrc, buildFragmentSource(skillFrontFragBody));
      if (pSkillBack && pSkillFront) {
        skillBackProgram = pSkillBack;
        skillFrontProgram = pSkillFront;
        skillBackUniforms = getSkillUniforms(pSkillBack);
        skillFrontUniforms = getSkillUniforms(pSkillFront);
        skillsReady = true;
      } else {
        if (pSkillBack) gl.deleteProgram(pSkillBack);
        if (pSkillFront) gl.deleteProgram(pSkillFront);
        console.warn('[WebGL2] Skill shaders failed to compile; continuing with logo only.');
        skillsReady = false;
      }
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
    bindMeshAttributes();

    if (skillsReady && skillResources) {
      const skillSet = createSkillVaoSet(skillResources.tileGeo, skillInstanceCapacity);
      skillIconArrayTex = gl.createTexture();
      if (!skillSet || !skillIconArrayTex) {
        if (skillSet) {
          gl.deleteVertexArray(skillSet.vao);
          gl.deleteBuffer(skillSet.vbo);
          gl.deleteBuffer(skillSet.ibo);
          gl.deleteBuffer(skillSet.instanceVbo);
        }
        if (skillIconArrayTex) gl.deleteTexture(skillIconArrayTex);
        skillVao = null;
        skillVbo = null;
        skillIbo = null;
        skillInstanceVbo = null;
        skillIconArrayTex = null;
        skillsReady = false;
      } else {
        skillVao = skillSet.vao;
        skillVbo = skillSet.vbo;
        skillIbo = skillSet.ibo;
        skillInstanceVbo = skillSet.instanceVbo;

        const { atlas } = skillResources;
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, skillIconArrayTex);
        gl.texStorage3D(
          gl.TEXTURE_2D_ARRAY,
          atlas.mipLevels,
          gl.SRGB8_ALPHA8,
          atlas.size,
          atlas.size,
          atlas.layerCount,
        );
        for (let layer = 0; layer < atlas.layerCount; layer++) {
          const mips = atlas.layers[layer];
          for (let mip = 0; mip < atlas.mipLevels; mip++) {
            const mipCanvas = mips[mip];
            gl.texSubImage3D(
              gl.TEXTURE_2D_ARRAY,
              mip,
              0,
              0,
              layer,
              mipCanvas.width,
              mipCanvas.height,
              1,
              gl.RGBA,
              gl.UNSIGNED_BYTE,
              mipCanvas,
            );
          }
        }
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);

        if (hasTray && skillResources.trayGeo) {
          const traySet = createSkillVaoSet(skillResources.trayGeo, 1);
          if (traySet) {
            trayVao = traySet.vao;
            trayVbo = traySet.vbo;
            trayIbo = traySet.ibo;
            trayInstanceVbo = traySet.instanceVbo;
          }
        }
      }
    }

    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);

    // Direct sRGB framebuffer avoids 16-bit half-float FBO + Pass 4 composite overhead on software drivers.
    hdrFboCapable = false;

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

  function bindSkillUniforms(
    uniforms: SkillProgramUniforms,
    frame: SceneFrameState,
    width: number,
    height: number,
    hdrFlag: number,
  ): void {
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
    resetGlHandles();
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

      // Pass 3b: Instanced Liquid Glass Skill Tiles (+ optional Studying crystal tray)
      const activeSkillCount =
        skillsReady &&
        skillBackProgram &&
        skillFrontProgram &&
        skillVao &&
        skillInstanceVbo &&
        skillIconArrayTex &&
        frame.skillInstances &&
        frame.skillCount &&
        frame.skillCount > 0
          ? Math.min(frame.skillCount, skillInstanceCapacity)
          : 0;
      const activeTray = Boolean(
        skillsReady &&
          hasTray &&
          skillBackProgram &&
          skillFrontProgram &&
          trayVao &&
          trayInstanceVbo &&
          skillIconArrayTex &&
          frame.trayInstance &&
          frame.trayInstance.length >= SKILL_INSTANCE_FLOATS,
      );

      if (skillBackProgram && skillFrontProgram && skillIconArrayTex && (activeTray || activeSkillCount > 0)) {
        const backProg = skillBackProgram;
        const frontProg = skillFrontProgram;
        const iconTex = skillIconArrayTex;
        const drawSkillMesh = (
          vao: WebGLVertexArrayObject,
          instVbo: WebGLBuffer,
          instData: Float32Array,
          idxCount: number,
          instCount: number,
        ) => {
          gl.bindBuffer(gl.ARRAY_BUFFER, instVbo);
          gl.bufferSubData(gl.ARRAY_BUFFER, 0, instData, 0, instCount * SKILL_INSTANCE_FLOATS);
          gl.bindBuffer(gl.ARRAY_BUFFER, null);

          gl.bindVertexArray(vao);

          gl.depthMask(false);
          gl.cullFace(gl.FRONT);
          gl.disable(gl.BLEND);
          gl.useProgram(backProg);
          bindSkillUniforms(skillBackUniforms, frame, targetW, targetH, hdrFlag);
          gl.drawElementsInstanced(gl.TRIANGLES, idxCount, gl.UNSIGNED_INT, 0, instCount);

          gl.depthMask(true);
          gl.cullFace(gl.BACK);
          gl.enable(gl.BLEND);
          if (useHdr) {
            gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
          } else {
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
          }
          gl.useProgram(frontProg);
          bindSkillUniforms(skillFrontUniforms, frame, targetW, targetH, hdrFlag);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D_ARRAY, iconTex);
          gl.uniform1i(skillFrontUniforms.uSkillIcons, 0);
          gl.drawElementsInstanced(gl.TRIANGLES, idxCount, gl.UNSIGNED_INT, 0, instCount);
          gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
        };

        if (activeTray && trayVao && trayInstanceVbo && frame.trayInstance) {
          drawSkillMesh(trayVao, trayInstanceVbo, frame.trayInstance, trayIndexCount, 1);
        }
        if (activeSkillCount > 0 && skillVao && skillInstanceVbo && frame.skillInstances) {
          drawSkillMesh(skillVao, skillInstanceVbo, frame.skillInstances, skillIndexCount, activeSkillCount);
        }
      }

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
        resetGlHandles();
      }
    },
  };
}
