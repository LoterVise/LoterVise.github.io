import bgShaderCode from './bgShader.wgsl?raw';
import {
  BLOOM_FILTER_RADIUS,
  BLOOM_INTENSITY,
  BLOOM_KNEE,
  BLOOM_LEVELS,
  BLOOM_SCATTER,
  BLOOM_THRESHOLD,
  SAMPLE_COUNT,
} from './config/renderConfig.ts';
import { VERTEX_STRIDE_BYTES, type LogoGeometryData, type MeshBuffers } from './geometry/ltsLogo.ts';
import postShaderCode from './postprocess.wgsl?raw';
import logoShaderCode from './shader.wgsl?raw';
import skillShaderCode from './skillShader.wgsl?raw';
import type { SkillIconAtlas } from './ui/skillAtlas.ts';

export const SKILL_INSTANCE_FLOATS = 40;
export const SKILL_INSTANCE_BYTES = SKILL_INSTANCE_FLOATS * 4;

export interface SkillRenderResources {
  tileGeo: MeshBuffers;
  trayGeo?: MeshBuffers;
  atlas: SkillIconAtlas;
}

export interface SceneFrameState {
  width: number;
  height: number;
  mvpMat: Float32Array;
  modelMat: Float32Array;
  cameraX: number;
  cameraY: number;
  cameraZ: number;
  elapsedTime: number;
  shakeNdcX: number;
  shakeNdcY: number;
  skillInstances?: Float32Array;
  skillCount?: number;
  trayInstance?: Float32Array;
}

export interface LogoRenderer {
  readonly backend: 'webgpu';
  resize(width: number, height: number): void;
  render(frame: SceneFrameState): void;
  dispose(): void;
}

export interface WebGPUInitResult {
  renderer: LogoRenderer | null;
  reason?: string;
}

const HDR_FORMAT: GPUTextureFormat = 'rgba16float';

function createGpuMesh(device: GPUDevice, data: MeshBuffers) {
  const vertexBuffer = device.createBuffer({
    size: data.vertices.byteLength,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(vertexBuffer, 0, data.vertices as Float32Array<ArrayBuffer>);

  const indexBuffer = device.createBuffer({
    size: data.indices.byteLength,
    usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(indexBuffer, 0, data.indices as Uint32Array<ArrayBuffer>);

  return {
    vertexBuffer,
    indexBuffer,
    indexCount: data.indices.length,
  };
}

async function acquireAdapter(): Promise<{ adapter: GPUAdapter | null; attempts: string[] }> {
  const attempts: string[] = [];
  const optionsList: Array<{ label: string; opts?: GPURequestAdapterOptions }> = [
    { label: 'default' },
    { label: 'high-performance', opts: { powerPreference: 'high-performance' } },
    { label: 'low-power', opts: { powerPreference: 'low-power' } },
    { label: 'fallback-adapter', opts: { forceFallbackAdapter: true } },
  ];

  for (const entry of optionsList) {
    try {
      const adapter = await navigator.gpu.requestAdapter(entry.opts);
      if (adapter) {
        return { adapter, attempts };
      }
      attempts.push(`${entry.label}: null`);
    } catch (err) {
      attempts.push(`${entry.label}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return { adapter: null, attempts };
}

async function assertShaderCompiled(label: string, mod: GPUShaderModule) {
  const info = await mod.getCompilationInfo();
  const errors = info.messages.filter((m) => m.type === 'error');
  if (errors.length > 0) {
    const details = errors.map((e) => `line ${e.lineNum}: ${e.message}`).join('; ');
    throw new Error(`WGSL shader "${label}" compilation failed: ${details}`);
  }
}

export async function createWebGPURenderer(
  canvas: HTMLCanvasElement,
  logoGeo: LogoGeometryData,
  onDeviceLost?: (reason: string) => void,
  skillResources?: SkillRenderResources,
): Promise<WebGPUInitResult> {
  if (!navigator.gpu) {
    return {
      renderer: null,
      reason: 'Браузер не підтримує WebGPU (`navigator.gpu` відсутній).',
    };
  }

  const { adapter, attempts } = await acquireAdapter();
  if (!adapter) {
    console.warn('[WebGPU] requestAdapter returned null for all attempts:', attempts);
    return {
      renderer: null,
      reason:
        'Не вдалося отримати GPU-адаптер для WebGPU (перевірте апаратне прискорення в браузері або chrome://gpu).',
    };
  }

  let device: GPUDevice;
  try {
    device = await adapter.requestDevice();
  } catch (err) {
    return {
      renderer: null,
      reason: `Не вдалося створити WebGPU-пристрій: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const onUncapturedError = (event: Event) => {
    const gpuErr = (event as GPUUncapturedErrorEvent).error;
    console.error('[WebGPU uncaptured error]', gpuErr.message);
  };
  device.addEventListener('uncapturederror', onUncapturedError);

  let context: GPUCanvasContext | null = null;
  const format = navigator.gpu.getPreferredCanvasFormat();
  const isSrgbSwapchain = format.endsWith('-srgb') ? 1.0 : 0.0;

  const glassMesh = createGpuMesh(device, logoGeo.glass);
  const hasSkills = Boolean(skillResources && skillResources.atlas.layerCount > 0);
  const tileMesh = skillResources && hasSkills ? createGpuMesh(device, skillResources.tileGeo) : null;
  const hasTray = Boolean(hasSkills && skillResources?.trayGeo);
  const trayMesh = hasTray ? createGpuMesh(device, skillResources!.trayGeo!) : null;

  // 16-byte aligned BgUniforms: resolution(2) + shakeNdc(2) = 4 floats
  const bgUniformData = new Float32Array(4);
  const bgUniformBuffer = device.createBuffer({
    size: bgUniformData.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });

  const logoUniformData = new Float32Array(40);
  const logoUniformBuffer = device.createBuffer({
    size: logoUniformData.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });

  const skillSceneUniformData = new Float32Array(8);
  const skillSceneUniformBuffer = hasSkills
    ? device.createBuffer({
        size: skillSceneUniformData.byteLength,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      })
    : null;
  const skillInstanceCapacity = hasSkills ? skillResources!.atlas.layerCount : 0;
  const skillInstanceBuffer = hasSkills
    ? device.createBuffer({
        size: skillInstanceCapacity * SKILL_INSTANCE_BYTES,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      })
    : null;
  const trayInstanceBuffer = hasTray
    ? device.createBuffer({
        size: SKILL_INSTANCE_BYTES,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      })
    : null;

  let skillIconsTex: GPUTexture | null = null;
  let skillIconsView: GPUTextureView | null = null;
  if (hasSkills && skillResources) {
    const { atlas } = skillResources;
    skillIconsTex = device.createTexture({
      size: [atlas.size, atlas.size, atlas.layerCount],
      mipLevelCount: atlas.mipLevels,
      dimension: '2d',
      format: 'rgba8unorm-srgb',
      usage:
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_DST |
        GPUTextureUsage.RENDER_ATTACHMENT,
    });
    for (let layerIdx = 0; layerIdx < atlas.layerCount; layerIdx++) {
      const mips = atlas.layers[layerIdx];
      for (let mip = 0; mip < atlas.mipLevels; mip++) {
        const mipCanvas = mips[mip];
        device.queue.copyExternalImageToTexture(
          { source: mipCanvas },
          { texture: skillIconsTex, mipLevel: mip, origin: [0, 0, layerIdx] },
          [mipCanvas.width, mipCanvas.height],
        );
      }
    }
    skillIconsView = skillIconsTex.createView({
      dimension: '2d-array',
      baseMipLevel: 0,
      mipLevelCount: atlas.mipLevels,
      baseArrayLayer: 0,
      arrayLayerCount: atlas.layerCount,
    });
  }

  const postUniformData = new Float32Array(4);
  const createPostUniformBuffer = () =>
    device.createBuffer({
      size: postUniformData.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

  const prefilterUniformBuffer = createPostUniformBuffer();
  const downsampleUniformBuffers = Array.from({ length: BLOOM_LEVELS - 1 }, createPostUniformBuffer);
  const upsampleUniformBuffers = Array.from({ length: BLOOM_LEVELS - 1 }, createPostUniformBuffer);
  const compositeUniformBuffer = createPostUniformBuffer();

  function destroyStaticResources() {
    glassMesh.vertexBuffer.destroy();
    glassMesh.indexBuffer.destroy();
    tileMesh?.vertexBuffer.destroy();
    tileMesh?.indexBuffer.destroy();
    trayMesh?.vertexBuffer.destroy();
    trayMesh?.indexBuffer.destroy();
    bgUniformBuffer.destroy();
    logoUniformBuffer.destroy();
    skillSceneUniformBuffer?.destroy();
    skillInstanceBuffer?.destroy();
    trayInstanceBuffer?.destroy();
    skillIconsTex?.destroy();
    prefilterUniformBuffer.destroy();
    for (const buf of downsampleUniformBuffers) buf.destroy();
    for (const buf of upsampleUniformBuffers) buf.destroy();
    compositeUniformBuffer.destroy();
  }

  const linearSampler = device.createSampler({
    magFilter: 'linear',
    minFilter: 'linear',
    mipmapFilter: 'linear',
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
  });

  let bgPipeline: GPURenderPipeline;
  let bgBlitPipeline: GPURenderPipeline;
  let glassBackPipeline: GPURenderPipeline;
  let glassFrontPipeline: GPURenderPipeline;
  let skillBackPipeline: GPURenderPipeline | null = null;
  let skillFrontPipeline: GPURenderPipeline | null = null;
  let bloomPrefilterPipeline: GPURenderPipeline;
  let bloomDownsamplePipeline: GPURenderPipeline;
  let bloomUpsamplePipeline: GPURenderPipeline;
  let compositePipeline: GPURenderPipeline;

  let bgBindGroup: GPUBindGroup;
  let logoBindGroupLayout: GPUBindGroupLayout;
  let skillBindGroupLayout: GPUBindGroupLayout | null = null;
  let blitBindGroupLayout: GPUBindGroupLayout;
  let bloomBindGroupLayout: GPUBindGroupLayout;
  let compositeBindGroupLayout: GPUBindGroupLayout;

  try {
    const bgModule = device.createShaderModule({ code: bgShaderCode });
    const logoModule = device.createShaderModule({ code: logoShaderCode });
    const postModule = device.createShaderModule({ code: postShaderCode });
    const skillModule = hasSkills ? device.createShaderModule({ code: skillShaderCode }) : null;
    await Promise.all([
      assertShaderCompiled('bgShader', bgModule),
      assertShaderCompiled('logoShader', logoModule),
      assertShaderCompiled('postprocess', postModule),
      ...(skillModule ? [assertShaderCompiled('skillShader', skillModule)] : []),
    ]);

    const bgBindGroupLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.FRAGMENT,
          buffer: { type: 'uniform' },
        },
      ],
    });
    const bgPipelineLayout = device.createPipelineLayout({
      bindGroupLayouts: [bgBindGroupLayout],
    });

    blitBindGroupLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        {
          binding: 1,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: 'float', viewDimension: '2d' },
        },
      ],
    });
    const blitPipelineLayout = device.createPipelineLayout({
      bindGroupLayouts: [blitBindGroupLayout],
    });

    logoBindGroupLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: 'uniform' },
        },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        {
          binding: 2,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: 'float', viewDimension: '2d' },
        },
      ],
    });
    const logoPipelineLayout = device.createPipelineLayout({
      bindGroupLayouts: [logoBindGroupLayout],
    });

    bloomBindGroupLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        {
          binding: 1,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: 'float', viewDimension: '2d' },
        },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      ],
    });
    const bloomPipelineLayout = device.createPipelineLayout({
      bindGroupLayouts: [bloomBindGroupLayout],
    });

    compositeBindGroupLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        {
          binding: 1,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: 'float', viewDimension: '2d' },
        },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        {
          binding: 3,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: 'float', viewDimension: '2d' },
        },
      ],
    });
    const compositePipelineLayout = device.createPipelineLayout({
      bindGroupLayouts: [compositeBindGroupLayout],
    });

    const vertexBufferLayout: GPUVertexBufferLayout = {
      arrayStride: VERTEX_STRIDE_BYTES,
      attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x3' },
        { shaderLocation: 1, offset: 12, format: 'float32x3' },
        { shaderLocation: 2, offset: 24, format: 'float32' },
        { shaderLocation: 3, offset: 28, format: 'float32' },
        { shaderLocation: 4, offset: 32, format: 'float32' },
      ],
    };

    let skillPipelineLayout: GPUPipelineLayout | null = null;
    if (hasSkills && skillModule) {
      skillBindGroupLayout = device.createBindGroupLayout({
        entries: [
          {
            binding: 0,
            visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
            buffer: { type: 'uniform' },
          },
          { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
          {
            binding: 2,
            visibility: GPUShaderStage.FRAGMENT,
            texture: { sampleType: 'float', viewDimension: '2d' },
          },
          {
            binding: 3,
            visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
            buffer: { type: 'read-only-storage' },
          },
          { binding: 4, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
          {
            binding: 5,
            visibility: GPUShaderStage.FRAGMENT,
            texture: { sampleType: 'float', viewDimension: '2d-array' },
          },
        ],
      });
      skillPipelineLayout = device.createPipelineLayout({
        bindGroupLayouts: [skillBindGroupLayout],
      });
    }

    // Compile all render pipelines in parallel to cut startup latency
    const [
      builtBg,
      builtBgBlit,
      builtGlassBack,
      builtGlassFront,
      builtBloomPrefilter,
      builtBloomDownsample,
      builtBloomUpsample,
      builtComposite,
      builtSkillBack,
      builtSkillFront,
    ] = await Promise.all([
      // Pass 1a: 1x sample offscreen HDR background (no MSAA waste)
      device.createRenderPipelineAsync({
        layout: bgPipelineLayout,
        vertex: { module: bgModule, entryPoint: 'vs_main' },
        fragment: {
          module: bgModule,
          entryPoint: 'fs_main',
          targets: [{ format: HDR_FORMAT }],
        },
      }),
      // Pass 1b start: blit 1x bgSceneTex into 4x MSAA hdrMsaaTex
      device.createRenderPipelineAsync({
        layout: blitPipelineLayout,
        vertex: { module: postModule, entryPoint: 'vs_fullscreen' },
        fragment: {
          module: postModule,
          entryPoint: 'fs_blit',
          targets: [{ format: HDR_FORMAT }],
        },
        multisample: { count: SAMPLE_COUNT },
        depthStencil: {
          format: 'depth24plus',
          depthWriteEnabled: false,
          depthCompare: 'always',
        },
      }),
      device.createRenderPipelineAsync({
        layout: logoPipelineLayout,
        vertex: {
          module: logoModule,
          entryPoint: 'vs_main',
          buffers: [vertexBufferLayout],
        },
        fragment: {
          module: logoModule,
          entryPoint: 'fs_glass_back',
          targets: [{ format: HDR_FORMAT }],
        },
        primitive: {
          topology: 'triangle-list',
          cullMode: 'front',
          frontFace: 'ccw',
        },
        multisample: { count: SAMPLE_COUNT },
        depthStencil: {
          format: 'depth24plus',
          depthWriteEnabled: true,
          depthCompare: 'less',
        },
      }),
      device.createRenderPipelineAsync({
        layout: logoPipelineLayout,
        vertex: {
          module: logoModule,
          entryPoint: 'vs_main',
          buffers: [vertexBufferLayout],
        },
        fragment: {
          module: logoModule,
          entryPoint: 'fs_glass_front',
          targets: [
            {
              format: HDR_FORMAT,
              blend: {
                color: {
                  srcFactor: 'one',
                  dstFactor: 'one-minus-src-alpha',
                  operation: 'add',
                },
                alpha: {
                  srcFactor: 'one',
                  dstFactor: 'one-minus-src-alpha',
                  operation: 'add',
                },
              },
            },
          ],
        },
        primitive: {
          topology: 'triangle-list',
          cullMode: 'back',
          frontFace: 'ccw',
        },
        multisample: { count: SAMPLE_COUNT },
        depthStencil: {
          format: 'depth24plus',
          depthWriteEnabled: true,
          depthCompare: 'less-equal',
        },
      }),
      device.createRenderPipelineAsync({
        layout: bloomPipelineLayout,
        vertex: { module: postModule, entryPoint: 'vs_fullscreen' },
        fragment: {
          module: postModule,
          entryPoint: 'fs_bloom_prefilter',
          targets: [{ format: HDR_FORMAT }],
        },
      }),
      device.createRenderPipelineAsync({
        layout: bloomPipelineLayout,
        vertex: { module: postModule, entryPoint: 'vs_fullscreen' },
        fragment: {
          module: postModule,
          entryPoint: 'fs_bloom_downsample',
          targets: [{ format: HDR_FORMAT }],
        },
      }),
      device.createRenderPipelineAsync({
        layout: bloomPipelineLayout,
        vertex: { module: postModule, entryPoint: 'vs_fullscreen' },
        fragment: {
          module: postModule,
          entryPoint: 'fs_bloom_upsample',
          targets: [
            {
              format: HDR_FORMAT,
              blend: {
                color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
                alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
              },
            },
          ],
        },
      }),
      device.createRenderPipelineAsync({
        layout: compositePipelineLayout,
        vertex: { module: postModule, entryPoint: 'vs_fullscreen' },
        fragment: {
          module: postModule,
          entryPoint: 'fs_composite',
          targets: [{ format }],
        },
      }),
      skillPipelineLayout && skillModule
        ? device.createRenderPipelineAsync({
            layout: skillPipelineLayout,
            vertex: {
              module: skillModule,
              entryPoint: 'vs_skill',
              buffers: [vertexBufferLayout],
            },
            fragment: {
              module: skillModule,
              entryPoint: 'fs_skill_back',
              targets: [{ format: HDR_FORMAT }],
            },
            primitive: {
              topology: 'triangle-list',
              cullMode: 'front',
              frontFace: 'ccw',
            },
            multisample: { count: SAMPLE_COUNT },
            depthStencil: {
              format: 'depth24plus',
              depthWriteEnabled: true,
              depthCompare: 'less',
            },
          })
        : Promise.resolve(null),
      skillPipelineLayout && skillModule
        ? device.createRenderPipelineAsync({
            layout: skillPipelineLayout,
            vertex: {
              module: skillModule,
              entryPoint: 'vs_skill',
              buffers: [vertexBufferLayout],
            },
            fragment: {
              module: skillModule,
              entryPoint: 'fs_skill_front',
              targets: [
                {
                  format: HDR_FORMAT,
                  blend: {
                    color: {
                      srcFactor: 'one',
                      dstFactor: 'one-minus-src-alpha',
                      operation: 'add',
                    },
                    alpha: {
                      srcFactor: 'one',
                      dstFactor: 'one-minus-src-alpha',
                      operation: 'add',
                    },
                  },
                },
              ],
            },
            primitive: {
              topology: 'triangle-list',
              cullMode: 'back',
              frontFace: 'ccw',
            },
            multisample: { count: SAMPLE_COUNT },
            depthStencil: {
              format: 'depth24plus',
              depthWriteEnabled: true,
              depthCompare: 'less-equal',
            },
          })
        : Promise.resolve(null),
    ]);

    bgPipeline = builtBg;
    bgBlitPipeline = builtBgBlit;
    glassBackPipeline = builtGlassBack;
    glassFrontPipeline = builtGlassFront;
    bloomPrefilterPipeline = builtBloomPrefilter;
    bloomDownsamplePipeline = builtBloomDownsample;
    bloomUpsamplePipeline = builtBloomUpsample;
    compositePipeline = builtComposite;
    skillBackPipeline = builtSkillBack;
    skillFrontPipeline = builtSkillFront;

    bgBindGroup = device.createBindGroup({
      layout: bgBindGroupLayout,
      entries: [{ binding: 0, resource: { buffer: bgUniformBuffer } }],
    });

    context = canvas.getContext('webgpu');
    if (!context) {
      throw new Error('Не вдалося отримати WebGPU-контекст для canvas.');
    }
    context.configure({
      device,
      format,
      alphaMode: 'opaque',
    });
  } catch (err) {
    console.error('[WebGPU] Pipeline initialization failed:', err);
    destroyStaticResources();
    context?.unconfigure();
    device.removeEventListener('uncapturederror', onUncapturedError);
    device.destroy();
    return {
      renderer: null,
      reason: `Помилка ініціалізації WebGPU-пайплайна: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  let disposed = false;
  let needsResize = true;
  let pendingWidth = Math.max(0, Math.floor(canvas.width));
  let pendingHeight = Math.max(0, Math.floor(canvas.height));
  let warmedSkillPipelines = false;
  let bgDirty = true;
  let lastBgW = 0;
  let lastBgH = 0;
  let lastBgShakeX = NaN;
  let lastBgShakeY = NaN;
  const zeroSkillInstance = new Float32Array(SKILL_INSTANCE_FLOATS);

  let bgSceneTex: GPUTexture | null = null;
  let bgSceneView: GPUTextureView | null = null;
  let hdrMsaaTex: GPUTexture | null = null;
  let hdrMsaaView: GPUTextureView | null = null;
  let depthTex: GPUTexture | null = null;
  let depthView: GPUTextureView | null = null;
  let hdrSceneTex: GPUTexture | null = null;
  let hdrSceneView: GPUTextureView | null = null;

  let bloomMipTex: GPUTexture[] = [];
  let bloomMipViews: GPUTextureView[] = [];
  let bgBlitBindGroup: GPUBindGroup | null = null;
  let logoBindGroup: GPUBindGroup | null = null;
  let skillBindGroup: GPUBindGroup | null = null;
  let trayBindGroup: GPUBindGroup | null = null;
  let prefilterBindGroup: GPUBindGroup | null = null;
  let downsampleBindGroups: GPUBindGroup[] = [];
  let upsampleBindGroups: GPUBindGroup[] = [];
  let compositeBindGroup: GPUBindGroup | null = null;

  function destroyTargets() {
    bgSceneTex?.destroy();
    hdrMsaaTex?.destroy();
    depthTex?.destroy();
    hdrSceneTex?.destroy();
    for (const tex of bloomMipTex) {
      tex.destroy();
    }
    bgSceneTex = null;
    bgSceneView = null;
    hdrMsaaTex = null;
    hdrMsaaView = null;
    depthTex = null;
    depthView = null;
    hdrSceneTex = null;
    hdrSceneView = null;
    bloomMipTex = [];
    bloomMipViews = [];
    bgBlitBindGroup = null;
    logoBindGroup = null;
    skillBindGroup = null;
    trayBindGroup = null;
    prefilterBindGroup = null;
    downsampleBindGroups = [];
    upsampleBindGroups = [];
    compositeBindGroup = null;
  }

  function allocateTargets(width: number, height: number) {
    const maxDim = device.limits.maxTextureDimension2D;
    const w = Math.min(maxDim, Math.max(1, width));
    const h = Math.min(maxDim, Math.max(1, height));

    if (
      bgSceneTex &&
      hdrMsaaTex &&
      depthTex &&
      hdrSceneTex &&
      canvas.width === w &&
      canvas.height === h
    ) {
      return;
    }

    canvas.width = w;
    canvas.height = h;
    destroyTargets();

    bgSceneTex = device.createTexture({
      size: [w, h],
      sampleCount: 1,
      format: HDR_FORMAT,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    bgSceneView = bgSceneTex.createView();

    hdrMsaaTex = device.createTexture({
      size: [w, h],
      sampleCount: SAMPLE_COUNT,
      format: HDR_FORMAT,
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    hdrMsaaView = hdrMsaaTex.createView();

    depthTex = device.createTexture({
      size: [w, h],
      sampleCount: SAMPLE_COUNT,
      format: 'depth24plus',
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    depthView = depthTex.createView();

    hdrSceneTex = device.createTexture({
      size: [w, h],
      sampleCount: 1,
      format: HDR_FORMAT,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    hdrSceneView = hdrSceneTex.createView();

    bgBlitBindGroup = device.createBindGroup({
      layout: blitBindGroupLayout,
      entries: [
        { binding: 0, resource: linearSampler },
        { binding: 1, resource: bgSceneView },
      ],
    });

    logoBindGroup = device.createBindGroup({
      layout: logoBindGroupLayout,
      entries: [
        { binding: 0, resource: { buffer: logoUniformBuffer } },
        { binding: 1, resource: linearSampler },
        { binding: 2, resource: bgSceneView },
      ],
    });

    if (
      hasSkills &&
      skillBindGroupLayout &&
      skillSceneUniformBuffer &&
      skillIconsView &&
      bgSceneView
    ) {
      const currentBgView = bgSceneView;
      const makeSkillBindGroup = (instanceBuffer: GPUBuffer) =>
        device.createBindGroup({
          layout: skillBindGroupLayout,
          entries: [
            { binding: 0, resource: { buffer: skillSceneUniformBuffer } },
            { binding: 1, resource: linearSampler },
            { binding: 2, resource: currentBgView },
            { binding: 3, resource: { buffer: instanceBuffer } },
            { binding: 4, resource: linearSampler },
            { binding: 5, resource: skillIconsView },
          ],
        });
      if (skillInstanceBuffer) {
        skillBindGroup = makeSkillBindGroup(skillInstanceBuffer);
      }
      if (hasTray && trayInstanceBuffer) {
        trayBindGroup = makeSkillBindGroup(trayInstanceBuffer);
      }
    }

    const mipDims: Array<{ w: number; h: number }> = [];
    for (let i = 0; i < BLOOM_LEVELS; i++) {
      const mw = Math.max(1, w >> (i + 1));
      const mh = Math.max(1, h >> (i + 1));
      mipDims.push({ w: mw, h: mh });
      const tex = device.createTexture({
        size: [mw, mh],
        format: HDR_FORMAT,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
      bloomMipTex.push(tex);
      bloomMipViews.push(tex.createView());
    }

    postUniformData[0] = 1.0 / w;
    postUniformData[1] = 1.0 / h;
    postUniformData[2] = BLOOM_THRESHOLD;
    postUniformData[3] = BLOOM_KNEE;
    device.queue.writeBuffer(prefilterUniformBuffer, 0, postUniformData);

    prefilterBindGroup = device.createBindGroup({
      layout: bloomBindGroupLayout,
      entries: [
        { binding: 0, resource: linearSampler },
        { binding: 1, resource: hdrSceneView },
        { binding: 2, resource: { buffer: prefilterUniformBuffer } },
      ],
    });

    for (let i = 0; i < BLOOM_LEVELS - 1; i++) {
      postUniformData[0] = 1.0 / mipDims[i].w;
      postUniformData[1] = 1.0 / mipDims[i].h;
      postUniformData[2] = 0;
      postUniformData[3] = 0;
      device.queue.writeBuffer(downsampleUniformBuffers[i], 0, postUniformData);

      downsampleBindGroups.push(
        device.createBindGroup({
          layout: bloomBindGroupLayout,
          entries: [
            { binding: 0, resource: linearSampler },
            { binding: 1, resource: bloomMipViews[i] },
            { binding: 2, resource: { buffer: downsampleUniformBuffers[i] } },
          ],
        }),
      );

      postUniformData[0] = 1.0 / mipDims[i + 1].w;
      postUniformData[1] = 1.0 / mipDims[i + 1].h;
      postUniformData[2] = BLOOM_FILTER_RADIUS;
      postUniformData[3] = BLOOM_SCATTER;
      device.queue.writeBuffer(upsampleUniformBuffers[i], 0, postUniformData);

      upsampleBindGroups.push(
        device.createBindGroup({
          layout: bloomBindGroupLayout,
          entries: [
            { binding: 0, resource: linearSampler },
            { binding: 1, resource: bloomMipViews[i + 1] },
            { binding: 2, resource: { buffer: upsampleUniformBuffers[i] } },
          ],
        }),
      );
    }

    postUniformData[0] = 1.0 / w;
    postUniformData[1] = 1.0 / h;
    postUniformData[2] = BLOOM_INTENSITY;
    postUniformData[3] = isSrgbSwapchain;
    device.queue.writeBuffer(compositeUniformBuffer, 0, postUniformData);

    compositeBindGroup = device.createBindGroup({
      layout: compositeBindGroupLayout,
      entries: [
        { binding: 0, resource: linearSampler },
        { binding: 1, resource: hdrSceneView },
        { binding: 2, resource: { buffer: compositeUniformBuffer } },
        { binding: 3, resource: bloomMipViews[0] },
      ],
    });
  }

  function disposeRenderer() {
    if (disposed) return;
    disposed = true;
    destroyTargets();
    destroyStaticResources();
    context!.unconfigure();
    device.removeEventListener('uncapturederror', onUncapturedError);
    device.destroy();
  }

  void device.lost.then((info) => {
    if (!disposed && info.reason !== 'destroyed') {
      const reason = info.message || `WebGPU device lost (${info.reason})`;
      console.error('[WebGPU device lost]', reason);
      disposeRenderer();
      onDeviceLost?.(reason);
    }
  });

  return {
    renderer: {
      backend: 'webgpu',
      resize(width: number, height: number) {
        pendingWidth = Math.max(0, Math.floor(width));
        pendingHeight = Math.max(0, Math.floor(height));
        needsResize = true;
      },
      render(frame: SceneFrameState) {
        if (disposed) return;
        const targetW = needsResize ? pendingWidth : frame.width;
        const targetH = needsResize ? pendingHeight : frame.height;
        if (targetW <= 0 || targetH <= 0) return;

        if (needsResize || !bgSceneTex || !hdrMsaaTex || !depthTex || !hdrSceneTex) {
          allocateTargets(targetW, targetH);
          needsResize = false;
          bgDirty = true;
        }

        const shouldRenderBg =
          bgDirty ||
          lastBgW !== targetW ||
          lastBgH !== targetH ||
          lastBgShakeX !== frame.shakeNdcX ||
          lastBgShakeY !== frame.shakeNdcY;

        if (shouldRenderBg) {
          bgUniformData[0] = targetW;
          bgUniformData[1] = targetH;
          bgUniformData[2] = frame.shakeNdcX;
          bgUniformData[3] = frame.shakeNdcY;
          device.queue.writeBuffer(bgUniformBuffer, 0, bgUniformData);
        }

        logoUniformData.set(frame.mvpMat, 0);
        logoUniformData.set(frame.modelMat, 16);
        logoUniformData[32] = frame.cameraX;
        logoUniformData[33] = frame.cameraY;
        logoUniformData[34] = frame.cameraZ;
        logoUniformData[35] = frame.elapsedTime;
        logoUniformData[36] = canvas.width;
        logoUniformData[37] = canvas.height;
        logoUniformData[38] = frame.shakeNdcX;
        logoUniformData[39] = frame.shakeNdcY;
        device.queue.writeBuffer(logoUniformBuffer, 0, logoUniformData);

        const activeSkillCount =
          hasSkills &&
          tileMesh &&
          skillSceneUniformBuffer &&
          skillInstanceBuffer &&
          skillBackPipeline &&
          skillFrontPipeline &&
          skillBindGroup &&
          frame.skillInstances &&
          frame.skillCount &&
          frame.skillCount > 0
            ? Math.min(frame.skillCount, skillInstanceCapacity)
            : 0;
        const activeTray = Boolean(
          hasTray &&
          trayMesh &&
          skillSceneUniformBuffer &&
          trayInstanceBuffer &&
          skillBackPipeline &&
          skillFrontPipeline &&
          trayBindGroup &&
          frame.trayInstance &&
          frame.trayInstance.length >= SKILL_INSTANCE_FLOATS,
        );

        if (activeSkillCount > 0 || activeTray) {
          skillSceneUniformData[0] = frame.cameraX;
          skillSceneUniformData[1] = frame.cameraY;
          skillSceneUniformData[2] = frame.cameraZ;
          skillSceneUniformData[3] = frame.elapsedTime;
          skillSceneUniformData[4] = canvas.width;
          skillSceneUniformData[5] = canvas.height;
          skillSceneUniformData[6] = frame.shakeNdcX;
          skillSceneUniformData[7] = frame.shakeNdcY;
          device.queue.writeBuffer(skillSceneUniformBuffer!, 0, skillSceneUniformData);
        }
        if (activeSkillCount > 0) {
          device.queue.writeBuffer(
            skillInstanceBuffer!,
            0,
            frame.skillInstances as Float32Array<ArrayBuffer>,
            0,
            activeSkillCount * SKILL_INSTANCE_FLOATS,
          );
        }
        if (activeTray) {
          device.queue.writeBuffer(
            trayInstanceBuffer!,
            0,
            frame.trayInstance as Float32Array<ArrayBuffer>,
            0,
            SKILL_INSTANCE_FLOATS,
          );
        }

        const encoder = device.createCommandEncoder();

        // Pass 1a: 1x sample offscreen HDR backdrop (skipped once static after shake ends)
        if (shouldRenderBg) {
          const bgPass = encoder.beginRenderPass({
            colorAttachments: [
              {
                view: bgSceneView!,
                loadOp: 'clear',
                clearValue: { r: 0.002, g: 0.002, b: 0.003, a: 1.0 },
                storeOp: 'store',
              },
            ],
          });
          bgPass.setPipeline(bgPipeline);
          bgPass.setBindGroup(0, bgBindGroup);
          bgPass.draw(3);
          bgPass.end();
          bgDirty = false;
          lastBgW = targetW;
          lastBgH = targetH;
          lastBgShakeX = frame.shakeNdcX;
          lastBgShakeY = frame.shakeNdcY;
        }

        // Pass 1b: 4x MSAA HDR Scene (bg blit + refracted back glass + premultiplied front glass)
        const scenePass = encoder.beginRenderPass({
          colorAttachments: [
            {
              view: hdrMsaaView!,
              resolveTarget: hdrSceneView!,
              loadOp: 'clear',
              clearValue: { r: 0.002, g: 0.002, b: 0.003, a: 1.0 },
              storeOp: 'discard',
            },
          ],
          depthStencilAttachment: {
            view: depthView!,
            depthClearValue: 1.0,
            depthLoadOp: 'clear',
            depthStoreOp: 'discard',
          },
        });

        scenePass.setPipeline(bgBlitPipeline);
        scenePass.setBindGroup(0, bgBlitBindGroup!);
        scenePass.draw(3);

        scenePass.setVertexBuffer(0, glassMesh.vertexBuffer);
        scenePass.setIndexBuffer(glassMesh.indexBuffer, 'uint32');

        scenePass.setPipeline(glassBackPipeline);
        scenePass.setBindGroup(0, logoBindGroup!);
        scenePass.drawIndexed(glassMesh.indexCount);

        scenePass.setPipeline(glassFrontPipeline);
        scenePass.setBindGroup(0, logoBindGroup!);
        scenePass.drawIndexed(glassMesh.indexCount);

        if (skillBackPipeline && skillFrontPipeline && (activeTray || activeSkillCount > 0)) {
          warmedSkillPipelines = true;
          const backPipe = skillBackPipeline;
          const frontPipe = skillFrontPipeline;
          const drawSkillBatch = (
            mesh: { vertexBuffer: GPUBuffer; indexBuffer: GPUBuffer; indexCount: number },
            bindGroup: GPUBindGroup,
            instanceCount: number,
          ) => {
            scenePass.setVertexBuffer(0, mesh.vertexBuffer);
            scenePass.setIndexBuffer(mesh.indexBuffer, 'uint32');

            scenePass.setPipeline(backPipe);
            scenePass.setBindGroup(0, bindGroup);
            scenePass.drawIndexed(mesh.indexCount, instanceCount);

            scenePass.setPipeline(frontPipe);
            scenePass.setBindGroup(0, bindGroup);
            scenePass.drawIndexed(mesh.indexCount, instanceCount);
          };

          if (activeTray && trayMesh && trayBindGroup) {
            drawSkillBatch(trayMesh, trayBindGroup, 1);
          }
          if (activeSkillCount > 0 && tileMesh && skillBindGroup) {
            drawSkillBatch(tileMesh, skillBindGroup, activeSkillCount);
          }
        } else if (
          !warmedSkillPipelines &&
          skillBackPipeline &&
          skillFrontPipeline &&
          tileMesh &&
          skillBindGroup &&
          skillInstanceBuffer
        ) {
          // Warm up skill PSOs and texture_2d_array residency during preDelay using a 0-clip-pos degenerate triangle
          warmedSkillPipelines = true;
          device.queue.writeBuffer(skillInstanceBuffer, 0, zeroSkillInstance);
          scenePass.setVertexBuffer(0, tileMesh.vertexBuffer);
          scenePass.setIndexBuffer(tileMesh.indexBuffer, 'uint32');
          scenePass.setPipeline(skillBackPipeline);
          scenePass.setBindGroup(0, skillBindGroup);
          scenePass.drawIndexed(3, 1);
          scenePass.setPipeline(skillFrontPipeline);
          scenePass.setBindGroup(0, skillBindGroup);
          scenePass.drawIndexed(3, 1);
          if (trayMesh && trayBindGroup && trayInstanceBuffer) {
            device.queue.writeBuffer(trayInstanceBuffer, 0, zeroSkillInstance);
            scenePass.setVertexBuffer(0, trayMesh.vertexBuffer);
            scenePass.setIndexBuffer(trayMesh.indexBuffer, 'uint32');
            scenePass.setPipeline(skillBackPipeline);
            scenePass.setBindGroup(0, trayBindGroup);
            scenePass.drawIndexed(3, 1);
            scenePass.setPipeline(skillFrontPipeline);
            scenePass.setBindGroup(0, trayBindGroup);
            scenePass.drawIndexed(3, 1);
          }
        }
        scenePass.end();

        // Pass 2a: Bloom Prefilter
        const prefilterPass = encoder.beginRenderPass({
          colorAttachments: [
            {
              view: bloomMipViews[0],
              loadOp: 'clear',
              clearValue: { r: 0, g: 0, b: 0, a: 1 },
              storeOp: 'store',
            },
          ],
        });
        prefilterPass.setPipeline(bloomPrefilterPipeline);
        prefilterPass.setBindGroup(0, prefilterBindGroup!);
        prefilterPass.draw(3);
        prefilterPass.end();

        // Pass 2b: Karis-weighted 13-tap Downsample chain
        for (let i = 0; i < BLOOM_LEVELS - 1; i++) {
          const downPass = encoder.beginRenderPass({
            colorAttachments: [
              {
                view: bloomMipViews[i + 1],
                loadOp: 'clear',
                clearValue: { r: 0, g: 0, b: 0, a: 1 },
                storeOp: 'store',
              },
            ],
          });
          downPass.setPipeline(bloomDownsamplePipeline);
          downPass.setBindGroup(0, downsampleBindGroups[i]);
          downPass.draw(3);
          downPass.end();
        }

        // Pass 2c: Additive 9-tap Tent Upsample chain
        for (let i = BLOOM_LEVELS - 2; i >= 0; i--) {
          const upPass = encoder.beginRenderPass({
            colorAttachments: [
              {
                view: bloomMipViews[i],
                loadOp: 'load',
                storeOp: 'store',
              },
            ],
          });
          upPass.setPipeline(bloomUpsamplePipeline);
          upPass.setBindGroup(0, upsampleBindGroups[i]);
          upPass.draw(3);
          upPass.end();
        }

        // Pass 3: Final Composite -> Swapchain
        const compositePass = encoder.beginRenderPass({
          colorAttachments: [
            {
              view: context.getCurrentTexture().createView(),
              loadOp: 'clear',
              clearValue: { r: 0, g: 0, b: 0, a: 1 },
              storeOp: 'store',
            },
          ],
        });
        compositePass.setPipeline(compositePipeline);
        compositePass.setBindGroup(0, compositeBindGroup!);
        compositePass.draw(3);
        compositePass.end();

        device.queue.submit([encoder.finish()]);
      },
      dispose: disposeRenderer,
    },
  };
}
