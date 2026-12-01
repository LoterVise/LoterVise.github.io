import './style.css';
import shaderCode from './shader.wgsl?raw';

async function init() {
  if (!navigator.gpu) {
    console.error('WebGPU не підтримується в цьому браузері');
    return;
  }

  const canvas = document.querySelector<HTMLCanvasElement>('#gpu-canvas');
  if (!canvas) return;

  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) {
    console.error('Не вдалося отримати GPU-адаптер');
    return;
  }

  const device = await adapter.requestDevice();
  const context = canvas.getContext('webgpu');
  if (!context) return;

  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format });

  function resize() {
    const dpr = Math.min(window.devicePixelRatio, 2);
    canvas!.width = Math.max(1, Math.floor(window.innerWidth * dpr));
    canvas!.height = Math.max(1, Math.floor(window.innerHeight * dpr));
  }

  resize();
  window.addEventListener('resize', resize);

  const module = device.createShaderModule({ code: shaderCode });

  const pipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: { module, entryPoint: 'vs_main' },
    fragment: {
      module,
      entryPoint: 'fs_main',
      targets: [{ format }],
    },
  });

  function frame() {
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: context!.getCurrentTexture().createView(),
          loadOp: 'clear',
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
          storeOp: 'store',
        },
      ],
    });

    pass.setPipeline(pipeline);
    pass.draw(3);
    pass.end();

    device.queue.submit([encoder.finish()]);
    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
}

init();