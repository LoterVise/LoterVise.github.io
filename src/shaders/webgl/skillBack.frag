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

out vec4 fragColor;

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
  vec3 rimTint = vRimTint.xyz;

  vec3 N_in = normalize(-vWorldNormal);
  vec3 V = normalize(uCameraPos.xyz - vWorldPos);
  float nDotV = clamp(dot(N_in, V), 0.0, 1.0);

  float backSideWallMask = 1.0 - smoothstep(0.24, 0.72, abs(N_in.z));
  float isWallOrBevel = 1.0 - smoothstep(0.95, 1.85, vPartKind);

  vec3 carrierTrans = exp(-sigma * 0.42);
  float sigmaMax = max(sigma.r, max(sigma.g, sigma.b));
  float sigmaMin = min(sigma.r, min(sigma.g, sigma.b));
  float tintAmount = clamp((sigmaMax - sigmaMin) * 0.65, 0.0, 1.0);

  float internalKey = smoothstep(-0.55, 0.72, vLocalPos.y * 0.55 - vLocalPos.x * 0.35 + 0.15);
  vec3 clearQuartz = vec3(0.016, 0.018, 0.025) * carrierTrans;
  vec3 tintedVolume = rimTint * (0.048 + 0.072 * internalKey) * tintAmount;
  vec3 scatterBias = clearQuartz + tintedVolume;
  vec3 interiorBack = scatterBias;

  float internalRim = pow(max(1.0 - nDotV, 1e-5), 2.8) * isWallOrBevel * mix(1.0, 0.06, backSideWallMask);
  vec3 backBevel = scatterBias * 1.45
                 + rimTint * (0.72 + 0.28 * tintAmount) * internalRim
                 + mix(rimTint, vec3(1.0), 0.45) * pow(max(internalRim, 1e-5), 2.4) * 0.55;

  vec3 hdrColor = clamp(mix(interiorBack, backBevel, max(isWallOrBevel * 0.55, backSideWallMask * 0.85)), vec3(0.0), vec3(48.0));
  if (uHdrPass > 0.5) {
    fragColor = vec4(hdrColor, 1.0);
    return;
  }
  vec3 encoded = linearToSrgb(tonemapAgXLinear(hdrColor));
  float ign = interleavedGradientNoise(gl_FragCoord.xy);
  fragColor = vec4(clamp(encoded + (ign - 0.5) / 255.0, vec3(0.0), vec3(1.0)), 1.0);
}
