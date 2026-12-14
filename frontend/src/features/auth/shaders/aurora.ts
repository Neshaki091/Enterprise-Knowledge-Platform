/**
 * "Neural Lattice" — shader nền trang đăng nhập.
 * ---------------------------------------------------------------------------
 * Quy ước kỹ thuật:
 *  - GLSL ES 1.00 để chạy được trên cả WebGL2 và WebGL1 (Safari cũ / GPU yếu).
 *  - Không texture, không asset ngoài, không `#include` → CSP `script-src 'self'` an toàn.
 *  - Toàn màn hình chỉ 1 quad (2 tam giác) = 1 draw call; mọi chi tiết tính trong fragment.
 *  - Không đọc dữ liệu người dùng: chỉ u_time / u_mouse / u_resolution / u_dpr.
 */

export const VERTEX_SHADER = /* glsl */ `#version 100
attribute vec2 a_position;

void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

export const FRAGMENT_SHADER = /* glsl */ `#version 100
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec2  u_resolution;
uniform float u_time;
uniform vec2  u_mouse;
uniform float u_dpr;

/* ---------- Nhiễu giá trị có seed (không dùng texture) ---------- */
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float value = 0.0;
  float amplitude = 0.5;
  for (int i = 0; i < 5; i++) {
    value += amplitude * valueNoise(p);
    p = p * 2.02 + vec2(11.3, 7.7);
    amplitude *= 0.5;
  }
  return value;
}

void main() {
  /* Toạ độ chuẩn hoá: uv [0..1], p căn giữa theo cạnh ngắn để không méo trên mobile. */
  vec2 uv = gl_FragCoord.xy / u_resolution;
  float minSide = min(u_resolution.x, u_resolution.y);
  vec2  p = (gl_FragCoord.xy - 0.5 * u_resolution) / minSide;

  float t = u_time * 0.05;
  vec2  mouse = (u_mouse - 0.5) * vec2(2.2, 1.4);

  /* ---------- Nền mực sâu, sáng dần về phía chân trời ---------- */
  vec3 color = mix(vec3(0.008, 0.013, 0.032), vec3(0.024, 0.030, 0.075), smoothstep(0.0, 1.0, uv.y));

  /* ---------- Cực quang: domain warp 2 lớp + fbm ---------- */
  vec2 warp = vec2(
    fbm(p * 1.15 + vec2(t * 0.9, -t * 0.4) + mouse * 0.35),
    fbm(p * 1.15 + vec2(-t * 0.5, t * 0.8) + mouse * 0.25 + 5.2)
  );
  float plume = fbm(p * 1.75 + warp * 1.35 + mouse * 0.6 + vec2(0.0, -t * 0.6));

  float band = smoothstep(0.38, 0.92, plume);
  vec3 cyan   = vec3(0.16, 0.82, 0.97);
  vec3 violet = vec3(0.55, 0.34, 1.00);
  vec3 indigo = vec3(0.22, 0.42, 1.00);

  vec3 aurora = mix(cyan, violet, smoothstep(0.24, 0.88, warp.y));
  aurora = mix(aurora, indigo, smoothstep(0.35, 1.0, warp.x) * 0.55);

  /* Tập trung ánh sáng ở góc trên-trái, tan dần sang phải để không tranh chấp với form. */
  float focus = exp(-length((p - vec2(-0.52, 0.30)) * vec2(0.85, 1.15)) * 1.7);
  float side = smoothstep(0.15, 1.0, 0.95 - uv.x);
  color += aurora * (band * (0.55 + 0.55 * side) + focus * 0.45);

  /* ---------- Lưới phối cảnh phía dưới chân trời ---------- */
  float horizon = 0.30;
  float below = horizon - uv.y;
  if (below > 0.001) {
    float depth = 0.11 / below;
    float gx = abs(fract(p.x * depth * 1.15 + 0.5) - 0.5);
    float gz = abs(fract(depth * 1.55 - u_time * 0.05) - 0.5);
    float lineX = 1.0 - smoothstep(0.0, 0.055, gx);
    float lineZ = 1.0 - smoothstep(0.0, 0.055, gz);
    float grid = max(lineX, lineZ);
    float fade = smoothstep(0.0, 0.09, below) * (1.0 - smoothstep(0.16, 0.30, below));
    color += vec3(0.10, 0.42, 0.78) * grid * fade * 0.30;
  }

  /* ---------- Bokeh hạt sáng parallax theo con trỏ ---------- */
  vec2 cell = vec2(30.0, 19.0);
  vec2 gp = uv * cell + mouse * 2.4;
  vec2 id = floor(gp);
  vec2 f = fract(gp) - 0.5;
  float h = hash21(id);
  float spark = smoothstep(0.13, 0.0, length(f)) * step(0.905, h);
  float twinkle = 0.55 + 0.45 * sin(u_time * (0.7 + h) + h * 45.0);
  color += vec3(0.52, 0.88, 1.0) * spark * twinkle * 0.75;

  /* ---------- Vầng sáng theo con trỏ (rất nhẹ, không gây mỏi mắt) ---------- */
  float glow = exp(-length(p - mouse) * 2.6);
  color += vec3(0.10, 0.28, 0.62) * glow * 0.30;

  /* ---------- Vignette + tone map + dither chống banding ---------- */
  float vignette = smoothstep(0.35, 1.05, length(p * vec2(0.82, 1.0)));
  color *= 1.0 - 0.52 * vignette;
  color = color / (color + vec3(0.85)) * 1.55;
  color = pow(max(color, vec3(0.0)), vec3(0.92));

  float dither = (hash21(gl_FragCoord.xy + fract(u_time) * 61.0) - 0.5) * (0.9 / 255.0);
  gl_FragColor = vec4(clamp(color + dither, 0.0, 1.0), 1.0);
}
`;
