struct LogoUniforms {
  mvp: mat4x4f,
  model: mat4x4f,
  cameraPos: vec4f, // xyz = camera world pos, w = time
  motion: vec4f,    // x = resolution.x, y = resolution.y, z = shakeNdc.x, w = shakeNdc.y
};

@group(0) @binding(0) var<uniform> u: LogoUniforms;
@group(0) @binding(1) var bgSampler: sampler;
@group(0) @binding(2) var bgSceneTex: texture_2d<f32>;

struct VertexIn {
  @location(0) pos: vec3f,
  @location(1) normal: vec3f,
  @location(2) materialId: f32,
  @location(3) glyphNormY: f32,
  @location(4) partKind: f32,
};

struct VertexOut {
  @builtin(position) clipPos: vec4f,
  @location(0) @interpolate(perspective, centroid) worldPos: vec3f,
  @location(1) @interpolate(perspective, centroid) worldNormal: vec3f,
  @location(2) @interpolate(perspective, centroid) localPos: vec3f,
  @location(3) @interpolate(perspective, centroid) materialId: f32,
  @location(4) @interpolate(perspective, centroid) glyphNormY: f32,
  @location(5) @interpolate(perspective, centroid) partKind: f32,
  @location(6) @interpolate(perspective, centroid) localNormal: vec3f,
};

@vertex
fn vs_main(in: VertexIn) -> VertexOut {
  var out: VertexOut;
  out.clipPos = u.mvp * vec4f(in.pos, 1.0);
  out.worldPos = (u.model * vec4f(in.pos, 1.0)).xyz;
  out.worldNormal = normalize((u.model * vec4f(in.normal, 0.0)).xyz);
  out.localPos = in.pos;
  out.materialId = in.materialId;
  out.glyphNormY = in.glyphNormY;
  out.partKind = in.partKind;
  out.localNormal = in.normal;
  return out;
}

const PI: f32 = 3.14159265;
// Beer-Lambert absorption for crystal-clear smoked tangerine glass
const SIGMA_CARRIER: vec3f = vec3f(0.12, 0.68, 2.35);

// High-contrast dark-studio HDRI environment with screen-space derivative AA widening
fn sampleAmberStudioEnv(R: vec3f, aaWidth: f32) -> vec3f {
  let x = R.x;
  let y = R.y;

  // 1. Crisp overhead curved white-champagne softbox strip
  let topCurve = 0.34 + 0.12 * x * x;
  let wTop = 0.072 + aaWidth * 0.18;
  let topStrip = exp(-pow((y - topCurve) / wTop, 2.0))
               * (1.0 - smoothstep(0.28, 0.80, abs(x)));

  // 2. Sweeping diagonal warm-gold highlight ribbon
  let diagCoord = y * 0.80 - x * 0.60;
  let wDiag = 0.065 + aaWidth * 0.16;
  let diagStrip = exp(-pow((diagCoord - 0.24) / wDiag, 2.0))
                * smoothstep(-0.30, 0.65, y);

  // 3. Lower-right fiery-amber rim bounce
  let wRim = 0.085 + aaWidth * 0.18;
  let lowerRightBounce = exp(-pow((x - 0.62) / wRim, 2.0))
                       * (1.0 - smoothstep(-0.65, 0.15, y));

  let env = vec3f(0.005, 0.002, 0.001)
          + vec3f(4.80, 3.80, 2.80) * max(topStrip, 0.0)
          + vec3f(3.60, 1.90, 0.55) * max(diagStrip, 0.0)
          + vec3f(2.20, 0.65, 0.06) * max(lowerRightBounce, 0.0);
  return max(env, vec3f(0.0));
}

fn gyroid(p: vec3f) -> f32 {
  return dot(sin(p), cos(p.yzx));
}

struct CausticSample {
  primaryRibbon: f32,   // crisp slender golden-amber caustic fold
  secondaryRibbon: f32, // softer counter-flowing translucent amber veil
  ambientSwirl: f32,    // gentle, even, translucent amber body tint (no dead black patches)
  fieldVal: f32,        // scalar potential for smooth 3D gradient / micro-refraction
};

fn evalCausticRibbons(p: vec3f, t: f32) -> CausticSample {
  let ft = t * 0.36;
  // Higher, well-proportioned frequency aligned with the 0.44 italic shear
  // so 1-2 graceful slender ribbons flow inside every letter stroke simultaneously
  let fp = vec3f(p.x * 3.10 - p.y * 1.36, p.y * 3.45, p.z * 2.20);

  let w = vec3f(
    gyroid(fp * 0.68 + vec3f(ft * 0.42, -ft * 0.28, ft * 0.18)),
    gyroid(fp * 0.68 + vec3f(-ft * 0.30 + 2.3, ft * 0.34 + 1.1, -ft * 0.22)),
    gyroid(fp * 0.68 + vec3f(ft * 0.20 + 4.1, ft * 0.16 - 1.9, ft * 0.26 + 0.7))
  );
  let warped = fp + w * 0.72;

  let g1 = gyroid(warped * 1.08 + vec3f(ft * 0.32, -ft * 0.44, ft * 0.14));
  let g2 = gyroid(warped * 1.48 - w * 0.45 + vec3f(-ft * 0.38, ft * 0.30, -ft * 0.18));

  // Slender, graceful zero-crossing caustic ribbons (never giant solid slabs)
  let d1 = g1 / 0.25;
  let primaryRibbon = exp(-(d1 * d1));
  let d2 = (g2 - 0.12) / 0.34;
  let secondaryRibbon = exp(-(d2 * d2)) * 0.75;

  let fieldVal = g1 * 0.65 + g2 * 0.35;
  // Soft, balanced translucent amber body glow so all 3 letters stay cohesively illuminated
  let ambientSwirl = 0.22 + 0.38 * smoothstep(-0.85, 0.85, fieldVal);

  return CausticSample(primaryRibbon, secondaryRibbon, ambientSwirl, fieldVal);
}

fn evalGGX(N: vec3f, V: vec3f, L: vec3f, roughness: f32) -> f32 {
  let NdotL = clamp(dot(N, L), 0.0, 1.0);
  if (NdotL <= 0.0) {
    return 0.0;
  }
  let H = normalize(L + V);
  let NdotV = clamp(dot(N, V), 1e-4, 1.0);
  let NdotH = clamp(dot(N, H), 0.0, 1.0);

  let a = roughness * roughness;
  let a2 = a * a;
  let denom = NdotH * NdotH * (a2 - 1.0) + 1.0;
  let D = a2 / max(PI * denom * denom, 1e-6);

  let r = roughness + 1.0;
  let k = (r * r) * 0.125;
  let gV = NdotV / (NdotV * (1.0 - k) + k);
  let gL = NdotL / (NdotL * (1.0 - k) + k);

  let spec = (D * gV * gL) / max(4.0 * NdotV * NdotL, 1e-4) * NdotL;
  return min(spec, 16.0);
}

struct LiquidVolumeTrace {
  radiance: vec3f,
  alpha: f32,
};

// Deterministic 3-layer 3D parallax integration of translucent liquid-glass caustic ribbons
fn evalInternalLiquidVolume(
  startPos: vec3f,
  refrDir: vec3f,
  time: f32,
  frontFacing: f32,
  accentBoost: f32,
) -> LiquidVolumeTrace {
  let cavityMask = smoothstep(0.45, 0.92, frontFacing);
  if (cavityMask <= 0.005) {
    return LiquidVolumeTrace(vec3f(0.0), 0.0);
  }

  let slabDepth = clamp((startPos.z + 0.076) / max(-refrDir.z, 0.32), 0.03, 0.18);
  var strataU = array<f32, 3>(0.20, 0.52, 0.85);

  let lightDir = normalize(vec3f(-0.36, 0.78, 0.60));
  let halfV = normalize(lightDir - refrDir);

  var accum = vec3f(0.0);
  var trans = 1.0;

  for (var i: i32 = 0; i < 3; i = i + 1) {
    let uDepth = strataU[i];
    let dist = uDepth * slabDepth;
    let p = startPos + refrDir * dist;

    let s = evalCausticRibbons(p, time);
    let eps = 0.025;
    let hx = evalCausticRibbons(p + vec3f(eps, 0.0, 0.0), time).fieldVal;
    let hy = evalCausticRibbons(p + vec3f(0.0, eps, 0.0), time).fieldVal;
    let hz = evalCausticRibbons(p + vec3f(0.0, 0.0, eps), time).fieldVal;
    let Nf = normalize(vec3f(s.fieldVal - hx, s.fieldVal - hy, s.fieldVal - hz) + vec3f(0.0, 0.0, 0.60 * eps));

    let wrapDiff = clamp((dot(Nf, lightDir) + 0.55) / 1.55, 0.0, 1.0);
    let internalSpec = pow(clamp(dot(Nf, halfV), 1e-5, 1.0), 14.0) * 0.36;

    let ambientGlow = vec3f(0.42, 0.085, 0.004) * s.ambientSwirl * (0.72 + 0.45 * wrapDiff);
    let secondaryGlow = vec3f(1.55, 0.34, 0.012) * s.secondaryRibbon * (0.75 + 0.45 * wrapDiff);
    let primaryCore = pow(max(s.primaryRibbon, 1e-5), 2.6) * vec3f(2.20, 1.15, 0.28);
    let primaryGlow = vec3f(2.65, 1.05, 0.14) * s.primaryRibbon * (0.78 + 0.48 * wrapDiff)
                    + primaryCore * (0.65 + 0.45 * wrapDiff + internalSpec * 1.40);
    let specSheen = vec3f(2.20, 1.15, 0.28) * internalSpec * max(s.primaryRibbon, s.secondaryRibbon * 0.55);

    let stratumRadiance = (ambientGlow + secondaryGlow + primaryGlow + specSheen) * accentBoost;

    let carrierTrans = exp(-SIGMA_CARRIER * (dist * 0.45));
    let lw = (uDepth - 0.52) / 0.55;
    let layerWeight = exp(-(lw * lw));
    let layerAlpha = clamp(
      (s.ambientSwirl * 0.10 + s.secondaryRibbon * 0.12 + s.primaryRibbon * 0.16) * cavityMask * layerWeight,
      0.0,
      0.22,
    );
    let opticalEmit = 0.36 * cavityMask * layerWeight;

    accum += trans * opticalEmit * stratumRadiance * carrierTrans;
    trans *= (1.0 - layerAlpha);
  }

  let fluidAlpha = clamp(1.0 - trans, 0.0, 0.28);
  return LiquidVolumeTrace(accum, fluidAlpha);
}

// True screen-space 3-IOR chromatic refraction sampling the rendered 1x bgSceneTex
fn sampleRefractedBackdrop(
  fragUv: vec2f,
  V: vec3f,
  N: vec3f,
  localPos: vec3f,
  refractAmp: f32,
  fluidPerturb: vec2f,
  detailGain: f32,
) -> vec3f {
  let rR = refract(-V, N, 1.0 / 1.44);
  let rG = refract(-V, N, 1.0 / 1.50);
  let rB = refract(-V, N, 1.0 / 1.57);
  let lensOffset = vec2f(localPos.x * 0.042, localPos.y * 0.052) + fluidPerturb;

  let dNdcR = rR.xy * refractAmp + lensOffset;
  let dNdcG = rG.xy * refractAmp + lensOffset;
  let dNdcB = rB.xy * refractAmp + lensOffset;

  // WebGPU texture v=0 is top (+Y in NDC points up -> negate Y delta)
  let uvR = clamp(fragUv + vec2f(dNdcR.x * 0.5, -dNdcR.y * 0.5), vec2f(0.0), vec2f(1.0));
  let uvG = clamp(fragUv + vec2f(dNdcG.x * 0.5, -dNdcG.y * 0.5), vec2f(0.0), vec2f(1.0));
  let uvB = clamp(fragUv + vec2f(dNdcB.x * 0.5, -dNdcB.y * 0.5), vec2f(0.0), vec2f(1.0));

  let sR = textureSampleLevel(bgSceneTex, bgSampler, uvR, 0.0).r;
  let sG = textureSampleLevel(bgSceneTex, bgSampler, uvG, 0.0).g;
  let sB = textureSampleLevel(bgSceneTex, bgSampler, uvB, 0.0).b;
  let refrSample = vec3f(sR, sG, sB);

  // Extract fine grid/arc highlights above the local backdrop floor to preserve sharp refracted grid visibility
  let nb1 = textureSampleLevel(bgSceneTex, bgSampler, clamp(uvG + vec2f(0.006, 0.006), vec2f(0.0), vec2f(1.0)), 0.0).rgb;
  let nb2 = textureSampleLevel(bgSceneTex, bgSampler, clamp(uvG - vec2f(0.006, 0.006), vec2f(0.0), vec2f(1.0)), 0.0).rgb;
  let localFloor = min(refrSample, 0.5 * (nb1 + nb2));
  let detail = max(refrSample - localFloor, vec3f(0.0));

  return max(refrSample * 0.45 + detail * detailGain, vec3f(0.0));
}

// Pass 1b (cullMode: front): crystal-clear smoked dark-amber refraction + normal-oriented side-wall suppression
@fragment
fn fs_glass_back(in: VertexOut) -> @location(0) vec4f {
  let N_in = normalize(-in.worldNormal);
  let V = normalize(u.cameraPos.xyz - in.worldPos);
  let nDotV = clamp(dot(N_in, V), 0.0, 1.0);

  let res = max(u.motion.xy, vec2f(1.0));
  let fragUv = in.clipPos.xy / res;

  let backSideWallMask = 1.0 - smoothstep(0.24, 0.72, abs(N_in.z));
  let isWallOrBevel = 1.0 - smoothstep(0.95, 1.85, in.partKind);

  let domeN = normalize(N_in + vec3f(in.localPos.x * 0.12, in.localPos.y * 0.24, 0.0));
  let refractAmp = mix(mix(0.14, 0.34, isWallOrBevel), 0.08, backSideWallMask);

  let c0 = evalCausticRibbons(in.localPos, u.cameraPos.w).fieldVal;
  let cx = evalCausticRibbons(in.localPos + vec3f(0.035, 0.0, 0.0), u.cameraPos.w).fieldVal;
  let cy = evalCausticRibbons(in.localPos + vec3f(0.0, 0.035, 0.0), u.cameraPos.w).fieldVal;
  let fluidGrad = clamp(vec2f(cx - c0, cy - c0) / 0.035, vec2f(-2.0), vec2f(2.0));
  let fluidPerturb = fluidGrad * (0.014 * (1.0 - backSideWallMask));
  let backDetailGain = mix(6.8, 0.45, backSideWallMask);
  let refractedBg = sampleRefractedBackdrop(fragUv, V, domeN, in.localPos, refractAmp, fluidPerturb, backDetailGain);

  let isAccentTab = in.materialId < 1.5;
  let accentBoost = select(1.0, 1.14, isAccentTab);

  let carrierTrans = exp(-SIGMA_CARRIER * 0.28);
  let interiorBack = refractedBg * carrierTrans * accentBoost + vec3f(0.012, 0.0020, 0.0002) * accentBoost;

  let backEdgeSoft = smoothstep(0.08, 0.36, nDotV) * smoothstep(0.18, 0.54, abs(N_in.z));
  let internalRim = pow(max(1.0 - nDotV, 1e-5), 2.8) * isWallOrBevel * mix(1.0, 0.06, backSideWallMask) * backEdgeSoft;
  let backBevel = refractedBg * carrierTrans * mix(0.68, 0.16, backSideWallMask)
                + vec3f(0.025, 0.005, 0.0005) * accentBoost * mix(0.28, 1.0, backEdgeSoft)
                + vec3f(0.68, 0.18, 0.010) * internalRim * accentBoost
                + vec3f(1.25, 0.55, 0.10) * pow(max(internalRim, 1e-5), 2.4) * 0.45;

  let hdrColor = mix(interiorBack, backBevel, max(isWallOrBevel * 0.55, backSideWallMask * 0.85));
  return vec4f(clamp(hdrColor, vec3f(0.0), vec3f(22.0)), 1.0);
}

// Pass 1c (cullMode: back, premultiplied blend: one, one-minus-src-alpha):
// Luxury Apple Liquid Glass front shell (side-wall glare killed via baseN.z) + caustic silk ribbons
@fragment
fn fs_glass_front(in: VertexOut) -> @location(0) vec4f {
  let baseN = normalize(in.worldNormal);

  let frontFacing = smoothstep(0.24, 0.72, baseN.z);
  let sideWallMask = 1.0 - frontFacing;
  let frontBevelMask = frontFacing * (1.0 - smoothstep(1.55, 1.98, in.partKind));
  let isInterior = smoothstep(1.48, 1.98, in.partKind);
  let innerMeniscus = exp(-pow((in.partKind - 1.72) / 0.24, 2.0)) * frontFacing;

  let domeOffset = vec3f(in.localPos.x * 0.075, in.localPos.y * 0.15, 0.0) * isInterior;
  let N = normalize(baseN + domeOffset);

  let V = normalize(u.cameraPos.xyz - in.worldPos);
  let R = reflect(-V, N);
  let nDotV = clamp(dot(N, V), 0.0, 1.0);

  let dndu = dpdx(N);
  let dndv = dpdy(N);
  let variance = clamp(dot(dndu, dndu) + dot(dndv, dndv), 0.0, 0.35);
  let aaRoughSharp = sqrt(0.036 * 0.036 + variance * 0.50);
  let aaRoughSheen = sqrt(0.15 * 0.15 + variance * 0.35);
  let aaWidth = sqrt(variance);

  let m0 = u.model[0].xyz;
  let m1 = u.model[1].xyz;
  let m2 = u.model[2].xyz;
  let V_local = normalize(vec3f(dot(m0, V), dot(m1, V), dot(m2, V)));
  let N_local = normalize(normalize(in.localNormal) + domeOffset);
  let refrLocal = refract(-V_local, N_local, 1.0 / 1.50);
  let refrDir = normalize(select(-V_local, refrLocal, dot(refrLocal, refrLocal) > 1e-5));

  let isAccentTab = in.materialId < 1.5;
  let accentBoost = select(1.0, 1.14, isAccentTab);

  let liquid = evalInternalLiquidVolume(in.localPos, refrDir, u.cameraPos.w, frontFacing, accentBoost);

  let res = max(u.motion.xy, vec2f(1.0));
  let fragUv = in.clipPos.xy / res;
  let bevelAmp = mix(mix(0.14, 0.42, frontBevelMask), 0.08, sideWallMask);
  let bevelRefrBg = sampleRefractedBackdrop(fragUv, V, N, in.localPos, bevelAmp, vec2f(0.0), 6.8 * frontFacing);
  let bevelCarrierTrans = exp(-SIGMA_CARRIER * 0.24);
  let bevelRefracted = bevelRefrBg * bevelCarrierTrans * accentBoost;

  let sideSpecScale = mix(1.0, 0.06, sideWallMask);
  let silhouetteFade = smoothstep(0.08, 0.34, nDotV) * smoothstep(0.26, 0.62, frontFacing);
  let fresnel = (0.04 + 0.96 * pow(max(1.0 - nDotV, 1e-5), 4.4)) * mix(1.0, 0.12, sideWallMask);
  let env = sampleAmberStudioEnv(R, aaWidth);

  let keyDir = normalize(vec3f(-0.35, 0.82, 0.72));
  let rimDir = normalize(vec3f(0.68, 0.42, 0.56));
  let specSharp = (evalGGX(N, V, keyDir, aaRoughSharp) * 3.1 + evalGGX(N, V, rimDir, aaRoughSharp) * 1.9)
                * sideSpecScale * silhouetteFade;
  let specSheen = (evalGGX(N, V, keyDir, aaRoughSheen) * 0.88 + evalGGX(N, V, rimDir, aaRoughSheen) * 0.48) * sideSpecScale;

  let bevelTopBias = smoothstep(-0.35, 0.75, baseN.y - baseN.x * 0.22);
  let rimTone = mix(vec3f(2.40, 0.68, 0.06), vec3f(5.20, 4.15, 2.95), bevelTopBias);
  let studioDirectional = clamp(dot(env, vec3f(0.24, 0.22, 0.16)) + specSharp * 0.85, 0.0, 2.8);
  let rimHairline = pow(max(1.0 - nDotV, 1e-5), 2.8);
  let bevelRimGlow = frontBevelMask * frontFacing * silhouetteFade * rimTone * (0.20 + 1.15 * rimHairline)
                   * (0.35 + 0.65 * studioDirectional) * sideSpecScale / (1.0 + variance * 2.0);

  let meniscusAbsorb = exp(-vec3f(1.35, 3.40, 6.20) * (innerMeniscus * 0.58));

  let bevelCoverage = frontBevelMask * 0.22 + innerMeniscus * 0.16 + sideWallMask * 0.14;
  let outAlpha = clamp(
    liquid.alpha + (1.0 - liquid.alpha) * (fresnel * 0.80 + bevelCoverage),
    0.045,
    0.92
  );

  let transmittedInterior = (liquid.radiance + bevelRefracted * frontBevelMask * (1.0 - liquid.alpha))
                          * (1.0 - fresnel) * meniscusAbsorb;

  let glassReflect = env * (fresnel * 1.05 * silhouetteFade + 0.06 * isInterior) * frontFacing * sideSpecScale
                   + vec3f(5.00, 4.00, 2.90) * specSharp
                   + vec3f(2.40, 0.72, 0.08) * specSheen
                   + bevelRimGlow;

  let outRgb = clamp(transmittedInterior + glassReflect, vec3f(0.0), vec3f(22.0));
  return vec4f(outRgb, outAlpha);
}
