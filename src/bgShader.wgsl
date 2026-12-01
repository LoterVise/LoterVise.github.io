// 16-byte aligned uniform block (4 floats = 16 bytes)
struct BgUniforms {
  resolution: vec2f,
  shakeNdc: vec2f,
};

@group(0) @binding(0) var<uniform> u: BgUniforms;

struct VertexOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn vs_main(@builtin(vertex_index) idx: u32) -> VertexOut {
  var pos = array<vec2f, 3>(
    vec2f(-1.0, -1.0),
    vec2f( 3.0, -1.0),
    vec2f(-1.0,  3.0)
  );

  var out: VertexOut;
  out.pos = vec4f(pos[idx], 0.0, 1.0);
  out.uv = pos[idx] * 0.5 + 0.5;
  return out;
}

// Single-source-of-truth linear HDR studio backdrop (sampled directly by bgBlit & glass refraction)
fn evalStudioBackdrop(ndc: vec2f, aspect: f32) -> vec3f {
  let p = vec2f(ndc.x * aspect, ndc.y);

  let centerDist = length(p * vec2f(0.62, 1.0));
  let bgBase = mix(
    vec3f(0.0085, 0.0090, 0.0112),
    vec3f(0.0022, 0.0024, 0.0031),
    smoothstep(0.0, 1.48, centerDist)
  );

  // Fine architectural micro-grid + studio arcs
  let gridScale = 6.5;
  let gx = abs(fract(p.x * gridScale + 0.5) - 0.5) / gridScale;
  let gy = abs(fract(p.y * gridScale + 0.5) - 0.5) / gridScale;
  let gridLine = 1.0 - smoothstep(0.0, 0.0034, min(gx, gy));
  let gridMask = exp(-centerDist * centerDist * 1.15);

  let arcCenter1 = vec2f(0.75 * aspect, -0.45);
  let r1 = length(p - arcCenter1);
  let ring1 = 1.0 - smoothstep(0.0, 0.0056, abs(fract(r1 * 2.2) - 0.5));

  let arcCenter2 = vec2f(-0.65 * aspect, 0.72);
  let r2 = length(p - arcCenter2);
  let ring2 = 1.0 - smoothstep(0.0, 0.0056, abs(fract(r2 * 1.8) - 0.5));

  let gridColor = vec3f(0.024, 0.027, 0.035) * gridLine * gridMask * 0.62;
  let arcColor = vec3f(0.028, 0.031, 0.041) * (ring1 * 0.44 + ring2 * 0.36);

  // Subtle warm linear amber ambient halo behind the glowing LTS glass
  let logoAuraDist = length(p * vec2f(0.54, 1.35));
  let warmAura = exp(-logoAuraDist * logoAuraDist * 3.4) * vec3f(0.0068, 0.0022, 0.0004);
  let studioFill = exp(-centerDist * centerDist * 2.2) * vec3f(0.0036, 0.0039, 0.0048);
  let vignette = 1.0 - smoothstep(0.68, 1.80, centerDist) * 0.48;

  return max((bgBase + gridColor + arcColor + studioFill + warmAura) * vignette, vec3f(0.0));
}

@fragment
fn fs_main(in: VertexOut) -> @location(0) vec4f {
  let aspect = u.resolution.x / max(u.resolution.y, 1.0);
  let ndc = (in.uv * 2.0 - 1.0) - u.shakeNdc;
  return vec4f(evalStudioBackdrop(ndc, aspect), 1.0);
}
