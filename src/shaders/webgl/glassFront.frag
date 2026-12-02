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

  CausticSample s = evalCausticRibbons(startPos + refrDir * 0.045, time);
  vec3 ambientGlow = vec3(0.42, 0.085, 0.004) * s.ambientSwirl;
  vec3 secondaryGlow = vec3(1.45, 0.32, 0.012) * s.secondaryRibbon;
  vec3 primaryGlow = vec3(2.45, 0.98, 0.14) * s.primaryRibbon
                   + pow(max(s.primaryRibbon, 1e-5), 2.4) * vec3(1.85, 0.95, 0.22);

  vec3 radiance = (ambientGlow + secondaryGlow + primaryGlow) * accentBoost * (0.48 * cavityMask);
  float fluidAlpha = clamp(
    (s.ambientSwirl * 0.16 + s.secondaryRibbon * 0.18 + s.primaryRibbon * 0.24) * cavityMask,
    0.0,
    0.32
  );
  return LiquidVolumeTrace(radiance, fluidAlpha);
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

  vec3 bevelRefracted = vec3(0.032, 0.014, 0.005) * accentBoost;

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
