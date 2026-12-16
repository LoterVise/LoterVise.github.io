struct SkillSceneUniforms {
  cameraPos: vec4f, // xyz = camera world pos, w = time
  motion: vec4f,    // x = res.x, y = res.y, z = shakeNdc.x, w = shakeNdc.y
};

struct SkillInstance {
  mvp: mat4x4f,
  model: mat4x4f,
  sigma: vec4f,   // xyz = Beer-Lambert absorption, w = icon layer index
  rimTint: vec4f, // xyz = HDR Fresnel/env accent tint, w = icon reveal factor
};

@group(0) @binding(0) var<uniform> scene: SkillSceneUniforms;
@group(0) @binding(1) var bgSampler: sampler;
@group(0) @binding(2) var bgSceneTex: texture_2d<f32>;
@group(0) @binding(3) var<storage, read> instances: array<SkillInstance>;
@group(0) @binding(4) var iconSampler: sampler;
@group(0) @binding(5) var skillIconsTex: texture_2d_array<f32>;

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
  @location(3) @interpolate(perspective, centroid) localNormal: vec3f,
  @location(4) @interpolate(perspective, centroid) partKind: f32,
  @location(5) @interpolate(flat) instIdx: u32,
};

@vertex
fn vs_skill(in: VertexIn, @builtin(instance_index) instIdx: u32) -> VertexOut {
  let inst = instances[instIdx];
  var out: VertexOut;
  out.clipPos = inst.mvp * vec4f(in.pos, 1.0);
  out.worldPos = (inst.model * vec4f(in.pos, 1.0)).xyz;
  out.worldNormal = normalize((inst.model * vec4f(in.normal, 0.0)).xyz);
  out.localPos = in.pos;
  out.localNormal = in.normal;
  out.partKind = in.partKind;
  out.instIdx = instIdx;
  return out;
}

const PI: f32 = 3.14159265;

fn sampleSkillStudioEnv(R: vec3f, aaWidth: f32, rimTint: vec3f) -> vec3f {
  let x = R.x;
  let y = R.y;

  let topCurve = 0.34 + 0.12 * x * x;
  let wTop = 0.072 + aaWidth * 0.18;
  let topStrip = exp(-pow((y - topCurve) / wTop, 2.0))
               * (1.0 - smoothstep(0.28, 0.80, abs(x)));

  let diagCoord = y * 0.88 - x * 0.35;
  let wDiag = 0.080 + aaWidth * 0.18;
  let diagStrip = exp(-pow((diagCoord - 0.28) / wDiag, 2.0))
                * smoothstep(-0.30, 0.65, y);

  let wRim = 0.085 + aaWidth * 0.18;
  let lowerRightBounce = exp(-pow((x - 0.62) / wRim, 2.0))
                       * (1.0 - smoothstep(-0.65, 0.15, y));

  let diagColor = mix(vec3f(1.55, 1.44, 1.38), rimTint * 1.65, 0.72);
  let bounceColor = mix(vec3f(1.35, 1.40, 1.55), rimTint * 1.75, 0.82);

  let env = vec3f(0.005, 0.004, 0.005)
          + vec3f(2.35, 2.10, 1.82) * max(topStrip, 0.0)
          + diagColor * max(diagStrip, 0.0)
          + bounceColor * max(lowerRightBounce, 0.0);
  return max(env, vec3f(0.0));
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

fn sampleRefractedBackdrop(
  fragUv: vec2f,
  V: vec3f,
  N: vec3f,
  localPos: vec3f,
  refractAmp: f32,
) -> vec3f {
  let rR = refract(-V, N, 1.0 / 1.44);
  let rG = refract(-V, N, 1.0 / 1.50);
  let rB = refract(-V, N, 1.0 / 1.57);
  let lensOffset = vec2f(localPos.x * 0.058, localPos.y * 0.058);

  let dNdcR = rR.xy * refractAmp + lensOffset;
  let dNdcG = rG.xy * refractAmp + lensOffset;
  let dNdcB = rB.xy * refractAmp + lensOffset;

  let uvR = clamp(fragUv + vec2f(dNdcR.x * 0.5, -dNdcR.y * 0.5), vec2f(0.0), vec2f(1.0));
  let uvG = clamp(fragUv + vec2f(dNdcG.x * 0.5, -dNdcG.y * 0.5), vec2f(0.0), vec2f(1.0));
  let uvB = clamp(fragUv + vec2f(dNdcB.x * 0.5, -dNdcB.y * 0.5), vec2f(0.0), vec2f(1.0));

  let sR = textureSampleLevel(bgSceneTex, bgSampler, uvR, 0.0).r;
  let sG = textureSampleLevel(bgSceneTex, bgSampler, uvG, 0.0).g;
  let sB = textureSampleLevel(bgSceneTex, bgSampler, uvB, 0.0).b;
  let refrSample = vec3f(sR, sG, sB);

  let nb1 = textureSampleLevel(bgSceneTex, bgSampler, clamp(uvG + vec2f(0.006, 0.006), vec2f(0.0), vec2f(1.0)), 0.0).rgb;
  let nb2 = textureSampleLevel(bgSceneTex, bgSampler, clamp(uvG - vec2f(0.006, 0.006), vec2f(0.0), vec2f(1.0)), 0.0).rgb;
  let localFloor = min(refrSample, 0.5 * (nb1 + nb2));
  let detail = max(refrSample - localFloor, vec3f(0.0));

  return max(refrSample * 0.52 + detail * 6.8, vec3f(0.0));
}

// Pass 1b (cullMode: front): crystal-clear tinted/colorless squircle back lens + studio grid refraction
fn evalStaticCrystalGrain(localPos: vec3f, parallax: vec2f) -> f32 {
  let p = vec3f(localPos.xy + parallax, localPos.z);
  let a = sin(p.x * 16.0) * cos(p.y * 16.0)
        + sin(p.y * 19.0) * cos(p.z * 21.0)
        + sin(p.z * 23.0) * cos(p.x * 17.0);
  let b = sin(p.x * 31.0 - p.y * 14.0) * cos(p.y * 29.0 + p.x * 11.0);
  return 0.5 + 0.32 * clamp(a * 0.35 + b * 0.25, -1.0, 1.0);
}

@fragment
fn fs_skill_back(in: VertexOut) -> @location(0) vec4f {
  let inst = instances[in.instIdx];
  let sigma = inst.sigma.xyz;
  let rimTint = inst.rimTint.xyz;

  let N_in = normalize(-in.worldNormal);
  let V = normalize(scene.cameraPos.xyz - in.worldPos);
  let V_sym = normalize(vec3f(V.x * 0.14, V.y * 0.22, max(V.z, 0.25)));
  let nDotV = clamp(dot(N_in, V_sym), 0.0, 1.0);

  let res = max(scene.motion.xy, vec2f(1.0));
  let fragUv = in.clipPos.xy / res;

  let backSideWallMask = 1.0 - smoothstep(0.24, 0.72, abs(N_in.z));
  let isWallOrBevel = 1.0 - smoothstep(0.95, 1.85, in.partKind);

  let domeN = normalize(N_in + vec3f(in.localPos.x * 0.28, in.localPos.y * 0.28, 0.0));
  let refractAmp = mix(mix(0.14, 0.34, isWallOrBevel), 0.08, backSideWallMask);
  let refractedBg = sampleRefractedBackdrop(fragUv, V, domeN, in.localPos, refractAmp);

  let carrierTrans = exp(-sigma * 0.42);
  let sigmaMax = max(sigma.r, max(sigma.g, sigma.b));
  let sigmaMin = min(sigma.r, min(sigma.g, sigma.b));
  let tintAmount = clamp((sigmaMax - sigmaMin) * 0.65, 0.0, 1.0);

  let grain = evalStaticCrystalGrain(in.localPos, domeN.xy * 0.045);
  let crystalMod = 0.74 + 0.52 * grain;
  let internalKey = smoothstep(-0.55, 0.75, in.localPos.y * 0.65 + 0.10);
  let lowerDelta = in.localPos.xy - vec2f(0.0, -0.14);
  let causticPool = 0.68 + 0.32 * exp(-dot(lowerDelta, lowerDelta) * 3.8);

  let clearQuartz = vec3f(0.014, 0.016, 0.022) * crystalMod;
  let tintedVolume = rimTint * (0.042 + 0.072 * internalKey) * causticPool * crystalMod * tintAmount;
  let scatterBias = clearQuartz + tintedVolume;
  let interiorBack = refractedBg * carrierTrans + scatterBias;

  let backEdgeSoft = smoothstep(0.08, 0.36, nDotV) * smoothstep(0.18, 0.54, abs(N_in.z));
  let internalRim = pow(max(1.0 - nDotV, 1e-5), 2.8) * isWallOrBevel * mix(1.0, 0.06, backSideWallMask) * backEdgeSoft;
  let backBevel = refractedBg * carrierTrans * mix(0.68, 0.24, backSideWallMask)
                + scatterBias * 1.25
                + rimTint * (0.42 + 0.18 * tintAmount) * internalRim
                + mix(rimTint, vec3f(1.0), 0.25) * pow(max(internalRim, 1e-5), 2.4) * 0.22;

  let hdrColor = mix(interiorBack, backBevel, max(isWallOrBevel * 0.55, backSideWallMask * 0.85));
  return vec4f(clamp(hdrColor, vec3f(0.0), vec3f(18.0)), 1.0);
}

// Pass 1c (cullMode: back, premultiplied blend: one, one-minus-src-alpha):
// Apple Liquid Glass rounded squircle front shell + parallax-refracted skill emblem inside the glass
@fragment
fn fs_skill_front(in: VertexOut) -> @location(0) vec4f {
  let inst = instances[in.instIdx];
  let sigma = inst.sigma.xyz;
  let layerIdx = i32(round(inst.sigma.w));
  let rimTint = inst.rimTint.xyz;
  let iconReveal = inst.rimTint.w;

  let baseN = normalize(in.worldNormal);
  let frontFacing = smoothstep(0.24, 0.72, baseN.z);
  let sideWallMask = 1.0 - frontFacing;
  let frontBevelMask = frontFacing * (1.0 - smoothstep(1.55, 1.98, in.partKind));
  let isInterior = smoothstep(1.48, 1.98, in.partKind);
  let innerMeniscus = exp(-pow((in.partKind - 1.72) / 0.24, 2.0)) * frontFacing;

  let domeOffset = vec3f(in.localPos.x * 0.16, in.localPos.y * 0.16, 0.0) * isInterior;
  let N = normalize(baseN + domeOffset);

  let V = normalize(scene.cameraPos.xyz - in.worldPos);
  let V_tile = normalize(vec3f(V.x * 0.14, V.y * 0.22, max(V.z, 0.25)));
  let R = reflect(-V_tile, N);
  let nDotV = clamp(dot(N, V_tile), 0.0, 1.0);

  let dndu = dpdx(N);
  let dndv = dpdy(N);
  let variance = clamp(dot(dndu, dndu) + dot(dndv, dndv), 0.0, 0.35);
  let aaRoughSharp = sqrt(0.056 * 0.056 + variance * 0.45);
  let aaRoughSheen = sqrt(0.16 * 0.16 + variance * 0.35);
  let aaWidth = sqrt(variance);

  let m0 = inst.model[0].xyz;
  let m1 = inst.model[1].xyz;
  let m2 = inst.model[2].xyz;
  let V_local = normalize(vec3f(dot(m0, V), dot(m1, V), dot(m2, V)));
  let N_local = normalize(normalize(in.localNormal) + domeOffset);
  let refrLocal = refract(-V_local, N_local, 1.0 / 1.50);
  let refrDir = normalize(select(-V_local, refrLocal, dot(refrLocal, refrLocal) > 1e-5));

  // Sample embedded technology icon suspended at z = -0.015 inside the glass slab
  let iconDepth = clamp((-0.015 - in.localPos.z) / min(refrDir.z, -0.35), 0.0, 0.16);
  let iconLocalXY = in.localPos.xy + refrDir.xy * iconDepth;
  let iconUv = vec2f(iconLocalXY.x + 0.5, 0.5 - iconLocalXY.y);
  let shadowUv = iconUv + refrDir.xy * 0.024 + vec2f(-0.008, 0.012);
  let iconDdx = dpdx(iconUv);
  let iconDdy = dpdy(iconUv);

  let boundsMask = step(0.02, iconUv.x) * step(iconUv.x, 0.98) * step(0.02, iconUv.y) * step(iconUv.y, 0.98);
  let shadowBounds = step(0.02, shadowUv.x) * step(shadowUv.x, 0.98) * step(0.02, shadowUv.y) * step(shadowUv.y, 0.98);

  let cavityMask = smoothstep(0.38, 0.86, frontFacing);
  var iconSample = vec4f(0.0);
  var shadowSample = vec4f(0.0);
  if (iconReveal > 0.001 && cavityMask > 0.001) {
    if (boundsMask > 0.5) {
      iconSample = textureSampleGrad(skillIconsTex, iconSampler, clamp(iconUv, vec2f(0.0), vec2f(1.0)), layerIdx, iconDdx, iconDdy);
    }
    if (shadowBounds > 0.5) {
      shadowSample = textureSampleGrad(skillIconsTex, iconSampler, clamp(shadowUv, vec2f(0.0), vec2f(1.0)), layerIdx, iconDdx, iconDdy);
    }
  }

  let iconAlpha = iconSample.a * boundsMask * cavityMask * iconReveal;
  let shadowAlpha = shadowSample.a * shadowBounds * cavityMask * iconReveal * (1.0 - iconAlpha);

  let frontTrans = mix(vec3f(1.0), exp(-sigma * 0.10), 0.28);
  let iconColor = iconSample.rgb * frontTrans * (1.14 + 0.18 * nDotV) * iconAlpha;

  let crystalFront = evalStaticCrystalGrain(in.localPos, refrDir.xy * 0.032);

  var bevelRefracted = vec3f(0.0);
  if (frontBevelMask > 0.001) {
    let res = max(scene.motion.xy, vec2f(1.0));
    let fragUv = in.clipPos.xy / res;
    let bevelAmp = mix(mix(0.14, 0.42, frontBevelMask), 0.08, sideWallMask);
    let bevelRefrBg = sampleRefractedBackdrop(fragUv, V, N, in.localPos, bevelAmp);
    let bevelCarrierTrans = exp(-sigma * 0.34);
    bevelRefracted = bevelRefrBg * bevelCarrierTrans;
  }

  let sideSpecScale = mix(1.0, 0.06, sideWallMask);
  let traySoftness = mix(0.76, 1.0, clamp(iconReveal, 0.0, 1.0));
  let fresnel = (0.04 + 0.96 * pow(max(1.0 - nDotV, 1e-5), 4.4)) * mix(1.0, 0.12, sideWallMask);
  let env = sampleSkillStudioEnv(R, aaWidth, rimTint);

  let keyDir = normalize(vec3f(-0.08, 0.86, 0.78));
  let rimDir = normalize(vec3f(0.48, 0.52, 0.68));
  let specSharp = (evalGGX(N, V_tile, keyDir, aaRoughSharp) * 1.12 + evalGGX(N, V_tile, rimDir, aaRoughSharp) * 1.02)
                * sideSpecScale * traySoftness;
  let specSheen = (evalGGX(N, V_tile, keyDir, aaRoughSheen) * 0.55 + evalGGX(N, V_tile, rimDir, aaRoughSheen) * 0.42)
                * sideSpecScale;

  let bevelTopBias = smoothstep(-0.35, 0.78, baseN.y);
  let rimTone = mix(rimTint * 1.85, vec3f(2.05, 1.82, 1.60), bevelTopBias);
  let studioDirectional = clamp(dot(env, vec3f(0.20, 0.18, 0.14)) + specSharp * 0.68, 0.0, 1.35);
  let rimHairline = pow(max(1.0 - nDotV, 1e-5), 2.8);
  let silhouetteFade = smoothstep(0.08, 0.30, nDotV);
  let bevelRimGlow = frontBevelMask * frontFacing * silhouetteFade * traySoftness * rimTone
                   * (0.18 + 1.05 * rimHairline) * (0.35 + 0.65 * studioDirectional)
                   * sideSpecScale / (1.0 + variance * 2.0);

  let meniscusAbsorb = exp(-(sigma * 1.85 + vec3f(0.35)) * (innerMeniscus * 0.42));
  let shadowDim = 1.0 - shadowAlpha * 0.48;

  let bevelCoverage = frontBevelMask * 0.22 + innerMeniscus * 0.16 + sideWallMask * 0.14;
  let interiorAlpha = clamp(iconAlpha * 0.90 + shadowAlpha * 0.35, 0.0, 0.94);
  let outAlpha = clamp(
    interiorAlpha + (1.0 - interiorAlpha) * (fresnel * 0.80 + bevelCoverage),
    0.045,
    0.95
  );

  let transmittedInterior = (iconColor + bevelRefracted * frontBevelMask * (1.0 - interiorAlpha))
                          * (1.0 - fresnel) * meniscusAbsorb * shadowDim;

  let glassReflect = env * (fresnel * 1.05 + (0.048 + 0.036 * crystalFront) * isInterior) * frontFacing * sideSpecScale
                   + vec3f(2.15, 1.95, 1.72) * specSharp * silhouetteFade
                   + mix(vec3f(1.35, 1.35, 1.55), rimTint * 1.80, 0.75) * specSheen
                   + bevelRimGlow;

  let outRgb = clamp(transmittedInterior + glassReflect, vec3f(0.0), vec3f(18.0));
  return vec4f(outRgb, outAlpha);
}
