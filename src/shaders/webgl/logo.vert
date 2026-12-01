#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in float aMaterialId;
layout(location = 3) in float aGlyphNormY;
layout(location = 4) in float aPartKind;

uniform mat4 uMvp;
uniform mat4 uModel;

out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec3 vLocalPos;
out vec3 vLocalNormal;
out float vMaterialId;
out float vGlyphNormY;
out float vPartKind;

void main() {
  vec4 clip = uMvp * vec4(aPos, 1.0);
  clip.z = clip.z * 2.0 - clip.w;
  gl_Position = clip;

  vWorldPos = (uModel * vec4(aPos, 1.0)).xyz;
  vWorldNormal = normalize((uModel * vec4(aNormal, 0.0)).xyz);
  vLocalPos = aPos;
  vLocalNormal = aNormal;
  vMaterialId = aMaterialId;
  vGlyphNormY = aGlyphNormY;
  vPartKind = aPartKind;
}
