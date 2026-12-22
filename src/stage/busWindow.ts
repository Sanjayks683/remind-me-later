const VERTEX = `#version 300 es
in vec2 p; out vec2 uv; void main() { uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv; out vec4 color;
uniform vec2 uSize; uniform float uTime; uniform float uSpeed;

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec2 hash2(vec2 p) { float n = hash(p); return vec2(n, hash(p + n)); }

// Out-of-focus shop lights and lamps sliding past, in four depths.
vec3 street(vec2 q, float soft) {
  vec3 c = mix(vec3(0.020, 0.040, 0.070), vec3(0.045, 0.085, 0.135), smoothstep(-0.6, 0.5, q.y));
  for (int i = 0; i < 4; i++) {
    float d = float(i);
    float scale = 1.5 + d * 0.85;
    vec2 w = q * scale + vec2(uTime * uSpeed * (1.25 - d * 0.24), d * 3.7);
    vec2 id = floor(w);
    vec2 f = fract(w) - 0.5;
    for (int k = -1; k <= 1; k++) {
      vec2 cell = id + vec2(float(k), 0.0);
      vec2 r = hash2(cell + d * 17.0);
      if (r.x < 0.34) continue;
      vec2 at = f - vec2(float(k), 0.0) - (r - 0.5) * 0.62;
      float size = mix(0.10, 0.27, r.y) * (1.0 - d * 0.10);
      float l = length(at);
      float disc = smoothstep(size, size - 0.035 - soft, l);
      disc *= 0.62 + 0.5 * smoothstep(size * 0.55, size, l);
      vec3 tint = r.y < 0.40 ? vec3(1.0, 0.66, 0.26) : r.y < 0.62 ? vec3(1.0, 0.80, 0.34) : r.y < 0.76 ? vec3(0.98, 0.34, 0.20) : r.y < 0.88 ? vec3(0.45, 0.75, 0.95) : vec3(0.95, 0.92, 0.82);
      c += tint * disc * (0.36 - d * 0.055);
    }
  }
  return c;
}

// Beads that sit still, swell and dry.
vec3 beads(vec2 q, float grid, float t) {
  vec2 g = q * grid;
  vec2 id = floor(g);
  vec2 f = fract(g) - 0.5;
  vec2 r = hash2(id);
  vec2 at = f - (r - 0.5) * 0.66;
  float life = fract(t * 0.045 + r.x);
  float size = 0.27 * r.y * smoothstep(0.0, 0.12, life) * smoothstep(1.0, 0.55, life);
  float m = smoothstep(size, size * 0.55, length(at));
  return vec3(-at * m * 1.5, m);
}

// Heavy drops that break loose, run down the glass and leave a trail.
vec3 runners(vec2 q, float t) {
  vec2 g = q * vec2(9.0, 1.35);
  float col = floor(g.x);
  float shift = hash(vec2(col, 7.0));
  g.y += t * (0.16 + shift * 0.2) + shift * 9.0;
  vec2 id = vec2(col, floor(g.y));
  vec2 f = vec2(fract(g.x) - 0.5, fract(g.y));
  float r = hash(id + 3.0);
  if (r < 0.46) return vec3(0.0);
  float wander = (r - 0.7) * 0.7 + sin(q.y * 24.0 + r * 40.0) * 0.06;
  float drop = fract(t * (0.09 + r * 0.07) + r);
  float y = 0.94 - 0.86 * (drop * drop * (3.0 - 2.0 * drop));
  vec2 at = (f - vec2(0.5 * 0.0 + wander, y)) / vec2(9.0, 1.35);
  at *= vec2(1.0, 0.86);
  float head = smoothstep(0.0215, 0.011, length(at));
  float width = 0.011 * smoothstep(1.0, y, f.y);
  float trail = smoothstep(width, width * 0.4, abs(at.x)) * smoothstep(y, y + 0.05, f.y) * 0.45;
  vec2 pushOff = -at * head * 34.0 + vec2(-sign(at.x) * trail * 0.12, 0.0);
  return vec3(pushOff, max(head, trail));
}

void main() {
  vec2 q = (uv - 0.5) * vec2(uSize.x / uSize.y, 1.0);
  float bump = sin(uTime * 7.3) * 0.0016 + sin(uTime * 2.1) * 0.0022;
  q.y += bump;

  vec3 a = beads(q, 21.0, uTime);
  vec3 b = beads(q + 4.7, 37.0, uTime * 1.2);
  vec3 r = runners(q, uTime);
  float wet = clamp(a.z + b.z * 0.7 + r.z, 0.0, 1.0);
  vec2 bend = a.xy * 0.62 + b.xy * 0.4 + r.xy * 0.55;

  vec3 fogged = street(q, 0.075) * 0.82 + vec3(0.012, 0.021, 0.031);
  vec3 clear = street(q * vec2(1.0, 1.0) + bend, 0.012) * 1.12;
  vec3 c = mix(fogged, clear, clamp(wet * 1.25, 0.0, 1.0));
  c += pow(clamp(dot(normalize(vec3(bend * 5.0, 0.35)), normalize(vec3(-0.45, 0.65, 0.62))), 0.0, 1.0), 22.0) * wet * vec3(0.55, 0.62, 0.68) * 0.5;

  // Horizontal safety bars, the giveaway that this is an Indian city bus.
  for (int i = 0; i < 3; i++) {
    float y = -0.27 + float(i) * 0.29;
    float d = (q.y - y) / 0.0155;
    float bar = smoothstep(1.25, 0.85, abs(d));
    float shine = exp(-pow((d - 0.32) * 2.1, 2.0));
    vec3 glow = street(vec2(q.x * 0.5, 0.2), 0.3);
    vec3 metal = vec3(0.038, 0.048, 0.058) + shine * (vec3(0.13, 0.15, 0.17) + glow * 0.42);
    c = mix(c, c * 0.45, smoothstep(2.6, 0.9, abs(d - 0.7)) * 0.6);
    c = mix(c, metal, bar);
  }
  float frame = smoothstep(0.425, 0.455, abs(q.y - bump));
  c = mix(c, vec3(0.017, 0.024, 0.032), frame);
  c += smoothstep(0.012, 0.0, abs(abs(q.y - bump) - 0.44)) * vec3(0.035, 0.045, 0.055);

  c *= 1.0 - 0.58 * smoothstep(0.35, 1.05, length((uv - 0.5) * vec2(1.35, 1.1)));
  c = c / (c + 0.72) * 1.42;
  c = pow(c, vec3(0.86));
  c += (hash(uv * uSize + fract(uTime)) - 0.5) * 0.018;
  color = vec4(c, 1.0);
}`;

/** Rain on a bus window at night, computed per pixel. Falls back to a plain gradient in CSS. */
export class BusWindow {
  readonly canvas = document.createElement("canvas");
  private gl: WebGL2RenderingContext | null;
  private raf = 0;
  private time = Math.random() * 40;
  private last = 0;
  private speed = 1;
  private uniforms: { size: WebGLUniformLocation | null; time: WebGLUniformLocation | null; speed: WebGLUniformLocation | null } | null = null;

  constructor(private still: boolean) {
    this.canvas.className = "bus-window";
    this.gl = this.canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance" });
    const gl = this.gl;
    if (!gl) return;
    const build = (type: number, source: string) => {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      return shader;
    };
    const program = gl.createProgram()!;
    gl.attachShader(program, build(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, build(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error("Bus window shader failed", gl.getProgramInfoLog(program));
      this.gl = null;
      return;
    }
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const p = gl.getAttribLocation(program, "p");
    gl.enableVertexAttribArray(p);
    gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
    this.uniforms = { size: gl.getUniformLocation(program, "uSize"), time: gl.getUniformLocation(program, "uTime"), speed: gl.getUniformLocation(program, "uSpeed") };
    this.raf = requestAnimationFrame(this.draw);
  }

  brake(): void {
    this.speed = 0.02;
  }

  private shownSpeed = 1;

  private draw = (ts: number): void => {
    const gl = this.gl;
    if (!gl || !this.uniforms) return;
    this.raf = requestAnimationFrame(this.draw);
    const dt = Math.min(0.05, (ts - this.last) / 1000);
    this.last = ts;
    this.shownSpeed += (this.speed - this.shownSpeed) * Math.min(1, dt * 3);
    if (!this.still) this.time += dt;
    const scale = Math.min(1.25, window.devicePixelRatio || 1) * 0.8;
    const w = Math.max(1, Math.round(this.canvas.clientWidth * scale));
    const h = Math.max(1, Math.round(this.canvas.clientHeight * scale));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
    gl.uniform2f(this.uniforms.size, w, h);
    gl.uniform1f(this.uniforms.time, this.time);
    gl.uniform1f(this.uniforms.speed, 0.16 * this.shownSpeed);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.gl?.getExtension("WEBGL_lose_context")?.loseContext();
    this.gl = null;
    this.canvas.remove();
  }
}
