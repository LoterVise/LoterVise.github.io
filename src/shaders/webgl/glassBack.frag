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
  vec3 N_in = normalize(-vWorldNormal);
  vec3 V = normalize(uCameraPos.xyz - vWorldPos);
  float nDotV = clamp(dot(N_in, V), 0.0, 1.0);

  vec2 res = max(uMotion.xy, vec2(1.0));
  float aspect = res.x / res.y;
  // WebGL2 gl_FragCoord.y is bottom-up, matching bg.frag vUv
  vec2 fragUv = gl_FragCoord.xy / res;
  vec2 screenNdc = (fragUv * 2.0 - 1.0) - uMotion.zw;

  float backSideWallMask = 1.0 - smoothstep(0.24, 0.72, abs(N_in.z));
  float isWallOrBevel = 1.0 - smoothstep(0.95, 1.85, vPartKind);

  bool isAccentTab = vMaterialId < 1.5;
  float accentBoost = isAccentTab ? 1.14 : 1.0;

  vec3 interiorBack = vec3(0.018, 0.004, 0.0005) * accentBoost;

  float internalRim = pow(max(1.0 - nDotV, 1e-5), 2.6) * isWallOrBevel * mix(1.0, 0.08, backSideWallMask);
  vec3 backBevel = vec3(0.028, 0.006, 0.0008) * accentBoost
                 + vec3(0.70, 0.19, 0.012) * internalRim * accentBoost
                 + vec3(1.25, 0.55, 0.10) * pow(max(internalRim, 1e-5), 2.2) * 0.45;

  vec3 hdrColor = clamp(mix(interiorBack, backBevel, max(isWallOrBevel * 0.55, backSideWallMask * 0.85)), vec3(0.0), vec3(48.0));
  if (uHdrPass > 0.5) {
    fragColor = vec4(hdrColor, 1.0);
    return;
  }
  vec3 encoded = linearToSrgb(tonemapAgXLinear(hdrColor));
  float ign = interleavedGradientNoise(gl_FragCoord.xy);
  fragColor = vec4(clamp(encoded + (ign - 0.5) / 255.0, vec3(0.0), vec3(1.0)), 1.0);
}
