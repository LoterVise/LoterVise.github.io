in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec3 vLocalNormal;
in float vPartKind;
in vec3 vModelCol0;
in vec3 vModelCol1;
in vec3 vModelCol2;
in vec4 vSigma;
in vec4 vRimTint;

uniform vec4 uCameraPos;
uniform vec4 uMotion;
uniform float uHdrPass;
uniform highp sampler2DArray uSkillIcons;

out vec4 fragColor;

vec3 sampleSkillStudioEnv(vec3 R, float aaWidth, vec3 rimTint) {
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

  vec3 diagColor = mix(vec3(3.60, 3.20, 2.90), rimTint * 3.40, 0.72);
  vec3 bounceColor = mix(vec3(1.80, 1.85, 2.00), rimTint * 2.15, 0.82);

  vec3 env = vec3(0.005, 0.004, 0.005)
           + vec3(4.80, 4.10, 3.30) * max(topStrip, 0.0)
           + diagColor * max(diagStrip, 0.0)
           + bounceColor * max(lowerRightBounce, 0.0);
  return max(env, vec3(0.0));
}

float evalSkillGGX(vec3 N, vec3 V, vec3 L, float roughness) {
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

vec3 sampleSkillRefractedBackdrop(vec2 screenNdc, float aspect, vec3 V, vec3 N, vec3 localPos, float refractAmp) {
  vec3 rR = refract(-V, N, 1.0 / 1.44);
  vec3 rG = refract(-V, N, 1.0 / 1.50);
  vec3 rB = refract(-V, N, 1.0 / 1.57);
  vec2 lensOffset = vec2(localPos.x * 0.058, localPos.y * 0.058);

  float bgR = evalStudioBackdrop(screenNdc + rR.xy * refractAmp + lensOffset, aspect, 4.6, 0.52).r;
  float bgG = evalStudioBackdrop(screenNdc + rG.xy * refractAmp + lensOffset, aspect, 4.6, 0.52).g;
  float bgB = evalStudioBackdrop(screenNdc + rB.xy * refractAmp + lensOffset, aspect, 4.6, 0.52).b;
  return vec3(bgR, bgG, bgB);
}

float evalStaticCrystalGrain(vec3 localPos, vec2 parallax) {
  vec3 p = vec3(localPos.xy + parallax, localPos.z);
  float a = sin(p.x * 16.0) * cos(p.y * 16.0)
          + sin(p.y * 19.0) * cos(p.z * 21.0)
          + sin(p.z * 23.0) * cos(p.x * 17.0);
  float b = sin(p.x * 31.0 - p.y * 14.0) * cos(p.y * 29.0 + p.x * 11.0);
  return 0.5 + 0.32 * clamp(a * 0.35 + b * 0.25, -1.0, 1.0);
}

void main() {
  vec3 sigma = vSigma.xyz;
  float layerIdx = floor(vSigma.w + 0.5);
  vec3 rimTint = vRimTint.xyz;
  float iconReveal = vRimTint.w;

  vec3 baseN = normalize(vWorldNormal);
  float frontFacing = smoothstep(0.24, 0.72, baseN.z);
  float sideWallMask = 1.0 - frontFacing;
  float frontBevelMask = frontFacing * (1.0 - smoothstep(1.55, 1.98, vPartKind));
  float isInterior = smoothstep(1.48, 1.98, vPartKind);
  float innerMeniscus = exp(-pow((vPartKind - 1.72) / 0.24, 2.0)) * frontFacing;

  vec3 domeOffset = vec3(vLocalPos.x * 0.16, vLocalPos.y * 0.16, 0.0) * isInterior;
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

  vec3 V_local = normalize(vec3(dot(vModelCol0, V), dot(vModelCol1, V), dot(vModelCol2, V)));
  vec3 N_local = normalize(normalize(vLocalNormal) + domeOffset);
  vec3 refrLocal = refract(-V_local, N_local, 1.0 / 1.50);
  vec3 refrDir = normalize(dot(refrLocal, refrLocal) > 1e-5 ? refrLocal : -V_local);

  float iconDepth = clamp((-0.015 - vLocalPos.z) / min(refrDir.z, -0.35), 0.0, 0.16);
  vec2 iconLocalXY = vLocalPos.xy + refrDir.xy * iconDepth;
  vec2 iconUv = vec2(iconLocalXY.x + 0.5, 0.5 - iconLocalXY.y);
  vec2 shadowUv = iconUv + refrDir.xy * 0.024 + vec2(-0.008, 0.012);

  vec4 iconSample = texture(uSkillIcons, vec3(clamp(iconUv, vec2(0.0), vec2(1.0)), layerIdx));
  vec4 shadowSample = texture(uSkillIcons, vec3(clamp(shadowUv, vec2(0.0), vec2(1.0)), layerIdx));

  float boundsMask = step(0.02, iconUv.x) * step(iconUv.x, 0.98) * step(0.02, iconUv.y) * step(iconUv.y, 0.98);
  float shadowBounds = step(0.02, shadowUv.x) * step(shadowUv.x, 0.98) * step(0.02, shadowUv.y) * step(shadowUv.y, 0.98);

  float cavityMask = smoothstep(0.38, 0.86, frontFacing);
  float iconAlpha = iconSample.a * boundsMask * cavityMask * iconReveal;
  float shadowAlpha = shadowSample.a * shadowBounds * cavityMask * iconReveal * (1.0 - iconAlpha);

  vec3 frontTrans = mix(vec3(1.0), exp(-sigma * 0.10), 0.28);
  vec3 iconColor = iconSample.rgb * frontTrans * (1.14 + 0.18 * nDotV) * iconAlpha;

  float sigmaMax = max(sigma.r, max(sigma.g, sigma.b));
  float sigmaMin = min(sigma.r, min(sigma.g, sigma.b));
  float tintAmount = clamp((sigmaMax - sigmaMin) * 0.65, 0.0, 1.0);
  vec3 bevelRefracted = mix(vec3(0.032, 0.036, 0.044), rimTint * 0.075, tintAmount);

  float sideSpecScale = mix(1.0, 0.06, sideWallMask);
  float fresnel = (0.04 + 0.96 * pow(max(1.0 - nDotV, 1e-5), 4.4)) * mix(1.0, 0.12, sideWallMask);
  vec3 env = sampleSkillStudioEnv(R, aaWidth, rimTint);

  vec3 keyDir = normalize(vec3(-0.35, 0.82, 0.72));
  vec3 rimDir = normalize(vec3(0.68, 0.42, 0.56));
  float specSharp = (evalSkillGGX(N, V, keyDir, aaRoughSharp) * 3.1 + evalSkillGGX(N, V, rimDir, aaRoughSharp) * 1.9) * sideSpecScale;
  float specSheen = (evalSkillGGX(N, V, keyDir, aaRoughSheen) * 0.88 + evalSkillGGX(N, V, rimDir, aaRoughSheen) * 0.48) * sideSpecScale;

  float bevelTopBias = smoothstep(-0.35, 0.75, baseN.y - baseN.x * 0.22);
  vec3 rimTone = mix(rimTint * 2.55, vec3(5.20, 4.50, 3.80), bevelTopBias);
  float studioDirectional = clamp(dot(env, vec3(0.24, 0.22, 0.16)) + specSharp * 0.85, 0.0, 2.8);
  float rimHairline = pow(max(1.0 - nDotV, 1e-5), 2.8);
  vec3 bevelRimGlow = frontBevelMask * frontFacing * rimTone * (0.20 + 1.15 * rimHairline)
                    * (0.35 + 0.65 * studioDirectional) * sideSpecScale / (1.0 + variance * 2.0);

  vec3 meniscusAbsorb = exp(-(sigma * 1.85 + vec3(0.35)) * (innerMeniscus * 0.42));
  float shadowDim = 1.0 - shadowAlpha * 0.48;

  float bevelCoverage = frontBevelMask * 0.22 + innerMeniscus * 0.16 + sideWallMask * 0.14;
  float interiorAlpha = clamp(iconAlpha * 0.90 + shadowAlpha * 0.35, 0.0, 0.94);
  float outAlpha = clamp(
    interiorAlpha + (1.0 - interiorAlpha) * (fresnel * 0.80 + bevelCoverage),
    0.045,
    0.95
  );

  vec3 transmittedInterior = (iconColor + bevelRefracted * frontBevelMask * (1.0 - interiorAlpha))
                           * (1.0 - fresnel) * meniscusAbsorb * shadowDim;

  vec3 glassReflect = env * (fresnel * 1.05 + 0.062 * isInterior) * frontFacing * sideSpecScale
                    + vec3(5.00, 4.35, 3.65) * specSharp
                    + mix(vec3(1.80, 1.80, 2.00), rimTint * 2.40, 0.75) * specSheen
                    + bevelRimGlow;

  vec3 outHdr = clamp(transmittedInterior + glassReflect, vec3(0.0), vec3(48.0));
  if (uHdrPass > 0.5) {
    fragColor = vec4(outHdr, outAlpha);
    return;
  }

  vec3 unpremulHdr = outHdr / max(outAlpha, 0.08);
  vec3 sdrColor = linearToSrgb(tonemapAgXLinear(unpremulHdr));
  fragColor = vec4(clamp(sdrColor, vec3(0.0), vec3(1.0)), outAlpha);
}
