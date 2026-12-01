in vec2 vUv;
out vec4 fragColor;

uniform vec2 uResolution;
uniform vec2 uShakeNdc;
uniform float uHdrPass;

void main() {
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 ndc = (vUv * 2.0 - 1.0) - uShakeNdc;
  vec3 hdr = evalStudioBackdrop(ndc, aspect, 1.0, 1.0);
  if (uHdrPass > 0.5) {
    fragColor = vec4(hdr, 1.0);
    return;
  }
  vec3 encoded = linearToSrgb(tonemapAgXLinear(hdr));
  float ign = interleavedGradientNoise(gl_FragCoord.xy);
  fragColor = vec4(clamp(encoded + (ign - 0.5) / 255.0, vec3(0.0), vec3(1.0)), 1.0);
}
