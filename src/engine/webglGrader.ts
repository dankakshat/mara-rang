import type { ColorGradeParams, ColorSpaceInput, Lut3D } from '../../shared/types.ts';
import { compileGradeCurves } from '../../shared/colorPipeline.ts';

const VERTEX_SHADER = `#version 300 es
in vec2 a_pos;
in vec2 a_uv;
out vec2 v_uv;

void main() {
  v_uv = vec2(a_uv.x, 1.0 - a_uv.y);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp sampler3D;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_videoTex;
uniform sampler2D u_curveTex;
uniform sampler3D u_lutTex;

uniform vec2 u_texelSize;
uniform int u_inputProfile; // 0=rec709, 1=slog3, 2=clog, 3=vlog, 4=logc
uniform float u_exposure;
uniform float u_contrast;
uniform float u_pivot;
uniform float u_highlights;
uniform float u_shadows;
uniform float u_whites;
uniform float u_blacks;
uniform float u_temperature;
uniform float u_tint;
uniform float u_saturation;
uniform float u_vibrance;

uniform vec4 u_lift;
uniform vec4 u_gamma;
uniform vec4 u_gain;
uniform vec4 u_offset;

uniform float u_shadowHue;
uniform float u_shadowSat;
uniform float u_highlightHue;
uniform float u_highlightSat;
uniform float u_splitBalance;

uniform int u_hasLut;
uniform float u_lutSize;
uniform float u_lutStrength;

uniform float u_halation;
uniform float u_grain;
uniform float u_vignette;
uniform float u_bloom;
uniform float u_fade;
uniform float u_time;

uniform int u_splitEnabled;
uniform float u_wipePos;

float luma709(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

float hue2rgb(float p, float q, float t) {
  if (t < 0.0) t += 1.0;
  if (t > 1.0) t -= 1.0;
  if (t < 1.0 / 6.0) return p + (q - p) * 6.0 * t;
  if (t < 0.5) return q;
  if (t < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
  return p;
}

vec3 hslToRgb(float hDeg, float s, float l) {
  float h = mod(mod(hDeg, 360.0) + 360.0, 360.0) / 360.0;
  if (s <= 0.0001) return vec3(l);
  float q = l < 0.5 ? l * (1.0 + s) : l + s - l * s;
  float p = 2.0 * l - q;
  return vec3(
    hue2rgb(p, q, h + 1.0 / 3.0),
    hue2rgb(p, q, h),
    hue2rgb(p, q, h - 1.0 / 3.0)
  );
}

vec3 applyInputProfile(vec3 c, int profile) {
  if (profile == 0) return c;
  float blackPt = 0.09;
  float slope = 1.48;
  float shoulder = 0.35;
  float satBoost = 1.32;
  if (profile == 1) { blackPt = 0.095; slope = 1.56; shoulder = 0.28; satBoost = 1.38; }
  else if (profile == 2) { blackPt = 0.075; slope = 1.42; shoulder = 0.32; satBoost = 1.28; }
  else if (profile == 3) { blackPt = 0.11; slope = 1.58; shoulder = 0.30; satBoost = 1.35; }
  else if (profile == 4) { blackPt = 0.085; slope = 1.46; shoulder = 0.34; satBoost = 1.30; }

  vec3 x = max(vec3(0.0), (c - blackPt) * slope);
  vec3 mapped = (x * (1.0 + x * shoulder)) / (1.0 + x);
  vec3 expanded = clamp(pow(max(mapped, vec3(0.0)), vec3(0.96)), 0.0, 1.0);
  float lum = luma709(expanded);
  return clamp(vec3(lum) + (expanded - lum) * satBoost, 0.0, 1.0);
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 gradeColor(vec3 rawColor) {
  vec3 c = applyInputProfile(rawColor, u_inputProfile);

  // Exposure
  c *= exp2(u_exposure * 0.65);

  // White balance
  float temp = u_temperature * 0.22;
  float tint = u_tint * 0.18;
  c.r *= 1.0 + temp + tint * 0.45;
  c.g *= 1.0 - tint * 0.75;
  c.b *= 1.0 - temp + tint * 0.45;

  // Tonal zones
  float lum = luma709(c);
  float shadowMask = 1.0 - smoothstep(0.0, 0.55, lum);
  float blackMask = 1.0 - smoothstep(0.0, 0.24, lum);
  float highMask = smoothstep(0.45, 1.0, lum);
  float whiteMask = smoothstep(0.72, 1.0, lum);
  float toneDelta =
    u_shadows * 0.24 * shadowMask +
    u_blacks * 0.16 * blackMask +
    u_highlights * 0.24 * highMask +
    u_whites * 0.18 * whiteMask;
  c += vec3(toneDelta);

  // Contrast around pivot
  c = (c - u_pivot) * u_contrast + u_pivot;
  c = clamp(c, 0.0, 1.0);

  // 3-Way wheels + Offset
  c += u_offset.rgb * 0.20 + vec3(u_offset.a * 0.25);

  vec3 liftVal = u_lift.rgb * 0.25 + vec3(u_lift.a * 0.22);
  c = c + liftVal * (1.0 - c);

  vec3 gainVal = vec3(1.0) + u_gain.rgb * 0.45 + vec3(u_gain.a * 0.45);
  c *= gainVal;
  c = clamp(c, 0.0, 1.0);

  vec3 gammaExp = exp2(-(u_gamma.rgb * 0.65 + vec3(u_gamma.a * 0.65)));
  c = pow(max(c, vec3(0.0001)), gammaExp);

  // Curves (Master in .r, R in .g, G in .b, B in .a)
  float mr = texture(u_curveTex, vec2(clamp(c.r, 0.0, 1.0), 0.5)).r;
  float mg = texture(u_curveTex, vec2(clamp(c.g, 0.0, 1.0), 0.5)).r;
  float mb = texture(u_curveTex, vec2(clamp(c.b, 0.0, 1.0), 0.5)).r;
  c.r = texture(u_curveTex, vec2(clamp(mr, 0.0, 1.0), 0.5)).g;
  c.g = texture(u_curveTex, vec2(clamp(mg, 0.0, 1.0), 0.5)).b;
  c.b = texture(u_curveTex, vec2(clamp(mb, 0.0, 1.0), 0.5)).a;

  // Vibrance & Saturation
  lum = luma709(c);
  if (abs(u_vibrance) > 0.001) {
    float mx = max(c.r, max(c.g, c.b));
    float mn = min(c.r, min(c.g, c.b));
    float sat = mx - mn;
    float vibAmt = u_vibrance * (1.0 - clamp(sat * 1.4, 0.0, 1.0)) * 0.7;
    c = vec3(lum) + (c - vec3(lum)) * (1.0 + vibAmt);
  }
  lum = luma709(c);
  c = vec3(lum) + (c - vec3(lum)) * u_saturation;
  c = clamp(c, 0.0, 1.0);

  // Split Toning
  if (u_shadowSat > 0.001 || u_highlightSat > 0.001) {
    lum = luma709(c);
    float bal = 0.5 - u_splitBalance * 0.35;
    float hiW = smoothstep(bal - 0.25, bal + 0.30, lum);
    float shW = 1.0 - hiW;
    vec3 shCol = hslToRgb(u_shadowHue, 1.0, 0.5);
    vec3 hiCol = hslToRgb(u_highlightHue, 1.0, 0.5);
    float shAmt = u_shadowSat * 0.26 * shW;
    float hiAmt = u_highlightSat * 0.26 * hiW;
    c = c * (1.0 - shAmt - hiAmt) + shCol * shAmt + hiCol * hiAmt;
  }

  // Creative 3D LUT
  if (u_hasLut == 1 && u_lutStrength > 0.001) {
    vec3 coord = (clamp(c, 0.0, 1.0) * (u_lutSize - 1.0) + 0.5) / u_lutSize;
    vec3 lutRgb = texture(u_lutTex, coord).rgb;
    c = mix(c, lutRgb, clamp(u_lutStrength, 0.0, 1.0));
  }

  // Filmic fade
  if (u_fade > 0.001) {
    float liftFloor = u_fade * 0.10;
    c = vec3(liftFloor) + c * (1.0 - liftFloor * 0.65);
  }

  return clamp(c, 0.0, 1.0);
}

void main() {
  vec3 src = texture(u_videoTex, v_uv).rgb;

  if (u_splitEnabled == 1 && v_uv.x < u_wipePos) {
    outColor = vec4(src, 1.0);
    return;
  }

  vec3 graded = gradeColor(src);

  // Real-time Halation & Bloom around bright highlights
  if (u_halation > 0.005 || u_bloom > 0.005) {
    vec3 glowAcc = vec3(0.0);
    float rad1 = 4.0;
    float rad2 = 9.0;
    vec2 dirs[8] = vec2[](
      vec2(1.0, 0.0), vec2(-1.0, 0.0), vec2(0.0, 1.0), vec2(0.0, -1.0),
      vec2(0.707, 0.707), vec2(-0.707, 0.707), vec2(0.707, -0.707), vec2(-0.707, -0.707)
    );
    for (int i = 0; i < 8; i++) {
      vec3 s1 = texture(u_videoTex, clamp(v_uv + dirs[i] * u_texelSize * rad1, 0.0, 1.0)).rgb;
      vec3 s2 = texture(u_videoTex, clamp(v_uv + dirs[i] * u_texelSize * rad2, 0.0, 1.0)).rgb;
      float l1 = smoothstep(0.68, 1.0, luma709(s1));
      float l2 = smoothstep(0.68, 1.0, luma709(s2));
      glowAcc += s1 * l1 * 0.65 + s2 * l2 * 0.35;
    }
    glowAcc /= 8.0;
    if (u_halation > 0.005) {
      float hl = luma709(glowAcc);
      graded += vec3(1.0, 0.30, 0.10) * hl * u_halation * 0.55;
    }
    if (u_bloom > 0.005) {
      graded += glowAcc * u_bloom * 0.45;
    }
  }

  // Optical Vignette
  if (u_vignette > 0.005) {
    float dist = distance(v_uv, vec2(0.5));
    float vig = smoothstep(0.82 - u_vignette * 0.32, 0.25, dist);
    graded *= mix(1.0 - u_vignette * 0.62, 1.0, vig);
  }

  // Organic 35mm Film Grain
  if (u_grain > 0.005) {
    float n = hash12(gl_FragCoord.xy + fract(u_time * 17.31) * 512.0) - 0.5;
    float lum = luma709(graded);
    float midWeight = 1.0 - abs(lum - 0.5) * 0.85;
    graded += vec3(n * u_grain * 0.11 * midWeight);
  }

  outColor = vec4(clamp(graded, 0.0, 1.0), 1.0);
}
`;

const PROFILE_MAP: Record<ColorSpaceInput, number> = {
  rec709: 0,
  slog3: 1,
  clog: 2,
  vlog: 3,
  logc: 4,
};

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Failed to create shader');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Shader compile error: ${info}`);
  }
  return shader;
}

export class WebGLColorGrader {
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private vao: WebGLVertexArrayObject;
  private videoTex: WebGLTexture;
  private curveTex: WebGLTexture;
  private lutTex: WebGLTexture;
  private loadedLutId: string | null = null;
  private lutSize = 2;
  private curveCacheKey = '';
  private startTime = performance.now();

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      preserveDrawingBuffer: true,
      antialias: false,
      powerPreference: 'high-performance',
    });
    if (!gl) {
      throw new Error('WebGL2 is required for real-time Mara Rang grading');
    }
    this.gl = gl;

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    const prog = gl.createProgram();
    if (!prog) throw new Error('Failed to create WebGL program');
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(`Program link error: ${gl.getProgramInfoLog(prog)}`);
    }
    this.program = prog;

    // Full-screen quad
    const vao = gl.createVertexArray()!;
    this.vao = vao;
    gl.bindVertexArray(vao);

    const verts = new Float32Array([
      -1, -1, 0, 0,
       1, -1, 1, 0,
      -1,  1, 0, 1,
       1,  1, 1, 1,
    ]);
    const vbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);

    const posLoc = gl.getAttribLocation(prog, 'a_pos');
    const uvLoc = gl.getAttribLocation(prog, 'a_uv');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(uvLoc);
    gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 16, 8);

    // Source video texture
    this.videoTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.videoTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 2, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(16));

    // Curve 256x1 RGBA texture
    this.curveTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    // 3D LUT texture (2x2x2 identity placeholder initially)
    this.lutTex = gl.createTexture()!;
    this.setLut(null);
  }

  public setLut(lut: Lut3D | null): void {
    const nextId = lut?.id ?? null;
    if (this.loadedLutId === nextId && nextId !== null) return;
    this.loadedLutId = nextId;

    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    if (!lut) {
      this.lutSize = 2;
      const ident = new Uint8Array([
        0, 0, 0, 255,   255, 0, 0, 255,
        0, 255, 0, 255, 255, 255, 0, 255,
        0, 0, 255, 255, 255, 0, 255, 255,
        0, 255, 255, 255, 255, 255, 255, 255,
      ]);
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 2, 2, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, ident);
      return;
    }

    const N = lut.size;
    this.lutSize = N;
    const voxelCount = N * N * N;
    const rgba = new Uint8Array(voxelCount * 4);
    for (let i = 0; i < voxelCount; i++) {
      rgba[i * 4] = Math.round(Math.max(0, Math.min(1, lut.data[i * 3])) * 255);
      rgba[i * 4 + 1] = Math.round(Math.max(0, Math.min(1, lut.data[i * 3 + 1])) * 255);
      rgba[i * 4 + 2] = Math.round(Math.max(0, Math.min(1, lut.data[i * 3 + 2])) * 255);
      rgba[i * 4 + 3] = 255;
    }
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, N, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
  }

  private updateCurvesTexture(grade: ColorGradeParams): void {
    const key = JSON.stringify(grade.curves);
    if (key === this.curveCacheKey) return;
    this.curveCacheKey = key;

    const compiled = compileGradeCurves(grade);
    const data = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) {
      data[i * 4] = Math.round(compiled.curveMaster[i] * 255);
      data[i * 4 + 1] = Math.round(compiled.curveRed[i] * 255);
      data[i * 4 + 2] = Math.round(compiled.curveGreen[i] * 255);
      data[i * 4 + 3] = Math.round(compiled.curveBlue[i] * 255);
    }

    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  }

  public renderFrame(
    source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
    grade: ColorGradeParams,
    options: { splitEnabled: boolean; wipePos: number; activeLut: Lut3D | null }
  ): void {
    const gl = this.gl;
    let srcW = 1280;
    let srcH = 720;
    if (source instanceof HTMLVideoElement) {
      if (source.readyState < 2 || source.videoWidth === 0) return;
      srcW = source.videoWidth;
      srcH = source.videoHeight;
    } else if (source instanceof HTMLImageElement) {
      if (!source.complete || source.naturalWidth === 0) return;
      srcW = source.naturalWidth;
      srcH = source.naturalHeight;
    } else {
      srcW = source.width;
      srcH = source.height;
    }

    if (this.canvas.width !== srcW || this.canvas.height !== srcH) {
      this.canvas.width = srcW;
      this.canvas.height = srcH;
    }

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);

    // Upload current video/image frame
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.videoTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);

    this.updateCurvesTexture(grade);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.curveTex);

    this.setLut(options.activeLut);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex);

    const loc = (name: string) => gl.getUniformLocation(this.program, name);
    gl.uniform1i(loc('u_videoTex'), 0);
    gl.uniform1i(loc('u_curveTex'), 1);
    gl.uniform1i(loc('u_lutTex'), 2);
    gl.uniform2f(loc('u_texelSize'), 1 / Math.max(1, srcW), 1 / Math.max(1, srcH));

    gl.uniform1i(loc('u_inputProfile'), PROFILE_MAP[grade.inputProfile] ?? 0);
    gl.uniform1f(loc('u_exposure'), grade.exposure);
    gl.uniform1f(loc('u_contrast'), grade.contrast);
    gl.uniform1f(loc('u_pivot'), grade.pivot);
    gl.uniform1f(loc('u_highlights'), grade.highlights);
    gl.uniform1f(loc('u_shadows'), grade.shadows);
    gl.uniform1f(loc('u_whites'), grade.whites);
    gl.uniform1f(loc('u_blacks'), grade.blacks);
    gl.uniform1f(loc('u_temperature'), grade.temperature);
    gl.uniform1f(loc('u_tint'), grade.tint);
    gl.uniform1f(loc('u_saturation'), grade.saturation);
    gl.uniform1f(loc('u_vibrance'), grade.vibrance);

    gl.uniform4f(loc('u_lift'), grade.lift.r, grade.lift.g, grade.lift.b, grade.lift.y);
    gl.uniform4f(loc('u_gamma'), grade.gamma.r, grade.gamma.g, grade.gamma.b, grade.gamma.y);
    gl.uniform4f(loc('u_gain'), grade.gain.r, grade.gain.g, grade.gain.b, grade.gain.y);
    gl.uniform4f(loc('u_offset'), grade.offset.r, grade.offset.g, grade.offset.b, grade.offset.y);

    gl.uniform1f(loc('u_shadowHue'), grade.splitTone.shadowHue);
    gl.uniform1f(loc('u_shadowSat'), grade.splitTone.shadowSat);
    gl.uniform1f(loc('u_highlightHue'), grade.splitTone.highlightHue);
    gl.uniform1f(loc('u_highlightSat'), grade.splitTone.highlightSat);
    gl.uniform1f(loc('u_splitBalance'), grade.splitTone.balance);

    gl.uniform1i(loc('u_hasLut'), options.activeLut ? 1 : 0);
    gl.uniform1f(loc('u_lutSize'), this.lutSize);
    gl.uniform1f(loc('u_lutStrength'), grade.lutStrength);

    gl.uniform1f(loc('u_halation'), grade.film.halation);
    gl.uniform1f(loc('u_grain'), grade.film.grain);
    gl.uniform1f(loc('u_vignette'), grade.film.vignette);
    gl.uniform1f(loc('u_bloom'), grade.film.bloom);
    gl.uniform1f(loc('u_fade'), grade.film.fade);
    gl.uniform1f(loc('u_time'), (performance.now() - this.startTime) * 0.001);

    gl.uniform1i(loc('u_splitEnabled'), options.splitEnabled ? 1 : 0);
    gl.uniform1f(loc('u_wipePos'), options.wipePos);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}
