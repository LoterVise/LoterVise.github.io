struct PostParams {
  texelSize: vec2f, // 1.0 / srcDimensions
  param0: f32,      // prefilter threshold | upsample filterRadius | composite bloomIntensity
  param1: f32,      // prefilter knee      | upsample scatter      | composite isSrgbSwapchain
};

@group(0) @binding(0) var srcSampler: sampler;
@group(0) @binding(1) var srcTex: texture_2d<f32>;
@group(0) @binding(2) var<uniform> u: PostParams;
@group(0) @binding(3) var bloomTex: texture_2d<f32>;

struct VertexOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn vs_fullscreen(@builtin(vertex_index) idx: u32) -> VertexOut {
  var pos = array<vec2f, 3>(
    vec2f(-1.0, -1.0),
    vec2f( 3.0, -1.0),
    vec2f(-1.0,  3.0)
  );
  var out: VertexOut;
  out.pos = vec4f(pos[idx], 0.0, 1.0);
  // NDC y=+1 maps to texture v=0 in WebGPU
  out.uv = vec2f(pos[idx].x * 0.5 + 0.5, 0.5 - pos[idx].y * 0.5);
  return out;
}

fn luminance(c: vec3f) -> f32 {
  return dot(c, vec3f(0.2126, 0.7152, 0.0722));
}

fn karisWeight(c: vec3f) -> f32 {
  return 1.0 / (1.0 + luminance(max(c, vec3f(0.0))));
}

fn softThreshold(c: vec3f, threshold: f32, knee: f32) -> vec3f {
  let br = max(c.r, max(c.g, c.b));
  let safeKnee = max(knee, 1e-4);
  let soft = clamp(br - threshold + safeKnee, 0.0, 2.0 * safeKnee);
  let softCurve = (soft * soft) / (4.0 * safeKnee);
  let contrib = max(softCurve, br - threshold) / max(br, 1e-4);
  return max(c, vec3f(0.0)) * contrib;
}

// 13-tap CoD Karis-weighted downsample box filter
fn downsample13(uv: vec2f, ts: vec2f, applyThreshold: bool) -> vec3f {
  let a = textureSampleLevel(srcTex, srcSampler, uv + ts * vec2f(-2.0, -2.0), 0.0).rgb;
  let b = textureSampleLevel(srcTex, srcSampler, uv + ts * vec2f( 0.0, -2.0), 0.0).rgb;
  let c = textureSampleLevel(srcTex, srcSampler, uv + ts * vec2f( 2.0, -2.0), 0.0).rgb;
  let d = textureSampleLevel(srcTex, srcSampler, uv + ts * vec2f(-1.0, -1.0), 0.0).rgb;
  let e = textureSampleLevel(srcTex, srcSampler, uv + ts * vec2f( 1.0, -1.0), 0.0).rgb;
  let f = textureSampleLevel(srcTex, srcSampler, uv + ts * vec2f(-2.0,  0.0), 0.0).rgb;
  let g = textureSampleLevel(srcTex, srcSampler, uv,                           0.0).rgb;
  let h = textureSampleLevel(srcTex, srcSampler, uv + ts * vec2f( 2.0,  0.0), 0.0).rgb;
  let i = textureSampleLevel(srcTex, srcSampler, uv + ts * vec2f(-1.0,  1.0), 0.0).rgb;
  let j = textureSampleLevel(srcTex, srcSampler, uv + ts * vec2f( 1.0,  1.0), 0.0).rgb;
  let k = textureSampleLevel(srcTex, srcSampler, uv + ts * vec2f(-2.0,  2.0), 0.0).rgb;
  let l = textureSampleLevel(srcTex, srcSampler, uv + ts * vec2f( 0.0,  2.0), 0.0).rgb;
  let m = textureSampleLevel(srcTex, srcSampler, uv + ts * vec2f( 2.0,  2.0), 0.0).rgb;

  var g0 = (d + e + i + j) * 0.25;
  var g1 = (a + b + g + f) * 0.25;
  var g2 = (b + c + h + g) * 0.25;
  var g3 = (f + g + l + k) * 0.25;
  var g4 = (g + h + m + l) * 0.25;

  if (applyThreshold) {
    let kw0 = karisWeight(g0);
    let kw1 = karisWeight(g1);
    let kw2 = karisWeight(g2);
    let kw3 = karisWeight(g3);
    let kw4 = karisWeight(g4);
    let wSum = max(kw0 * 0.5 + (kw1 + kw2 + kw3 + kw4) * 0.125, 1e-5);
    let pre = (g0 * (kw0 * 0.5) + (g1 * kw1 + g2 * kw2 + g3 * kw3 + g4 * kw4) * 0.125) / wSum;
    return softThreshold(pre, u.param0, u.param1);
  }

  return max(g0 * 0.5 + (g1 + g2 + g3 + g4) * 0.125, vec3f(0.0));
}

@fragment
fn fs_bloom_prefilter(in: VertexOut) -> @location(0) vec4f {
  return vec4f(downsample13(in.uv, u.texelSize, true), 1.0);
}

@fragment
fn fs_bloom_downsample(in: VertexOut) -> @location(0) vec4f {
  return vec4f(downsample13(in.uv, u.texelSize, false), 1.0);
}

@fragment
fn fs_bloom_upsample(in: VertexOut) -> @location(0) vec4f {
  let d = u.texelSize * u.param0;
  let uv = in.uv;

  let c0 = textureSampleLevel(srcTex, srcSampler, uv + vec2f(-d.x, -d.y), 0.0).rgb;
  let c1 = textureSampleLevel(srcTex, srcSampler, uv + vec2f( 0.0, -d.y), 0.0).rgb * 2.0;
  let c2 = textureSampleLevel(srcTex, srcSampler, uv + vec2f( d.x, -d.y), 0.0).rgb;
  let c3 = textureSampleLevel(srcTex, srcSampler, uv + vec2f(-d.x,  0.0), 0.0).rgb * 2.0;
  let c4 = textureSampleLevel(srcTex, srcSampler, uv,                      0.0).rgb * 4.0;
  let c5 = textureSampleLevel(srcTex, srcSampler, uv + vec2f( d.x,  0.0), 0.0).rgb * 2.0;
  let c6 = textureSampleLevel(srcTex, srcSampler, uv + vec2f(-d.x,  d.y), 0.0).rgb;
  let c7 = textureSampleLevel(srcTex, srcSampler, uv + vec2f( 0.0,  d.y), 0.0).rgb * 2.0;
  let c8 = textureSampleLevel(srcTex, srcSampler, uv + vec2f( d.x,  d.y), 0.0).rgb;

  let tent = (c0 + c1 + c2 + c3 + c4 + c5 + c6 + c7 + c8) * (1.0 / 16.0);
  return vec4f(max(tent, vec3f(0.0)) * u.param1, 1.0);
}

fn agxDefaultContrastApprox(x: vec3f) -> vec3f {
  let x2 = x * x;
  let x4 = x2 * x2;
  return 15.5 * x4 * x2
       - 40.14 * x4 * x
       + 31.96 * x4
       - 6.868 * x2 * x
       + 0.4298 * x2
       + 0.1191 * x
       - 0.00232;
}

// AgX Filmic tone mapper returning display-linear RGB so highlights roll smoothly toward incandescent champagne-white
fn tonemapAgXLinear(val: vec3f) -> vec3f {
  let agxMat = mat3x3f(
    vec3f(0.842479062253094,  0.0423282422610123, 0.0423756549057051),
    vec3f(0.0784335999999992, 0.878468636469772,  0.0784336),
    vec3f(0.0792237451477643, 0.0791661274605434, 0.879142973793104)
  );
  let agxInvMat = mat3x3f(
    vec3f( 1.19687900512017,  -0.0980208811401368, -0.0990297440797205),
    vec3f(-0.0528968517574562, 1.15190312990417,   -0.0989611768448433),
    vec3f(-0.0529716355144438,-0.0980434501171241,  1.15107367264116)
  );

  let minEv = -12.47393;
  let maxEv = 4.026069;

  var v = agxMat * max(val, vec3f(1e-6));
  v = clamp((log2(max(v, vec3f(1e-6))) - minEv) / (maxEv - minEv), vec3f(0.0), vec3f(1.0));
  v = agxDefaultContrastApprox(v);
  v = clamp(agxInvMat * v, vec3f(0.0), vec3f(1.0));

  // Punchy AgX look: preserve hyper-saturated tangerine oranges while cleanly rolling >4.0 glints to white
  v = pow(max(v, vec3f(1e-6)), vec3f(1.18));
  let lum = dot(v, vec3f(0.2126, 0.7152, 0.0722));
  v = clamp(vec3f(lum) + 1.32 * (v - vec3f(lum)), vec3f(0.0), vec3f(1.0));
  return pow(max(v, vec3f(1e-6)), vec3f(2.2));
}

fn linearToSrgb(c: vec3f) -> vec3f {
  let cl = max(c, vec3f(0.0));
  let lo = cl * 12.92;
  let hi = 1.055 * pow(max(cl, vec3f(1e-6)), vec3f(1.0 / 2.4)) - 0.055;
  return select(hi, lo, cl <= vec3f(0.0031308));
}

fn interleavedGradientNoise(pixelCoord: vec2f) -> f32 {
  return fract(52.9829189 * fract(dot(pixelCoord, vec2f(0.06711056, 0.00583715))));
}

@fragment
fn fs_blit(in: VertexOut) -> @location(0) vec4f {
  return textureSampleLevel(srcTex, srcSampler, in.uv, 0.0);
}

@fragment
fn fs_composite(in: VertexOut) -> @location(0) vec4f {
  let sceneHdr = textureSampleLevel(srcTex, srcSampler, in.uv, 0.0).rgb;
  let bloomHdr = textureSampleLevel(bloomTex, srcSampler, in.uv, 0.0).rgb;
  let combinedHdr = max(sceneHdr + bloomHdr * u.param0, vec3f(0.0));

  let mappedLinear = tonemapAgXLinear(combinedHdr);
  let encoded = select(linearToSrgb(mappedLinear), mappedLinear, u.param1 > 0.5);

  let ign = interleavedGradientNoise(in.pos.xy);
  let dithered = clamp(encoded + (ign - 0.5) / 255.0, vec3f(0.0), vec3f(1.0));
  return vec4f(dithered, 1.0);
}
