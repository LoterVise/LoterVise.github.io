const float PI = 3.14159265;
const vec3 SIGMA_CARRIER = vec3(0.12, 0.68, 2.35);

float interleavedGradientNoise(vec2 pixelCoord) {
  return fract(52.9829189 * fract(dot(pixelCoord, vec2(0.06711056, 0.00583715))));
}

vec3 agxDefaultContrastApprox(vec3 x) {
  vec3 x2 = x * x;
  vec3 x4 = x2 * x2;
  return 15.5 * x4 * x2
       - 40.14 * x4 * x
       + 31.96 * x4
       - 6.868 * x2 * x
       + 0.4298 * x2
       + 0.1191 * x
       - 0.00232;
}

vec3 tonemapAgXLinear(vec3 val) {
  mat3 agxMat = mat3(
    vec3(0.842479062253094,  0.0423282422610123, 0.0423756549057051),
    vec3(0.0784335999999992, 0.878468636469772,  0.0784336),
    vec3(0.0792237451477643, 0.0791661274605434, 0.879142973793104)
  );
  mat3 agxInvMat = mat3(
    vec3( 1.19687900512017,  -0.0980208811401368, -0.0990297440797205),
    vec3(-0.0528968517574562, 1.15190312990417,   -0.0989611768448433),
    vec3(-0.0529716355144438,-0.0980434501171241,  1.15107367264116)
  );

  float minEv = -12.47393;
  float maxEv = 4.026069;

  vec3 v = agxMat * max(val, vec3(1e-6));
  v = clamp((log2(max(v, vec3(1e-6))) - minEv) / (maxEv - minEv), vec3(0.0), vec3(1.0));
  v = agxDefaultContrastApprox(v);
  v = clamp(agxInvMat * v, vec3(0.0), vec3(1.0));

  v = pow(max(v, vec3(1e-6)), vec3(1.18));
  float lum = dot(v, vec3(0.2126, 0.7152, 0.0722));
  v = clamp(vec3(lum) + 1.32 * (v - vec3(lum)), vec3(0.0), vec3(1.0));
  return pow(max(v, vec3(1e-6)), vec3(2.2));
}

vec3 linearToSrgb(vec3 c) {
  vec3 cl = max(c, vec3(0.0));
  vec3 lo = cl * 12.92;
  vec3 hi = 1.055 * pow(max(cl, vec3(1e-6)), vec3(1.0 / 2.4)) - 0.055;
  return mix(hi, lo, lessThanEqual(cl, vec3(0.0031308)));
}

vec3 evalStudioBackdrop(vec2 ndc, float aspect, float gridBoost, float bgBaseScale) {
  vec2 p = vec2(ndc.x * aspect, ndc.y);

  float centerDist = length(p * vec2(0.62, 1.0));
  vec3 bgBase = mix(
    vec3(0.0085, 0.0090, 0.0112) * bgBaseScale,
    vec3(0.0022, 0.0024, 0.0031) * bgBaseScale,
    smoothstep(0.0, 1.48, centerDist)
  );

  float gridScale = 6.5;
  float gx = abs(fract(p.x * gridScale + 0.5) - 0.5) / gridScale;
  float gy = abs(fract(p.y * gridScale + 0.5) - 0.5) / gridScale;
  float gridLine = 1.0 - smoothstep(0.0, 0.0034, min(gx, gy));
  float gridMask = exp(-centerDist * centerDist * 1.15);

  vec2 arcCenter1 = vec2(0.75 * aspect, -0.45);
  float r1 = length(p - arcCenter1);
  float ring1 = 1.0 - smoothstep(0.0, 0.0056, abs(fract(r1 * 2.2) - 0.5));

  vec2 arcCenter2 = vec2(-0.65 * aspect, 0.72);
  float r2 = length(p - arcCenter2);
  float ring2 = 1.0 - smoothstep(0.0, 0.0056, abs(fract(r2 * 1.8) - 0.5));

  vec3 gridColor = vec3(0.024, 0.027, 0.035) * gridLine * gridMask * 0.62 * gridBoost;
  vec3 arcColor = vec3(0.028, 0.031, 0.041) * (ring1 * 0.44 + ring2 * 0.36) * gridBoost;

  float logoAuraDist = length(p * vec2(0.54, 1.35));
  vec3 warmAura = exp(-logoAuraDist * logoAuraDist * 3.4) * vec3(0.0068, 0.0022, 0.0004) * bgBaseScale;
  vec3 studioFill = exp(-centerDist * centerDist * 2.2) * vec3(0.0036, 0.0039, 0.0048) * bgBaseScale;
  float vignette = 1.0 - smoothstep(0.68, 1.80, centerDist) * 0.48;

  return max((bgBase + gridColor + arcColor + studioFill + warmAura) * vignette, vec3(0.0));
}

float gyroid(vec3 p) {
  return dot(sin(p), cos(p.yzx));
}

struct CausticSample {
  float primaryRibbon;
  float secondaryRibbon;
  float ambientSwirl;
  float fieldVal;
};

CausticSample evalCausticRibbons(vec3 p, float t) {
  float ft = t * 0.36;
  vec3 fp = vec3(p.x * 3.10 - p.y * 1.36, p.y * 3.45, p.z * 2.20);

  vec3 w = vec3(
    gyroid(fp * 0.68 + vec3(ft * 0.42, -ft * 0.28, ft * 0.18)),
    gyroid(fp * 0.68 + vec3(-ft * 0.30 + 2.3, ft * 0.34 + 1.1, -ft * 0.22)),
    gyroid(fp * 0.68 + vec3(ft * 0.20 + 4.1, ft * 0.16 - 1.9, ft * 0.26 + 0.7))
  );
  vec3 warped = fp + w * 0.72;

  float g1 = gyroid(warped * 1.08 + vec3(ft * 0.32, -ft * 0.44, ft * 0.14));
  float g2 = gyroid(warped * 1.48 - w * 0.45 + vec3(-ft * 0.38, ft * 0.30, -ft * 0.18));

  float d1 = g1 / 0.25;
  float primaryRibbon = exp(-(d1 * d1));
  float d2 = (g2 - 0.12) / 0.34;
  float secondaryRibbon = exp(-(d2 * d2)) * 0.75;

  float fieldVal = g1 * 0.65 + g2 * 0.35;
  float ambientSwirl = 0.22 + 0.38 * smoothstep(-0.85, 0.85, fieldVal);

  return CausticSample(primaryRibbon, secondaryRibbon, ambientSwirl, fieldVal);
}
