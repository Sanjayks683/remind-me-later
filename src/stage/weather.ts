import * as THREE from "three";
import type { Emitter } from "./city";

const AREA = { x: 30, y: 11, z: 26 };

export class Weather {
  readonly group = new THREE.Group();
  private rain: THREE.ShaderMaterial;
  private splash: THREE.ShaderMaterial;
  private mist: THREE.ShaderMaterial;
  private halos: THREE.Points;
  private haloLevel: THREE.BufferAttribute;
  private cones: THREE.InstancedMesh;
  private coneLevel: THREE.InstancedBufferAttribute;
  private steam: THREE.Points | null = null;
  private coneEmitters: Emitter[];

  constructor(private emitters: Emitter[], lamps: Emitter[], steamAt: THREE.Vector3 | null, cols: number, rows: number) {
    const drops = 2600;
    const start = new Float32Array(drops * 6);
    const end = new Float32Array(drops * 2);
    for (let i = 0; i < drops; i += 1) {
      const p = [Math.random() * AREA.x, Math.random() * AREA.y, Math.random() * AREA.z];
      start.set([...p, ...p], i * 6);
      end[i * 2] = 0;
      end[i * 2 + 1] = 1;
    }
    const rainGeometry = new THREE.BufferGeometry();
    rainGeometry.setAttribute("position", new THREE.BufferAttribute(start, 3));
    rainGeometry.setAttribute("aEnd", new THREE.BufferAttribute(end, 1));
    this.rain = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uCenter: { value: new THREE.Vector3() }, uPower: { value: 1 } },
      vertexShader: `
        attribute float aEnd; uniform float uTime; uniform vec3 uCenter; varying float vA;
        void main() {
          vec3 area = vec3(${AREA.x.toFixed(1)}, ${AREA.y.toFixed(1)}, ${AREA.z.toFixed(1)});
          float speed = 13.0 + fract(position.x * 7.31) * 5.0;
          vec3 p = position;
          p.y = mod(position.y - uTime * speed, area.y);
          p.x = mod(position.x + p.y * 0.13 - uCenter.x, area.x) - area.x * 0.5 + uCenter.x;
          p.z = mod(position.z - uCenter.z, area.z) - area.z * 0.5 + uCenter.z;
          p += vec3(0.055, 0.42, 0.0) * aEnd;
          vA = (1.0 - aEnd) * 0.8 + 0.1;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: `varying float vA; uniform float uPower; void main() { gl_FragColor = vec4(vec3(0.42, 0.56, 0.7) * vA * 0.26 * uPower, 1.0); }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const rainMesh = new THREE.LineSegments(rainGeometry, this.rain);
    rainMesh.frustumCulled = false;
    rainMesh.renderOrder = 5;
    this.group.add(rainMesh);

    const hits = 520;
    const seedData = new Float32Array(hits * 3);
    for (let i = 0; i < seedData.length; i += 1) seedData[i] = Math.random();
    const splashGeometry = new THREE.BufferGeometry();
    splashGeometry.setAttribute("position", new THREE.BufferAttribute(seedData, 3));
    this.splash = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uCenter: { value: new THREE.Vector3() }, uPower: { value: 1 } },
      vertexShader: `
        uniform float uTime; uniform vec3 uCenter; varying float vLife;
        float h(float n) { return fract(sin(n) * 43758.5453); }
        void main() {
          float t = uTime * (2.2 + position.z) + position.x * 10.0;
          float turn = floor(t);
          vLife = fract(t);
          vec3 p = vec3((h(turn * 1.7 + position.x * 91.0) - 0.5) * 24.0 + uCenter.x, 0.03, (h(turn * 2.9 + position.y * 73.0) - 0.5) * 18.0 + uCenter.z);
          vec4 v = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = (50.0 + vLife * 90.0) / -v.z;
          gl_Position = projectionMatrix * v;
        }`,
      fragmentShader: `
        varying float vLife; uniform float uPower;
        void main() {
          vec2 q = (gl_PointCoord - 0.5) * vec2(1.0, 1.7);
          float d = length(q);
          float ring = smoothstep(0.08, 0.0, abs(d - vLife * 0.42));
          gl_FragColor = vec4(vec3(0.5, 0.64, 0.78) * ring * (1.0 - vLife) * 0.34 * uPower, 1.0);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const splashMesh = new THREE.Points(splashGeometry, this.splash);
    splashMesh.frustumCulled = false;
    splashMesh.renderOrder = 2;
    this.group.add(splashMesh);

    this.mist = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: `varying vec3 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `
        varying vec3 vW; uniform float uTime;
        float h(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 45758.5453); }
        float n(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
        void main() {
          vec2 p = vW.xz * 0.24 + vec2(uTime * 0.055, uTime * 0.02);
          float d = n(p) * 0.55 + n(p * 2.3 + 4.0) * 0.3 + n(p * 5.1 - uTime * 0.04) * 0.15;
          gl_FragColor = vec4(vec3(0.24, 0.34, 0.46) * smoothstep(0.42, 0.9, d) * 0.2, 1.0);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mistMesh = new THREE.Mesh(new THREE.PlaneGeometry(cols + 20, rows + 20), this.mist);
    mistMesh.rotation.x = -Math.PI / 2;
    mistMesh.position.set(cols / 2, 0.55, rows / 2);
    mistMesh.renderOrder = 4;
    this.group.add(mistMesh);

    const haloGeometry = new THREE.BufferGeometry();
    const at: number[] = [];
    const tint: number[] = [];
    const size: number[] = [];
    for (const e of emitters) {
      at.push(e.position.x, e.position.y, e.position.z);
      tint.push(e.color.r, e.color.g, e.color.b);
      size.push(e.halo > 0 ? 1.1 : 0);
    }
    haloGeometry.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
    haloGeometry.setAttribute("color", new THREE.Float32BufferAttribute(tint, 3));
    haloGeometry.setAttribute("aSize", new THREE.Float32BufferAttribute(size, 1));
    this.haloLevel = new THREE.BufferAttribute(new Float32Array(emitters.length), 1);
    haloGeometry.setAttribute("aLevel", this.haloLevel);
    this.halos = new THREE.Points(
      haloGeometry,
      new THREE.ShaderMaterial({
        uniforms: { uScale: { value: 800 } },
        vertexShader: `attribute float aLevel; attribute float aSize; attribute vec3 color; varying vec3 vC; uniform float uScale;
          void main() { vC = color * aLevel; vec4 v = modelViewMatrix * vec4(position, 1.0); gl_PointSize = aSize * uScale / -v.z; gl_Position = projectionMatrix * v; }`,
        fragmentShader: `varying vec3 vC; void main() { float d = length(gl_PointCoord - 0.5) * 2.0; float a = pow(max(0.0, 1.0 - d), 2.6); gl_FragColor = vec4(vC * a * 0.34, 1.0); }`,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.halos.frustumCulled = false;
    this.halos.renderOrder = 4;
    this.group.add(this.halos);

    this.coneEmitters = lamps;
    const cone = new THREE.ConeGeometry(1.25, 2.3, 28, 1, true);
    cone.translate(0, -1.15, 0);
    this.coneLevel = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, lamps.length)), 1);
    cone.setAttribute("aLevel", this.coneLevel);
    this.cones = new THREE.InstancedMesh(
      cone,
      new THREE.ShaderMaterial({
        uniforms: { uColor: { value: new THREE.Color("#ffb066") } },
        vertexShader: `attribute float aLevel; varying float vH; varying float vL; varying float vF;
          void main() { vH = uv.y; vL = aLevel; vec4 v = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
            vec3 n = normalize(normalMatrix * mat3(instanceMatrix) * normal); vF = abs(dot(n, normalize(-v.xyz))); gl_Position = projectionMatrix * v; }`,
        fragmentShader: `uniform vec3 uColor; varying float vH; varying float vL; varying float vF;
          void main() { gl_FragColor = vec4(uColor * pow(clamp(vH, 0.0, 1.0), 1.8) * pow(clamp(vF, 0.0, 1.0), 1.6) * vL * 0.17, 1.0); }`,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      }),
      Math.max(1, lamps.length),
    );
    const m = new THREE.Matrix4();
    lamps.forEach((l, i) => this.cones.setMatrixAt(i, m.makeTranslation(l.position.x, l.position.y + 0.15, l.position.z)));
    this.cones.frustumCulled = false;
    this.cones.renderOrder = 4;
    this.group.add(this.cones);

    if (steamAt) {
      const n = 26;
      const phase = new Float32Array(n * 3);
      for (let i = 0; i < n; i += 1) phase.set([steamAt.x, steamAt.y, steamAt.z], i * 3);
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(phase, 3));
      g.setAttribute("aPhase", new THREE.BufferAttribute(Float32Array.from({ length: n }, (_, i) => i / n), 1));
      this.steam = new THREE.Points(
        g,
        new THREE.ShaderMaterial({
          uniforms: { uTime: { value: 0 } },
          vertexShader: `attribute float aPhase; uniform float uTime; varying float vL;
            void main() { vL = fract(aPhase + uTime * 0.36); vec3 p = position + vec3(sin(aPhase * 40.0 + uTime * 1.6) * 0.16 * vL, vL * 1.0, 0.0);
              vec4 v = modelViewMatrix * vec4(p, 1.0); gl_PointSize = (120.0 + vL * 420.0) / -v.z; gl_Position = projectionMatrix * v; }`,
          fragmentShader: `varying float vL; void main() { float d = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(vec3(0.95, 0.82, 0.66) * pow(max(0.0, 1.0 - d), 1.6) * (1.0 - vL) * smoothstep(0.0, 0.12, vL) * 0.13, 1.0); }`,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      this.steam.frustumCulled = false;
      this.steam.renderOrder = 4;
      this.group.add(this.steam);
    }
  }

  update(center: THREE.Vector3, time: number, pixelScale: number, steamLevel: number): void {
    this.rain.uniforms.uTime.value = time;
    this.rain.uniforms.uCenter.value.copy(center);
    this.splash.uniforms.uTime.value = time;
    this.splash.uniforms.uCenter.value.copy(center);
    this.mist.uniforms.uTime.value = time;
    this.emitters.forEach((e, i) => this.haloLevel.setX(i, e.level));
    this.haloLevel.needsUpdate = true;
    this.coneEmitters.forEach((e, i) => this.coneLevel.setX(i, e.level));
    this.coneLevel.needsUpdate = true;
    (this.halos.material as THREE.ShaderMaterial).uniforms.uScale.value = pixelScale;
    if (this.steam) {
      (this.steam.material as THREE.ShaderMaterial).uniforms.uTime.value = time;
      this.steam.visible = steamLevel > 0.5;
    }
  }
}
