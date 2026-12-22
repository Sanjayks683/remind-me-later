import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import type { CityMap } from "../city/map";
import type { PlayerState } from "../city/movement";
import type { PropBody } from "../city/physics";
import type { AlleyDog, SignalState, Vehicle } from "../city/traffic";
import type { PlaceId, Run } from "../rules/types";
import { Crowd, DogModel, PropField, Runner, VehicleFleet } from "./actors";
import { CableNetwork, HUB, routeCut } from "./cables";
import { createCity, type CityVisual, type Emitter } from "./city";
import { createGround, type Ground } from "./ground";
import { disposeTree } from "./kit";
import { Weather } from "./weather";

export type Packet = { from: PlaceId; age: number; life: number };

export type StageFrame = {
  run: Run;
  player: PlayerState;
  vehicles: Vehicle[];
  dog: AlleyDog;
  props: PropBody[];
  signal: SignalState;
  packets: Packet[];
  counterFocus: number | null;
  holding: boolean;
  introPlace: PlaceId | null;
  introProgress: number;
  lost: (id: PlaceId) => boolean;
  time: number;
  dt: number;
};

const GRADE = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uHurt: { value: 0 },
    uGloom: { value: 0 },
    uAspect: { value: 1.7 },
  },
  vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uTime; uniform float uHurt; uniform float uGloom; uniform float uAspect;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec2 c = vUv - 0.5;
      float r = length(c * vec2(mix(1.0, uAspect, 0.35), 1.0));
      vec2 split = c * (0.0011 + uHurt * 0.011) * smoothstep(0.1, 0.7, r);
      vec3 col = vec3(texture2D(tDiffuse, vUv + split).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - split).b);
      float l = dot(col, vec3(0.299, 0.587, 0.114));
      // Cool shadows, warm lights, and colour that drains away as he wins.
      col = mix(col, col * vec3(0.86, 0.97, 1.12), (1.0 - smoothstep(0.0, 0.42, l)) * 0.6);
      col = mix(col, col * vec3(1.05, 1.0, 0.93), smoothstep(0.45, 1.0, l) * 0.7);
      col = mix(col, vec3(l) * vec3(0.92, 0.98, 1.06), uGloom * 0.42);
      col *= 1.0 - smoothstep(0.38, 0.98, r) * 0.52;
      col = mix(col, vec3(0.62, 0.1, 0.05), uHurt * smoothstep(0.3, 0.85, r) * 0.62);
      col += (hash(vUv * vec2(1920.0, 1080.0) + fract(uTime) * 61.0) - 0.5) * 0.022;
      gl_FragColor = vec4(col, 1.0);
    }`,
};

const PITCH = THREE.MathUtils.degToRad(51);

/** Integrated and phone graphics start on a lighter setting; the frame timer can still lower it. */
function weakGraphics(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const name = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "";
  if (/NVIDIA|GeForce|RTX|GTX|Radeon (RX|Pro)|Apple M\d/i.test(name)) return false;
  return /Intel|UHD|Iris|Radeon|Mali|Adreno|PowerVR|Apple|SwiftShader|llvmpipe|Basic Render/i.test(name) || /Android|iPhone|iPad/i.test(navigator.userAgent);
}

type LightSlot = { light: THREE.PointLight; emitter: Emitter | null; fade: number };

export function webglAvailable(): boolean {
  try {
    return Boolean(document.createElement("canvas").getContext("webgl2"));
  } catch {
    return false;
  }
}

export class Stage {
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private grade: ShaderPass;
  private camera = new THREE.PerspectiveCamera(32, 1.6, 0.5, 90);
  private scene = new THREE.Scene();
  private world: THREE.Group | null = null;
  private city!: CityVisual;
  private ground!: Ground;
  private cables!: CableNetwork;
  private weather!: Weather;
  private runner!: Runner;
  private fleet!: VehicleFleet;
  private dog!: DogModel;
  private field!: PropField;
  private crowd!: Crowd;
  private moon = new THREE.DirectionalLight("#8fb2e4", 1.25);
  private key = new THREE.SpotLight("#ffc27a", 0, 13, 1.0, 0.75, 1.6);
  private keyEmitter: Emitter | null = null;
  private keyFade = 0;
  private slots: LightSlot[] = [];
  private attackLight = new THREE.PointLight("#ff5a36", 0, 9, 1.7);
  private packetLight = new THREE.PointLight("#ffd257", 0, 7, 1.8);
  private headlights: THREE.PointLight[] = [];
  private packetMesh: THREE.Mesh;
  private look = new THREE.Vector3();
  private lookAhead = new THREE.Vector2();
  private shakePower = 0;
  private hurt = 0;
  private gloom = 0;
  private width = 1;
  private height = 1;
  private frames: number[] = [];
  private quality = 0;
  private fixedSlots = 7;
  private vehicleSlots = 2;
  private tick = 0;
  private settle = 0;
  private map: CityMap | null = null;
  private lostSince = new Map<PlaceId, number>();
  private v = new THREE.Vector3();
  readonly reducedMotion: boolean;

  constructor(reducedMotion: boolean) {
    this.reducedMotion = reducedMotion;
    this.canvas = document.createElement("canvas");
    this.canvas.className = "city-canvas";
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false, powerPreference: "high-performance", stencil: false });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.info.autoReset = false;

    if (weakGraphics(this.renderer.getContext())) {
      this.quality = 1;
      this.fixedSlots = 4;
      this.vehicleSlots = 1;
    }
    this.scene.background = new THREE.Color("#0a1420");
    this.scene.fog = new THREE.Fog("#0d1a29", 24, 52);
    this.scene.add(new THREE.HemisphereLight("#5a7fb4", "#241c15", 0.95));
    this.moon.castShadow = true;
    this.moon.shadow.mapSize.set(2048, 2048);
    this.moon.shadow.bias = -0.0006;
    this.moon.shadow.normalBias = 0.03;
    const s = this.moon.shadow.camera;
    s.left = -15;
    s.right = 15;
    s.top = 13;
    s.bottom = -13;
    s.near = 1;
    s.far = 50;
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(1024, 1024);
    this.key.shadow.bias = -0.0012;
    this.key.shadow.normalBias = 0.02;
    this.key.shadow.radius = 3;
    this.scene.add(this.moon, this.moon.target, this.key, this.key.target, this.attackLight, this.packetLight);
    for (let i = 0; i < this.fixedSlots; i += 1) {
      const light = new THREE.PointLight("#ffffff", 0, 7, 1.7);
      this.slots.push({ light, emitter: null, fade: 0 });
      this.scene.add(light);
    }
    for (let i = 0; i < this.vehicleSlots; i += 1) {
      const light = new THREE.PointLight("#ffe0b0", 0, 5, 1.6);
      this.headlights.push(light);
      this.scene.add(light);
    }
    this.packetMesh = new THREE.Mesh(new THREE.SphereGeometry(0.1, 14, 10), new THREE.MeshBasicMaterial({ color: new THREE.Color("#ffd257").multiplyScalar(5) }));
    this.packetMesh.visible = false;
    this.scene.add(this.packetMesh);

    const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: this.quality === 0 ? 4 : 2 });
    this.composer = new EffectComposer(this.renderer, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.5, 0.62, 0.92);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass(GRADE);
    this.composer.addPass(this.grade);
  }

  private loaded = "";

  load(key: string, map: CityMap, seed: number, vehicles: Vehicle[], props: PropBody[]): void {
    this.map = map;
    if (this.world && this.loaded === key) {
      for (const part of [this.fleet, this.field]) {
        this.world.remove(part.group);
        disposeTree(part.group);
      }
      this.fleet = new VehicleFleet(vehicles);
      this.field = new PropField(props);
      this.world.add(this.fleet.group, this.field.group);
      this.resetMood();
      return;
    }
    this.loaded = key;
    // The old city goes only after the new one exists, so the shaders they share stay compiled.
    const previous = this.world;
    this.world = new THREE.Group();
    const small = Math.min(window.innerWidth, window.innerHeight) < 560;
    this.ground = createGround(map, small ? 2304 : 4096, small ? 512 : 900);
    this.city = createCity(map, seed);
    this.cables = new CableNetwork(map, this.city.places, this.reducedMotion);
    this.weather = new Weather(this.city.emitters, this.city.lamps, this.city.steam, map.cols, map.rows);
    this.runner = new Runner();
    this.fleet = new VehicleFleet(vehicles);
    this.dog = new DogModel();
    this.field = new PropField(props);
    this.crowd = new Crowd(map, seed, small ? 16 : 30);
    this.world.add(
      this.ground.group,
      this.city.group,
      this.cables.group,
      this.weather.group,
      this.runner.group,
      this.runner.scarf.mesh,
      this.fleet.group,
      this.dog.group,
      this.field.group,
      this.crowd.group,
    );
    this.scene.add(this.world);
    if (previous) {
      this.scene.remove(previous);
      window.setTimeout(() => disposeTree(previous), 1500);
    }

    // Rain and glow would only muddy the mirror image, and they double its cost.
    const mirror = this.ground.reflector.onBeforeRender;
    const hidden = [this.weather.group, this.field.group, this.ground.group.children[1]];
    this.ground.reflector.onBeforeRender = (...args) => {
      // On slower machines the mirror refreshes every other frame; ripples hide the difference.
      if (this.quality >= 1 && this.tick % 2 === 1) return;
      for (const h of hidden) h.visible = false;
      mirror.apply(this.ground.reflector, args);
      for (const h of hidden) h.visible = true;
    };
    this.resetMood();
  }

  private resetMood(): void {
    for (const slot of this.slots) {
      slot.emitter = null;
      slot.fade = 0;
    }
    this.keyEmitter = null;
    this.keyFade = 0;
    this.lostSince.clear();
    for (const visual of this.city.places.values()) {
      visual.power = 1;
      visual.shutterDown = 0;
    }
    for (const lamp of this.city.lamps) lamp.level = 1;
    this.gloom = 0;
    this.hurt = 0;
    this.shakePower = 0;
    this.settle = 40;
  }

  begin(player: PlayerState): void {
    this.runner.reset(player);
    this.look.set(player.x, 0, player.y);
    this.lookAhead.set(0, 0);
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    const cap = [1.5, 1.15, 0.9, 0.75][this.quality];
    const ratio = Math.min(cap, window.devicePixelRatio || 1);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(this.width, this.height, false);
    this.composer.setPixelRatio(ratio);
    this.composer.setSize(this.width, this.height);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.grade.uniforms.uAspect.value = this.camera.aspect;
    this.settle = 30;
  }

  /**
   * Compiles every shader in the background, then draws one unseen frame. Doing this inside
   * the first visible frame would freeze the page for seconds on Windows.
   */
  async warm(frame: StageFrame): Promise<void> {
    // Shaders differ by where they draw, so compile against the same target the real frames use.
    this.renderer.setRenderTarget(this.composer.renderTarget1);
    const ready = this.renderer.compileAsync(this.scene, this.camera);
    this.renderer.setRenderTarget(null);
    await ready;
    this.render(frame);
  }

  shake(power: number): void {
    if (!this.reducedMotion) this.shakePower = Math.max(this.shakePower, power);
  }

  flashHurt(amount: number): void {
    this.hurt = Math.max(this.hurt, amount);
  }

  sparkAt(id: PlaceId, amount: number): void {
    const visual = this.city.places.get(id);
    if (visual) this.cables.burst(visual.top, amount);
  }

  project(x: number, h: number, z: number): { x: number; y: number; inside: boolean } {
    this.v.set(x, h, z).project(this.camera);
    const behind = this.v.z > 1;
    const px = (this.v.x * 0.5 + 0.5) * this.width;
    const py = (-this.v.y * 0.5 + 0.5) * this.height;
    return { x: px, y: py, inside: !behind && px > 0 && py > 0 && px < this.width && py < this.height };
  }

  pick(px: number, py: number): { x: number; y: number } | null {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((px / this.width) * 2 - 1, -(py / this.height) * 2 + 1), this.camera);
    const hit = new THREE.Vector3();
    return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit) ? { x: hit.x, y: hit.z } : null;
  }

  /** Left end of a shop's signboard, where a marker can sit without covering the lettering. */
  signEdge(id: PlaceId): THREE.Vector3 | null {
    const visual = this.city.places.get(id);
    return visual ? visual.signAt.clone().setX(visual.signAt.x - visual.signHalf) : null;
  }

  snapshot(): HTMLCanvasElement {
    this.composer.render();
    const copy = document.createElement("canvas");
    copy.width = Math.min(1600, this.canvas.width);
    copy.height = Math.round((copy.width / this.canvas.width) * this.canvas.height);
    copy.getContext("2d")?.drawImage(this.canvas, 0, 0, copy.width, copy.height);
    return copy;
  }

  private levels(f: StageFrame): void {
    const map = this.map!;
    const cut = map.powerCutRect;
    const inCut = (x: number, z: number) => Boolean(cut && x > cut.x && x < cut.x + cut.w && z > cut.y && z < cut.y + cut.h);
    const lostPlaces: THREE.Vector3[] = [];
    let lostCount = 0;

    for (const [id, visual] of this.city.places) {
      const lost = f.lost(id);
      if (lost && !this.lostSince.has(id)) this.lostSince.set(id, f.time);
      if (!lost) this.lostSince.delete(id);
      let power = inCut(visual.emitter.position.x, visual.emitter.position.z) ? 0.22 : 1;
      if (lost) {
        lostCount += 1;
        const since = f.time - (this.lostSince.get(id) ?? f.time);
        lostPlaces.push(visual.emitter.position);
        // Three flickers in 600ms, then dark.
        power = since < 0.6 && !this.reducedMotion ? (Math.floor((since / 0.6) * 6) % 2 === 0 ? 0.9 : 0.05) : 0;
      }
      visual.power += (power - visual.power) * (lost && !this.reducedMotion ? 0.6 : 1 - Math.exp(-6 * f.dt));
      const safe = routeCut(f.run, id);
      visual.emitter.level = visual.power;
      if (visual.sign && visual.signOpen && visual.signSafe) {
        const want = safe ? visual.signSafe : visual.signOpen;
        if (visual.sign.map !== want) {
          visual.sign.map = want;
          visual.sign.emissiveMap = want;
        }
        visual.sign.emissiveIntensity = 0.03 + visual.power * (safe ? 0.72 : 0.5);
      }
      if (visual.interior) visual.interior.emissiveIntensity = 0.02 + visual.power * 1.05;
      if (visual.shutter) {
        const closedForNow =
          id === "sim_shop" &&
          (f.run.time < f.run.simWrongCooldownUntil ||
            (f.run.simLunchWindow !== null && f.run.time >= f.run.simLunchWindow[0] && f.run.time <= f.run.simLunchWindow[1]));
        const down = lost ? 1 : closedForNow ? 0.72 : 0;
        visual.shutterDown += (down - visual.shutterDown) * (1 - Math.exp(-5 * f.dt));
        visual.shutter.scale.y = 0.03 + visual.shutterDown * 0.97;
      }
    }

    const near = (x: number, z: number, reach: number) => lostPlaces.some((p) => Math.hypot(p.x - x, p.z - z) < reach);
    for (const lamp of this.city.lamps) {
      const want = inCut(lamp.position.x, lamp.position.z) || near(lamp.position.x, lamp.position.z, 8.5) ? 0 : 1;
      lamp.level += (want - lamp.level) * (1 - Math.exp(-3.5 * f.dt));
    }
    for (const o of this.city.occluders) {
      if (!o.setGlow) continue;
      const cx = (o.minX + o.maxX) / 2;
      const want = inCut(cx, o.minZ + 1) || near(cx, o.minZ + 2, 8) ? 0.03 : 1;
      o.glow += (want - o.glow) * (1 - Math.exp(-3 * f.dt));
      o.setGlow(o.glow);
    }
    this.gloom += (Math.min(1, lostCount / 4) - this.gloom) * (1 - Math.exp(-1.5 * f.dt));
  }

  private lights(f: StageFrame): void {
    const { player } = f;
    const weight = (e: Emitter) => (e.strength * e.level) / ((e.position.x - player.x) ** 2 + (e.position.z - player.y - 1) ** 2 + 5);
    const ranked = this.city.emitters.filter((e) => e.level > 0.02).sort((a, b) => weight(b) - weight(a));
    const wanted = new Set(ranked.slice(0, this.fixedSlots));
    const keep = new Set(ranked.slice(0, this.fixedSlots + 2));
    for (const slot of this.slots) if (slot.emitter && keep.has(slot.emitter)) wanted.delete(slot.emitter);
    const queue = [...wanted];
    for (const slot of this.slots) {
      const stays = slot.emitter !== null && keep.has(slot.emitter);
      if (stays) slot.fade = Math.min(1, slot.fade + f.dt * 4);
      else {
        slot.fade = Math.max(0, slot.fade - f.dt * 7);
        if (slot.fade === 0 && queue.length > 0) {
          slot.emitter = queue.shift()!;
          slot.light.position.copy(slot.emitter.position);
          slot.light.color.copy(slot.emitter.color);
          slot.light.distance = slot.emitter.range;
        }
      }
      slot.light.intensity = slot.emitter ? slot.emitter.strength * slot.emitter.level * slot.fade * 0.62 : 0;
    }

    const best = ranked.length > 0 && weight(ranked[0]) > 0.12 ? ranked[0] : null;
    if (best !== this.keyEmitter) {
      this.keyFade = Math.max(0, this.keyFade - f.dt * 6);
      if (this.keyFade === 0) this.keyEmitter = best;
    } else this.keyFade = Math.min(1, this.keyFade + f.dt * 4);
    if (this.keyEmitter) {
      const e = this.keyEmitter;
      this.key.position.set(e.position.x, e.place && e.place !== "veg_cart" ? 1.95 : e.position.y + 0.75, e.position.z + 0.9);
      this.key.target.position.set(player.x, 0.3, player.y);
      this.key.color.copy(e.color);
      this.key.intensity = e.strength * e.level * this.keyFade * 1.5;
    } else this.key.intensity = 0;

    this.attackLight.position.copy(this.cables.head).add(this.v.set(0, -0.5, 0));
    this.attackLight.intensity = this.cables.headLevel * (24 + Math.sin(f.time * 31) * 6);

    const close = [...f.vehicles].sort((a, b) => Math.hypot(a.x - player.x, a.y - player.y) - Math.hypot(b.x - player.x, b.y - player.y));
    this.headlights.forEach((light, i) => {
      const v = close[i];
      if (!v) return;
      const dx = v.axis === "h" ? v.dir : 0;
      const dz = v.axis === "v" ? v.dir : 0;
      const reach = v.length / 2 + 0.7;
      light.position.set(v.x + dx * reach, 0.5, v.y + dz * reach);
      light.intensity = 5.5;
    });

    const packet = f.packets[0];
    this.packetMesh.visible = Boolean(packet);
    this.packetLight.intensity = 0;
    if (packet) {
      const at = this.cables.pointOn(packet.from, 1 - packet.age / packet.life, f.time) ?? HUB;
      this.packetMesh.position.copy(at);
      this.packetLight.position.copy(at);
      this.packetLight.intensity = 26;
      this.cables.burst(at, 1);
    }
  }

  private frameCamera(f: StageFrame): void {
    const { player } = f;
    const speed = Math.hypot(player.vx, player.vy);
    const lead = this.reducedMotion ? 0 : 0.26;
    this.lookAhead.x += (player.vx * lead - this.lookAhead.x) * (1 - Math.exp(-2.6 * f.dt));
    this.lookAhead.y += (player.vy * lead - this.lookAhead.y) * (1 - Math.exp(-2.6 * f.dt));
    const follow = 1 - Math.exp(-9 * f.dt);
    this.look.x += (player.x + this.lookAhead.x - this.look.x) * follow;
    this.look.z += (player.y + this.lookAhead.y - this.look.z) * follow;

    const wide = this.camera.aspect > 1.05;
    const across = wide ? 17.4 : 10.4;
    const halfV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    let distance = Math.min(31, across / (2 * halfV * this.camera.aspect));
    if (!this.reducedMotion) distance *= 1 + Math.min(0.05, speed * 0.007);
    let pitch = PITCH;
    if (f.introProgress < 1 && !this.reducedMotion) {
      // Starts at street level beside you, then lifts to show how much ground there is to cover.
      const t = f.introProgress;
      const e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
      pitch = THREE.MathUtils.lerp(THREE.MathUtils.degToRad(17), PITCH, e);
      distance = THREE.MathUtils.lerp(6.2, distance, e);
    }
    const map = this.map!;
    const halfW = distance * halfV * this.camera.aspect;
    const cx = wide ? THREE.MathUtils.clamp(this.look.x, halfW - 3.5, map.cols - halfW + 3.5) : this.look.x;
    const cz = THREE.MathUtils.clamp(this.look.z, 4.2, map.rows - 3.2);
    this.shakePower = Math.max(0, this.shakePower - f.dt * 2.6);
    const k = this.shakePower * this.shakePower * 0.42;
    const sx = Math.sin(f.time * 61) * k;
    const sy = Math.cos(f.time * 73) * k;
    this.camera.position.set(cx + sx, 0.45 + Math.sin(pitch) * distance + sy, cz + Math.cos(pitch) * distance);
    this.camera.lookAt(cx + sx * 0.6, 0.45, cz);
    this.camera.updateMatrixWorld();

    this.moon.position.set(this.look.x - 9, 20, this.look.z - 7);
    this.moon.target.position.set(this.look.x, 0, this.look.z);

    for (const o of this.city.occluders) {
      const gap = o.minZ - player.y;
      const hides = gap > -0.25 && gap < (o.height - 0.3) / Math.tan(pitch) && player.x > o.minX - 0.45 && player.x < o.maxX + 0.45;
      const want = hides ? 0.24 : 1;
      o.fade += (want - o.fade) * (1 - Math.exp(-9 * f.dt));
      o.setFade(o.fade);
    }
  }

  private governQuality(dt: number): void {
    if (document.hidden) return;
    if (this.settle > 0) {
      this.settle -= 1;
      return;
    }
    this.frames.push(dt);
    if (this.frames.length < 50) return;
    const sorted = [...this.frames].sort((a, b) => a - b);
    this.frames.length = 0;
    if (sorted[25] > 0.0225 && this.quality < 3) {
      this.quality += 1;
      if (this.quality >= 2) {
        this.key.castShadow = false;
        this.bloom.strength = 0.42;
      }
      if (this.quality >= 3) this.ground.reflector.visible = false;
      this.resize(this.width, this.height);
    }
  }

  get qualityLevel(): number {
    return this.quality;
  }

  get drawCalls(): number {
    return this.renderer.info.render.calls;
  }

  render(f: StageFrame): void {
    this.renderer.info.reset();
    this.tick += 1;
    this.levels(f);
    this.city.setCounters(f.run.simCounters);
    this.city.setCounterFocus(f.counterFocus);
    this.city.setSignals(f.signal);
    this.runner.update(f.player, f.run.hasItem, f.holding, f.time, f.dt);
    this.fleet.update(f.vehicles, f.time, f.dt);
    this.dog.update(f.dog, f.time, f.dt);
    this.field.update();
    this.crowd.update(f.player, f.time, f.dt);
    this.cables.update(f.run, f.introPlace, f.time, f.dt);
    this.lights(f);
    this.frameCamera(f);
    if (this.city.amma) {
      const head = this.city.amma.getObjectByName("head");
      const dx = f.player.x - this.city.amma.position.x;
      const dz = f.player.y - this.city.amma.position.z;
      if (head) head.rotation.y = Math.hypot(dx, dz) < 5 ? Math.max(-0.8, Math.min(0.8, Math.atan2(dx, dz))) : Math.sin(f.time * 0.5) * 0.4;
      this.city.amma.rotation.z = Math.sin(f.time * 1.3) * 0.012;
    }
    this.weather.update(this.look, f.time, this.canvas.height * 1.05, this.city.places.get("tea_stall")?.power ?? 1);
    this.ground.time.value = f.time;
    this.hurt = Math.max(0, this.hurt - f.dt * 1.5);
    this.grade.uniforms.uTime.value = f.time;
    this.grade.uniforms.uHurt.value = this.reducedMotion ? this.hurt * 0.4 : this.hurt;
    this.grade.uniforms.uGloom.value = this.gloom;
    this.composer.render(f.dt);
    this.governQuality(f.dt);
  }
}
