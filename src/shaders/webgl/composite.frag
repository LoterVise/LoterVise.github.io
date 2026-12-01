in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSceneTex;

void main() {
  vec3 sceneHdr = max(texture(uSceneTex, vUv).rgb, vec3(0.0));
  vec3 mappedLinear = tonemapAgXLinear(sceneHdr);
  vec3 encoded = linearToSrgb(mappedLinear);
  float ign = interleavedGradientNoise(gl_FragCoord.xy);
  fragColor = vec4(clamp(encoded + (ign - 0.5) / 255.0, vec3(0.0), vec3(1.0)), 1.0);
}
