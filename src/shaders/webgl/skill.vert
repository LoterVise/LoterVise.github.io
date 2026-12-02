#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in float aMaterialId;
layout(location = 3) in float aGlyphNormY;
layout(location = 4) in float aPartKind;

layout(location = 5) in vec4 aMvpCol0;
layout(location = 6) in vec4 aMvpCol1;
layout(location = 7) in vec4 aMvpCol2;
layout(location = 8) in vec4 aMvpCol3;

layout(location = 9) in vec4 aModelCol0;
layout(location = 10) in vec4 aModelCol1;
layout(location = 11) in vec4 aModelCol2;
layout(location = 12) in vec4 aModelCol3;

layout(location = 13) in vec4 aSigma;
layout(location = 14) in vec4 aRimTint;

out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec3 vLocalPos;
out vec3 vLocalNormal;
out float vPartKind;
out vec3 vModelCol0;
out vec3 vModelCol1;
out vec3 vModelCol2;
out vec4 vSigma;
out vec4 vRimTint;

void main() {
  mat4 mvp = mat4(aMvpCol0, aMvpCol1, aMvpCol2, aMvpCol3);
  mat4 model = mat4(aModelCol0, aModelCol1, aModelCol2, aModelCol3);

  vec4 clip = mvp * vec4(aPos, 1.0);
  clip.z = clip.z * 2.0 - clip.w;
  gl_Position = clip;

  vWorldPos = (model * vec4(aPos, 1.0)).xyz;
  vWorldNormal = normalize((model * vec4(aNormal, 0.0)).xyz);
  vLocalPos = aPos;
  vLocalNormal = aNormal;
  vPartKind = aPartKind;
  vModelCol0 = aModelCol0.xyz;
  vModelCol1 = aModelCol1.xyz;
  vModelCol2 = aModelCol2.xyz;
  vSigma = aSigma;
  vRimTint = aRimTint;
}
