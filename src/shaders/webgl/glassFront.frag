in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec3 vLocalNormal;
in float vMaterialId;
in float vGlyphNormY;
in float vPartKind;

uniform mat4 uModel;
uniform vec4 uCameraPos;
uniform vec4 uMotion; // x: res.x, y: res.y, z: shakeNdc.x, w: shakeNdc.y
uniform float uHdrPass;

out vec4 fragColor;

vec3 sampleAmberStudioEnv(vec3 R, float aaWidth) {
  float x = R.x;
  float y = R.y;

  float topCurve = 0.34 + 0.12 * x * x;
  float wTop = 0.072 + aaWidth * 0.18;
  float topStrip = exp(-pow((y - topCurve) / wTop, 2.0))
                 * (1.0 - smoothstep(0.28, 0.80, abs(x)));

  float diagCoord = y * 0.80 - x * 0.60;
  float wDiag = 0.065 + aaWidth * 0.16;
  float diagStrip = exp(-pow((diagCoord - 0.24) / wDiag, 2.0))
                  * smoothstep(-0.30, 0.65, y);

  float wRim = 0.085 + aaWidth * 0.18;
  float lowerRightBounce = exp(-pow((x - 0.62) / wRim, 2.0))
                         * (1.0 - smoothstep(-0.65, 0.15, y));

  vec3 env = vec3(0.005, 0.002, 0.001)
           + vec3(4.80, 3.80, 2.80) * max(topStrip, 0.0)
           + vec3(3.60, 1.90, 0.55) * max(diagStrip, 0.0)
           + vec3(2.20, 0.65, 0.06) * max(lowerRightBounce, 0.0);
  return max(env, vec3(0.0));
}

float evalGGX(vec3 N, vec3 V, vec3 L, float roughness) {
  float NdotL = clamp(dot(N, L), 0.0, 1.0);
  if (NdotL <= 0.0) return 0.0;
  vec3 H = normalize(L + V);
  float NdotV = clamp(dot(N, V), 1e-4, 1.0);
  float NdotH = clamp(dot(N, H), 0.0, 1.0);

  float a = roughness * roughness;
  float a2 = a * a;
  float denom = NdotH * NdotH * (a2 - 1.0) + 1.0;
  float D = a2 / max(PI * denom * denom, 1e-6);

  float r = roughness + 1.0;
  float k = (r * r) * 0.125;
  float gV = NdotV / (NdotV * (1.0 - k) + k);
  float gL = NdotL / (NdotL * (1.0 - k) + k);

  float spec = (D * gV * gL) / max(4.0 * NdotV * NdotL, 1e-4) * NdotL;
  return min(spec, 16.0);
}

struct LiquidVolumeTrace {
  vec3 radiance;
  float alpha;
};

LiquidVolumeTrace evalInternalLiquidVolume(
  vec3 startPos,
  vec3 refrDir,
  float time,
  float frontFacing,
  float accentBoost
) {
  float cavityMask = smoothstep(0.45, 0.92, frontFacing);
  if (cavityMask <= 0.005) {
    return LiquidVolumeTrace(vec3(0.0), 0.0);
  }

  float slabDepth = clamp((startPos.z + 0.076) / max(-refrDir.z, 0.32), 0.03, 0.18);
  float strataU[3] = float[3](0.20, 0.52, 0.85);

  vec3 lightDir = normalize(vec3(-0.36, 0.78, 0.60));
  vec3 halfV = normalize(lightDir - refrDir);

  vec3 accum = vec3(0.0);
  float trans = 1.0;

  for (int i = 0; i < 3; i++) {
    float uDepth = strataU[i];
    float dist = uDepth * slabDepth;
    vec3 p = startPos + refrDir * dist;

    CausticSample s = evalCausticRibbons(p, time);
    float eps = 0.025;
    float hx = evalCausticRibbons(p + vec3(eps, 0.0, 0.0), time).fieldVal;
    float hy = evalCausticRibbons(p + vec3(0.0, eps, 0.0), time).fieldVal;
    float hz = evalCausticRibbons(p + vec3(0.0, 0.0, eps), time).fieldVal;
    vec3 Nf = normalize(vec3(s.fieldVal - hx, s.fieldVal - hy, s.fieldVal - hz) + vec3(0.0, 0.0, 0.60 * eps));

    float wrapDiff = clamp((dot(Nf, lightDir) + 0.55) / 1.55, 0.0, 1.0);
    float internalSpec = pow(clamp(dot(Nf, halfV), 1e-5, 1.0), 14.0) * 0.36;

    vec3 ambientGlow = vec3(0.42, 0.085, 0.004) * s.ambientSwirl * (0.72 + 0.45 * wrapDiff);
    vec3 secondaryGlow = vec3(1.55, 0.34, 0.012) * s.secondaryRibbon * (0.75 + 0.45 * wrapDiff);
    vec3 primaryCore = pow(max(s.primaryRibbon, 1e-5), 2.6) * vec3(2.20, 1.15, 0.28);
    vec3 primaryGlow = vec3(2.65, 1.05, 0.14) * s.primaryRibbon * (0.78 + 0.48 * wrapDiff)
                     + primaryCore * (0.65 + 0.45 * wrapDiff + internalSpec * 1.40);
    vec3 specSheen = vec3(2.20, 1.15, 0.28) * internalSpec * max(s.primaryRibbon, s.secondaryRibbon * 0.55);

    vec3 stratumRadiance = (ambientGlow + secondaryGlow + primaryGlow + specSheen) * accentBoost;

    vec3 carrierTrans = exp(-SIGMA_CARRIER * (dist * 0.45));
    float lw = (uDepth - 0.52) / 0.55;
    float layerWeight = exp(-(lw * lw));
    float layerAlpha = clamp(
      (s.ambientSwirl * 0.10 + s.secondaryRibbon * 0.12 + s.primaryRibbon * 0.16) * cavityMask * layerWeight,
      0.0,
      0.22
    );
    float opticalEmit = 0.36 * cavityMask * layerWeight;

    accum += trans * opticalEmit * stratumRadiance * carrierTrans;
    trans *= (1.0 - layerAlpha);
  }

  float fluidAlpha = clamp(1.0 - trans, 0.0, 0.28);
  return LiquidVolumeTrace(accum, fluidAlpha);
}

vec3 sampleRefractedBackdrop(vec2 screenNdc, float aspect, vec3 V, vec3 N, vec3 localPos, float refractAmp, vec2 fluidPerturb) {
  vec3 rR = refract(-V, N, 1.0 / 1.44);
  vec3 rG = refract(-V, N, 1.0 / 1.50);
  vec3 rB = refract(-V, N, 1.0 / 1.57);
  vec2 lensOffset = vec2(localPos.x * 0.042, localPos.y * 0.052) + fluidPerturb;

  float bgR = evalStudioBackdrop(screenNdc + rR.xy * refractAmp + lensOffset, aspect, 4.6, 0.45).r;
  float bgG = evalStudioBackdrop(screenNdc + rG.xy * refractAmp + lensOffset, aspect, 4.6, 0.45).g;
  float bgB = evalStudioBackdrop(screenNdc + rB.xy * refractAmp + lensOffset, aspect, 4.6, 0.45).b;
  return vec3(bgR, bgG, bgB);
}

void main() {
  vec3 baseN = normalize(vWorldNormal);
  float frontFacing = smoothstep(0.24, 0.72, baseN.z);
  float sideWallMask = 1.0 - frontFacing;
  float frontBevelMask = frontFacing * (1.0 - smoothstep(1.55, 1.98, vPartKind));
  float isInterior = smoothstep(1.48, 1.98, vPartKind);
  float innerMeniscus = exp(-pow((vPartKind - 1.72) / 0.24, 2.0)) * frontFacing;

  vec3 domeOffset = vec3(vLocalPos.x * 0.075, vLocalPos.y * 0.15, 0.0) * isInterior;
  vec3 N = normalize(baseN + domeOffset);

  vec3 V = normalize(uCameraPos.xyz - vWorldPos);
  vec3 R = reflect(-V, N);
  float nDotV = clamp(dot(N, V), 0.0, 1.0);

  vec3 dndu = dFdx(N);
  vec3 dndv = dFdy(N);
  float variance = clamp(dot(dndu, dndu) + dot(dndv, dndv), 0.0, 0.35);
  float aaRoughSharp = sqrt(0.028 * 0.028 + variance * 0.45);
  float aaRoughSheen = sqrt(0.15 * 0.15 + variance * 0.35);
  float aaWidth = sqrt(variance);

  vec3 m0 = uModel[0].xyz;
  vec3 m1 = uModel[1].xyz;
  vec3 m2 = uModel[2].xyz;
  vec3 V_local = normalize(vec3(dot(m0, V), dot(m1, V), dot(m2, V)));
  vec3 N_local = normalize(normalize(vLocalNormal) + domeOffset);
  vec3 refrLocal = refract(-V_local, N_local, 1.0 / 1.50);
  vec3 refrDir = normalize(dot(refrLocal, refrLocal) > 1e-5 ? refrLocal : -V_local);

  bool isAccentTab = vMaterialId < 1.5;
  float accentBoost = isAccentTab ? 1.14 : 1.0;

  LiquidVolumeTrace liquid = evalInternalLiquidVolume(vLocalPos, refrDir, uCameraPos.w, frontFacing, accentBoost);

  vec2 res = max(uMotion.xy, vec2(1.0));
  float aspect = res.x / res.y;
  // WebGL2 gl_FragCoord.y is bottom-up, matching bg.frag vUv
  vec2 fragUv = gl_FragCoord.xy / res;
  vec2 screenNdc = (fragUv * 2.0 - 1.0) - uMotion.zw;
  float bevelAmp = mix(mix(0.14, 0.42, frontBevelMask), 0.08, sideWallMask);
  vec3 bevelRefrBg = sampleRefractedBackdrop(screenNdc, aspect, V, N, vLocalPos, bevelAmp, vec2(0.0));
  vec3 bevelCarrierTrans = exp(-SIGMA_CARRIER * 0.24);
  vec3 bevelRefracted = bevelRefrBg * bevelCarrierTrans * accentBoost;

  float sideSpecScale = mix(1.0, 0.06, sideWallMask);
  float fresnel = (0.04 + 0.96 * pow(max(1.0 - nDotV, 1e-5), 4.4)) * mix(1.0, 0.12, sideWallMask);
  vec3 env = sampleAmberStudioEnv(R, aaWidth);

  vec3 keyDir = normalize(vec3(-0.35, 0.82, 0.72));
  vec3 rimDir = normalize(vec3(0.68, 0.42, 0.56));
  float specSharp = (evalGGX(N, V, keyDir, aaRoughSharp) * 3.1 + evalGGX(N, V, rimDir, aaRoughSharp) * 1.9) * sideSpecScale;
  float specSheen = (evalGGX(N, V, keyDir, aaRoughSheen) * 0.88 + evalGGX(N, V, rimDir, aaRoughSheen) * 0.48) * sideSpecScale;

  float bevelTopBias = smoothstep(-0.35, 0.75, baseN.y - baseN.x * 0.22);
  vec3 rimTone = mix(vec3(2.40, 0.68, 0.06), vec3(5.20, 4.15, 2.95), bevelTopBias);
  float studioDirectional = clamp(dot(env, vec3(0.24, 0.22, 0.16)) + specSharp * 0.85, 0.0, 2.8);
  float rimHairline = pow(max(1.0 - nDotV, 1e-5), 2.8);
  vec3 bevelRimGlow = frontBevelMask * frontFacing * rimTone * (0.20 + 1.15 * rimHairline)
                    * (0.35 + 0.65 * studioDirectional) * sideSpecScale / (1.0 + variance * 2.0);

  vec3 meniscusAbsorb = exp(-vec3(1.35, 3.40, 6.20) * (innerMeniscus * 0.58));

  float bevelCoverage = frontBevelMask * 0.22 + innerMeniscus * 0.16 + sideWallMask * 0.14;
  float outAlpha = clamp(
    liquid.alpha + (1.0 - liquid.alpha) * (fresnel * 0.80 + bevelCoverage),
    0.045,
    0.92
  );

  vec3 transmittedInterior = (liquid.radiance + bevelRefracted * frontBevelMask * (1.0 - liquid.alpha))
                           * (1.0 - fresnel) * meniscusAbsorb;

  vec3 glassReflect = env * (fresnel * 1.05 + 0.06 * isInterior) * frontFacing * sideSpecScale
                    + vec3(5.00, 4.00, 2.90) * specSharp
                    + vec3(2.40, 0.72, 0.08) * specSheen
                    + bevelRimGlow;

  vec3 outHdr = clamp(transmittedInterior + glassReflect, vec3(0.0), vec3(48.0));
  if (uHdrPass > 0.5) {
    // Premultiplied linear HDR into RGBA16F FBO
    fragColor = vec4(outHdr, outAlpha);
    return;
  }

  // Non-float SDR fallback: non-premultiplied SRC_ALPHA / ONE_MINUS_SRC_ALPHA blend
  vec3 unpremulHdr = outHdr / max(outAlpha, 0.08);
  vec3 sdrColor = linearToSrgb(tonemapAgXLinear(unpremulHdr));
  fragColor = vec4(clamp(sdrColor, vec3(0.0), vec3(1.0)), outAlpha);
}
