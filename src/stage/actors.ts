import * as THREE from "three";
import type { PlayerState } from "../city/movement";
import type { PropBody, PropKind } from "../city/physics";
import type { AlleyDog, Vehicle } from "../city/traffic";
import { getTile, type CityMap } from "../city/map";
import { mulberry32 } from "../rules/rng";
import { SolidBuilder, solidMaterial } from "./kit";

/** Adds a cool edge light so a dark figure still reads against a dark street. */
function rimLit(material: THREE.MeshStandardMaterial, color: string, power: number): THREE.MeshStandardMaterial {
  const tint = new THREE.Color(color);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRim = { value: tint };
    shader.uniforms.uRimPower = { value: power };
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform vec3 uRim;\nuniform float uRimPower;")
      .replace(
        "#include <emissivemap_fragment>",
        "#include <emissivemap_fragment>\nfloat rim = pow(1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0), 2.6);\ntotalEmissiveRadiance += uRim * rim * uRimPower;",
      );
  };
  material.customProgramCacheKey = () => `rim${color}${power}`;
  return material;
}

type ClothPoint = { p: THREE.Vector3; q: THREE.Vector3 };

/** The scarf is a real rope: verlet points pulled by gravity, wind and the runner's neck. */
class Scarf {
  readonly mesh: THREE.Mesh;
  private points: ClothPoint[] = [];
  private position: THREE.BufferAttribute;
  private readonly rest = 0.088;
  private side = new THREE.Vector3();
  private along = new THREE.Vector3();

  constructor() {
    const n = 12;
    for (let i = 0; i < n; i += 1) this.points.push({ p: new THREE.Vector3(), q: new THREE.Vector3() });
    const geometry = new THREE.BufferGeometry();
    this.position = new THREE.BufferAttribute(new Float32Array(n * 2 * 3), 3);
    this.position.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute("position", this.position);
    const index: number[] = [];
    for (let i = 0; i < n - 1; i += 1) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    geometry.setIndex(index);
    this.mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({ color: "#f2b705", emissive: "#f2b705", emissiveIntensity: 0.42, roughness: 0.8, side: THREE.DoubleSide }),
    );
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;
  }

  reset(at: THREE.Vector3): void {
    this.points.forEach((c, i) => {
      c.p.copy(at).add(new THREE.Vector3(0, -i * 0.05, -i * 0.03));
      c.q.copy(c.p);
    });
  }

  step(anchor: THREE.Vector3, time: number, dt: number): void {
    const h = Math.min(dt, 0.033);
    const gust = Math.sin(time * 1.7) * 0.6 + Math.sin(time * 4.3) * 0.35;
    for (let i = 1; i < this.points.length; i += 1) {
      const { p, q } = this.points[i];
      const vx = (p.x - q.x) * 0.955;
      const vy = (p.y - q.y) * 0.955;
      const vz = (p.z - q.z) * 0.955;
      q.copy(p);
      const flutter = Math.sin(time * 9 - i * 0.75) * 0.9;
      p.x += vx + (0.9 + gust + flutter * 0.4) * h * h * 2.2;
      p.y += vy + (-6.2 + flutter * 1.3) * h * h;
      p.z += vz + (0.25 + flutter * 0.5) * h * h * 2;
    }
    for (let k = 0; k < 5; k += 1) {
      this.points[0].p.copy(anchor);
      for (let i = 1; i < this.points.length; i += 1) {
        const a = this.points[i - 1].p;
        const b = this.points[i].p;
        const d = b.distanceTo(a) || 1e-4;
        const fix = (d - this.rest) / d;
        const share = i === 1 ? 1 : 0.5;
        const dx = (b.x - a.x) * fix;
        const dy = (b.y - a.y) * fix;
        const dz = (b.z - a.z) * fix;
        b.x -= dx * share;
        b.y -= dy * share;
        b.z -= dz * share;
        if (i > 1) {
          a.x += dx * 0.5;
          a.y += dy * 0.5;
          a.z += dz * 0.5;
        }
        if (b.y < 0.05) b.y = 0.05;
      }
    }
    for (let i = 0; i < this.points.length; i += 1) {
      const a = this.points[Math.max(0, i - 1)].p;
      const b = this.points[Math.min(this.points.length - 1, i + 1)].p;
      this.along.subVectors(b, a).normalize();
      this.side.set(-this.along.z, 0.35, this.along.x).normalize().multiplyScalar(0.062 - i * 0.0016);
      const { p } = this.points[i];
      this.position.setXYZ(i * 2, p.x + this.side.x, p.y + this.side.y, p.z + this.side.z);
      this.position.setXYZ(i * 2 + 1, p.x - this.side.x, p.y - this.side.y, p.z - this.side.z);
    }
    this.position.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
  }
}

export class Runner {
  readonly group = new THREE.Group();
  readonly scarf = new Scarf();
  private pivot = new THREE.Group();
  private legs: THREE.Group[] = [];
  private shins: THREE.Group[] = [];
  private arms: THREE.Group[] = [];
  private torso = new THREE.Group();
  private carried: THREE.Mesh;
  private yaw = 0;
  private lean = 0;
  private fall = 0;
  private neck = new THREE.Vector3();

  constructor() {
    const cloth = rimLit(solidMaterial(0.82, 0), "#7fa2c4", 0.3);
    const hip = 0.42;
    for (const s of [-1, 1]) {
      const leg = new THREE.Group();
      leg.position.set(s * 0.065, hip, 0);
      const thigh = new SolidBuilder().capsule(0.055, 0.13, [0, -0.1, 0], "#2a3440");
      leg.add(new THREE.Mesh(thigh.build(), cloth));
      const shin = new THREE.Group();
      shin.position.y = -0.2;
      const lower = new SolidBuilder().capsule(0.046, 0.12, [0, -0.09, 0], "#2a3440").box([0.085, 0.055, 0.17], [0, -0.19, 0.035], "#b9bfc4");
      shin.add(new THREE.Mesh(lower.build(), cloth));
      leg.add(shin);
      this.legs.push(leg);
      this.shins.push(shin);
      this.pivot.add(leg);
    }
    const body = new SolidBuilder()
      .capsule(0.12, 0.17, [0, 0.16, 0], "#3d5f80")
      .box([0.2, 0.23, 0.11], [0, 0.18, -0.13], "#3a2c28")
      .box([0.15, 0.09, 0.05], [0, 0.12, -0.195], "#4a3832")
      .torus(0.085, 0.034, [0, 0.31, 0.01], "#f2b705", [Math.PI / 2, 0, 0]);
    this.torso.position.y = hip;
    this.torso.add(new THREE.Mesh(body.build(), cloth));
    const head = new SolidBuilder().sphere(0.105, [0, 0.43, 0.012], "#7c5337", [1, 1.1, 1], 16).sphere(0.116, [0, 0.452, -0.012], "#14110f", [1, 1, 1], 16);
    this.torso.add(new THREE.Mesh(head.build(), cloth));
    for (const s of [-1, 1]) {
      const arm = new THREE.Group();
      arm.position.set(s * 0.145, 0.25, 0);
      const limb = new SolidBuilder().capsule(0.04, 0.12, [0, -0.09, 0], "#3d5f80").capsule(0.034, 0.1, [0, -0.2, 0.05], "#3d5f80", [-0.9, 0, 0]).sphere(0.036, [0, -0.245, 0.115], "#7c5337");
      arm.add(new THREE.Mesh(limb.build(), cloth));
      this.arms.push(arm);
      this.torso.add(arm);
    }
    const leaves = new SolidBuilder();
    for (let i = 0; i < 9; i += 1) leaves.sphere(0.045, [Math.cos(i * 2.4) * 0.05, 0.02 + i * 0.014, Math.sin(i * 2.4) * 0.05], i % 2 ? "#4fae66" : "#7fd6a4", [1.5, 0.5, 0.8], 7);
    leaves.box([0.1, 0.1, 0.1], [0, -0.05, 0], "#cdb98a");
    this.carried = new THREE.Mesh(leaves.build(), new THREE.MeshStandardMaterial({ vertexColors: true, emissive: "#2f7a45", emissiveIntensity: 0.4 }));
    this.carried.position.set(0, -0.27, 0.15);
    this.carried.visible = false;
    this.arms[1].add(this.carried);
    this.pivot.add(this.torso);
    this.group.add(this.pivot);
    this.group.traverse((n) => {
      n.castShadow = true;
    });
  }

  reset(player: PlayerState): void {
    this.group.position.set(player.x, 0, player.y);
    this.scarf.reset(new THREE.Vector3(player.x, 0.74, player.y));
  }

  update(player: PlayerState, carrying: boolean, holding: boolean, time: number, dt: number): void {
    this.group.position.set(player.x, 0, player.y);
    const speed = Math.hypot(player.vx, player.vy);
    const target = Math.atan2(player.facingX, player.facingY);
    let turn = target - this.yaw;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    this.yaw += turn * (1 - Math.exp(-13 * dt));
    this.group.rotation.y = this.yaw;

    const down = player.stumbleRemaining > 0;
    this.fall += ((down ? 1 : 0) - this.fall) * (1 - Math.exp(-(down ? 13 : 7) * dt));
    const run = Math.min(1, speed / 4.5) * (1 - this.fall);
    const cycle = player.walkCycle;
    const stride = 0.95 * run + (player.sprinting ? 0.2 : 0);
    this.legs.forEach((leg, i) => {
      const s = i === 0 ? 1 : -1;
      const swing = Math.sin(cycle) * s;
      leg.rotation.x = -swing * stride - this.fall * 0.5 * s;
      this.shins[i].rotation.x = Math.max(0, Math.cos(cycle) * s) * stride * 1.25 + run * 0.15 + this.fall * 0.7;
    });
    this.arms.forEach((arm, i) => {
      const s = i === 0 ? -1 : 1;
      const idle = Math.sin(time * 1.6) * 0.03;
      arm.rotation.x = holding ? -1.15 : -Math.sin(cycle) * s * stride * 0.95 + idle - this.fall * 1.6;
      arm.rotation.z = s * (0.12 + this.fall * 0.8);
      if (carrying && i === 1) arm.rotation.x = -0.75 + Math.sin(cycle) * run * 0.12;
    });
    this.carried.visible = carrying;
    this.lean += (run * (player.sprinting ? 0.34 : 0.2) - this.lean) * (1 - Math.exp(-9 * dt));
    this.torso.rotation.x = this.lean;
    this.torso.rotation.z = -Math.max(-0.3, Math.min(0.3, turn * 0.5));
    this.torso.rotation.y = Math.sin(cycle) * 0.16 * run;
    this.pivot.position.y = Math.abs(Math.cos(cycle)) * 0.05 * run + Math.sin(time * 1.6) * 0.004;
    // Knocked flat, then pushes back up as the timer runs out.
    this.pivot.rotation.x = this.fall * 1.42;
    this.pivot.position.y += this.fall * 0.08;

    const lean = this.fall > 0.4 ? 0.2 : 0.74;
    this.neck.set(player.x - Math.sin(this.yaw) * 0.09, lean + this.pivot.position.y, player.y - Math.cos(this.yaw) * 0.09);
    this.scarf.step(this.neck, time, dt);
  }
}

function autoGeometry(): { body: THREE.BufferGeometry; lamps: THREE.BufferGeometry; tails: THREE.BufferGeometry } {
  const b = new SolidBuilder();
  const yellow = "#b98a12";
  const green = "#2e6b46";
  b.box([0.62, 0.2, 1.0], [0, 0.27, -0.12], green);
  b.box([0.6, 0.24, 0.42], [0, 0.42, -0.42], yellow);
  b.box([0.5, 0.34, 0.12], [0, 0.4, 0.42], yellow, [-0.18, 0, 0]);
  b.capsule(0.12, 0.2, [0, 0.27, 0.5], green, [Math.PI / 2, 0, 0]);
  b.box([0.66, 0.05, 0.98], [0, 0.87, -0.14], "#15171a");
  b.box([0.62, 0.32, 0.04], [0, 0.7, -0.6], "#1a1d21");
  b.box([0.03, 0.3, 0.5], [-0.315, 0.7, -0.34], "#1a1d21");
  b.box([0.03, 0.3, 0.5], [0.315, 0.7, -0.34], "#1a1d21");
  b.box([0.56, 0.28, 0.02], [0, 0.7, 0.34], "#6e8894", [-0.22, 0, 0]);
  for (const x of [-0.29, 0.29]) b.cylinder(0.014, 0.014, 0.34, [x, 0.7, 0.33], "#23272b", 6, [-0.22, 0, 0]);
  b.cylinder(0.12, 0.12, 0.09, [-0.27, 0.12, -0.38], "#0f1113", 12, [0, 0, Math.PI / 2]);
  b.cylinder(0.12, 0.12, 0.09, [0.27, 0.12, -0.38], "#0f1113", 12, [0, 0, Math.PI / 2]);
  b.cylinder(0.12, 0.12, 0.08, [0, 0.12, 0.52], "#0f1113", 12, [0, 0, Math.PI / 2]);
  b.sphere(0.09, [0.1, 0.58, 0.08], "#6b4630");
  b.capsule(0.1, 0.14, [0.1, 0.42, 0.06], "#7a6a4c");
  const lamps = new SolidBuilder().cylinder(0.055, 0.055, 0.02, [0, 0.44, 0.625], "#fff3d8", 12, [Math.PI / 2, 0, 0]);
  const tails = new SolidBuilder().box([0.07, 0.05, 0.02], [-0.24, 0.36, -0.64], "#ff2a18").box([0.07, 0.05, 0.02], [0.24, 0.36, -0.64], "#ff2a18");
  return { body: b.build(), lamps: lamps.build(), tails: tails.build() };
}

function busGeometry(): { body: THREE.BufferGeometry; lamps: THREE.BufferGeometry; tails: THREE.BufferGeometry; windows: THREE.BufferGeometry } {
  const b = new SolidBuilder();
  b.box([0.98, 0.62, 3.84], [0, 0.52, 0], "#8a2f26");
  b.box([0.985, 0.08, 3.845], [0, 0.6, 0], "#cfc6b0");
  b.box([0.94, 0.5, 3.8], [0, 1.06, 0], "#3a2422");
  b.box([0.98, 0.07, 3.86], [0, 1.33, 0], "#a8443a");
  b.box([0.6, 0.12, 1.4], [0, 1.42, -0.5], "#6d6a66");
  for (const z of [-1.35, 1.25]) {
    for (const x of [-0.45, 0.45]) b.cylinder(0.2, 0.2, 0.12, [x, 0.2, z], "#0f1113", 14, [0, 0, Math.PI / 2]);
  }
  b.box([0.96, 0.06, 0.1], [0, 0.26, 1.94], "#2b2e31");
  const w = new SolidBuilder();
  for (let i = 0; i < 7; i += 1) {
    for (const x of [-0.476, 0.476]) w.box([0.012, 0.32, 0.4], [x, 1.08, -1.6 + i * 0.5], i % 3 === 1 ? "#ffcf8d" : "#ffe0ad");
  }
  w.box([0.8, 0.4, 0.012], [0, 1.05, 1.906], "#c8dbe6");
  const lamps = new SolidBuilder().cylinder(0.075, 0.075, 0.02, [-0.34, 0.44, 1.93], "#fff3d8", 12, [Math.PI / 2, 0, 0]).cylinder(0.075, 0.075, 0.02, [0.34, 0.44, 1.93], "#fff3d8", 12, [Math.PI / 2, 0, 0]);
  const tails = new SolidBuilder().box([0.12, 0.09, 0.02], [-0.38, 0.5, -1.93], "#ff2a18").box([0.12, 0.09, 0.02], [0.38, 0.5, -1.93], "#ff2a18");
  return { body: b.build(), lamps: lamps.build(), tails: tails.build(), windows: w.build() };
}

const BEAM = {
  vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `varying vec2 vUv; uniform vec3 uColor; uniform float uPower;
    void main() {
      float ahead = clamp(vUv.y, 0.0, 1.0);
      float wide = abs(vUv.x - 0.5) * 2.0;
      float edge = smoothstep(1.0, 0.1, wide / mix(0.28, 1.0, ahead));
      float a = edge * pow(1.0 - ahead, 1.7) * smoothstep(0.0, 0.05, ahead);
      gl_FragColor = vec4(uColor * a * uPower, 1.0);
    }`,
};

export class VehicleFleet {
  readonly group = new THREE.Group();
  private bodies: Array<{ root: THREE.Group; tilt: THREE.Group; tails: THREE.MeshBasicMaterial; pitch: number; last: number }> = [];

  constructor(vehicles: Vehicle[]) {
    const auto = autoGeometry();
    const bus = busGeometry();
    const paint = solidMaterial(0.32, 0.35);
    const lampMat = new THREE.MeshBasicMaterial({ color: new THREE.Color("#fff0cf").multiplyScalar(4.5) });
    const windowMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(1.15, 1.05, 0.9) });
    const beamGeometry = new THREE.PlaneGeometry(1.7, 3.4);
    beamGeometry.rotateX(-Math.PI / 2);
    beamGeometry.rotateY(Math.PI);
    beamGeometry.translate(0, 0.03, 1.7);
    const beamMat = new THREE.ShaderMaterial({
      ...BEAM,
      uniforms: { uColor: { value: new THREE.Color("#ffdca6") }, uPower: { value: 0.42 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    for (const v of vehicles) {
      const set = v.kind === "bus" ? bus : auto;
      const root = new THREE.Group();
      const tilt = new THREE.Group();
      const body = new THREE.Mesh(set.body, paint);
      body.castShadow = true;
      body.receiveShadow = true;
      const tails = new THREE.MeshBasicMaterial({ color: "#ff2a18" });
      tilt.add(body, new THREE.Mesh(set.lamps, lampMat), new THREE.Mesh(set.tails, tails));
      if (v.kind === "bus") tilt.add(new THREE.Mesh(bus.windows, windowMat));
      const beam = new THREE.Mesh(beamGeometry, beamMat);
      beam.position.z = v.length / 2 - 0.1;
      beam.renderOrder = 3;
      root.add(tilt, beam);
      root.rotation.y = v.axis === "h" ? (v.dir > 0 ? Math.PI / 2 : -Math.PI / 2) : v.dir > 0 ? 0 : Math.PI;
      this.group.add(root);
      this.bodies.push({ root, tilt, tails, pitch: 0, last: v.speed });
    }
  }

  update(vehicles: Vehicle[], time: number, dt: number): void {
    vehicles.forEach((v, i) => {
      const b = this.bodies[i];
      b.root.position.set(v.x, 0, v.y);
      const accel = (v.speed - b.last) / Math.max(dt, 0.001);
      b.last = v.speed;
      // Weight shifts forward under braking and back when pulling away.
      const want = Math.max(-0.05, Math.min(0.07, -accel * 0.008));
      b.pitch += (want - b.pitch) * (1 - Math.exp(-8 * dt));
      b.tilt.rotation.x = b.pitch;
      b.tilt.position.y = Math.sin(time * 21 + i * 1.7) * 0.004 * Math.min(1, v.speed);
      b.tails.color.set("#ff2a18").multiplyScalar(v.braking || v.speed < 0.2 ? 4.2 : 1.1);
    });
  }
}

export class DogModel {
  readonly group = new THREE.Group();
  private tail: THREE.Mesh;
  private legs: THREE.Mesh[] = [];
  private head: THREE.Mesh;
  private yaw = 0;

  constructor() {
    const mat = rimLit(solidMaterial(0.85, 0), "#c9a07a", 0.35);
    const coat = "#9b7048";
    const body = new THREE.Mesh(new SolidBuilder().capsule(0.085, 0.24, [0, 0.24, 0], coat, [Math.PI / 2, 0, 0]).build(), mat);
    this.head = new THREE.Mesh(
      new SolidBuilder().sphere(0.08, [0, 0, 0], coat, [1, 0.95, 1.1]).box([0.055, 0.05, 0.1], [0, -0.02, 0.1], "#7d5836").cone(0.03, 0.07, [-0.045, 0.08, -0.01], "#6b4a2c", 6).cone(0.03, 0.07, [0.045, 0.08, -0.01], "#6b4a2c", 6).build(),
      mat,
    );
    this.head.position.set(0, 0.36, 0.23);
    this.tail = new THREE.Mesh(new SolidBuilder().capsule(0.02, 0.16, [0, 0.08, 0], coat).build(), mat);
    this.tail.position.set(0, 0.3, -0.19);
    this.group.add(body, this.head, this.tail);
    for (const [x, z] of [[-0.05, 0.13], [0.05, 0.13], [-0.05, -0.13], [0.05, -0.13]]) {
      const leg = new THREE.Mesh(new SolidBuilder().capsule(0.022, 0.15, [0, -0.09, 0], coat).build(), mat);
      leg.position.set(x, 0.2, z);
      this.legs.push(leg);
      this.group.add(leg);
    }
    this.group.traverse((n) => {
      n.castShadow = true;
    });
  }

  update(dog: AlleyDog, time: number, dt: number): void {
    this.group.position.set(dog.x, 0, dog.y);
    const speed = Math.hypot(dog.vx, dog.vy);
    if (speed > 0.2) {
      let turn = Math.atan2(dog.vx, dog.vy) - this.yaw;
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      this.yaw += turn * (1 - Math.exp(-10 * dt));
    }
    this.group.rotation.y = this.yaw;
    const gait = Math.min(1, speed / 3);
    this.legs.forEach((leg, i) => {
      leg.rotation.x = Math.sin(time * 16 + (i === 0 || i === 3 ? 0 : Math.PI)) * 0.75 * gait;
    });
    this.tail.rotation.set(-0.7, 0, Math.sin(dog.wag) * 0.6);
    this.head.rotation.x = Math.sin(time * 2.2) * 0.06 - gait * 0.1;
  }
}

export class PropField {
  readonly group = new THREE.Group();
  private meshes = new Map<PropKind, { mesh: THREE.InstancedMesh; items: PropBody[]; height: number }>();
  private dummy = new THREE.Object3D();
  private spin = new THREE.Quaternion();
  private lean = new THREE.Quaternion();
  private axis = new THREE.Vector3();
  private up = new THREE.Vector3(0, 1, 0);

  constructor(props: PropBody[]) {
    const shapes: Record<PropKind, () => { g: THREE.BufferGeometry; height: number }> = {
      cone: () => ({ g: new SolidBuilder().cone(0.12, 0.36, [0, 0.2, 0], "#d4552b", 14).box([0.28, 0.03, 0.28], [0, 0.015, 0], "#b34420").cylinder(0.062, 0.078, 0.07, [0, 0.22, 0], "#e8e4da", 14).build(), height: 0.36 }),
      crate: () => {
        const b = new SolidBuilder().box([0.4, 0.3, 0.34], [0, 0.15, 0], "#7b5a38");
        for (const y of [0.05, 0.15, 0.25]) b.box([0.42, 0.055, 0.36], [0, y, 0], "#96714a");
        return { g: b.build(), height: 0.3 };
      },
      stool: () => {
        const b = new SolidBuilder().cylinder(0.14, 0.15, 0.04, [0, 0.29, 0], "#a63a2c", 14);
        for (const [x, z] of [[-0.09, -0.09], [0.09, -0.09], [-0.09, 0.09], [0.09, 0.09]]) b.cylinder(0.018, 0.024, 0.28, [x, 0.14, z], "#8f3024", 6);
        return { g: b.build(), height: 0.31 };
      },
      drum: () => ({ g: new SolidBuilder().cylinder(0.19, 0.19, 0.5, [0, 0.25, 0], "#3d6079", 18).torus(0.192, 0.014, [0, 0.17, 0], "#2c475a", [Math.PI / 2, 0, 0]).torus(0.192, 0.014, [0, 0.34, 0], "#2c475a", [Math.PI / 2, 0, 0]).build(), height: 0.5 }),
      carton: () => ({ g: new SolidBuilder().box([0.34, 0.26, 0.28], [0, 0.13, 0], "#a88257").box([0.345, 0.01, 0.06], [0, 0.262, 0], "#cbb28a").build(), height: 0.26 }),
    };
    const material = solidMaterial(0.68, 0.05);
    for (const kind of Object.keys(shapes) as PropKind[]) {
      const items = props.filter((p) => p.kind === kind);
      if (items.length === 0) continue;
      const { g, height } = shapes[kind]();
      const mesh = new THREE.InstancedMesh(g, material, items.length);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      this.meshes.set(kind, { mesh, items, height });
      this.group.add(mesh);
    }
  }

  update(): void {
    for (const { mesh, items, height } of this.meshes.values()) {
      items.forEach((p, i) => {
        this.axis.set(p.fallY, 0, -p.fallX).normalize();
        this.lean.setFromAxisAngle(this.axis, p.tilt);
        this.spin.setFromAxisAngle(this.up, p.angle);
        this.dummy.quaternion.copy(this.lean).multiply(this.spin);
        // Pivot about the bottom edge so a falling prop stays on the ground.
        const lift = Math.sin(p.tilt) * p.radius;
        this.dummy.position.set(p.x - p.fallX * Math.sin(p.tilt) * height * 0.35, lift, p.y - p.fallY * Math.sin(p.tilt) * height * 0.35);
        this.dummy.updateMatrix();
        mesh.setMatrixAt(i, this.dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
}

type Walker = { x: number; y: number; tx: number; ty: number; speed: number; phase: number; yaw: number; pause: number };

/** People going home under umbrellas. They step around the player and never block a door. */
export class Crowd {
  readonly group = new THREE.Group();
  private walkers: Walker[] = [];
  private bodies: THREE.InstancedMesh;
  private legs: THREE.InstancedMesh;
  private umbrellas: THREE.InstancedMesh;
  private dummy = new THREE.Object3D();
  private rng: () => number;

  constructor(private map: CityMap, seed: number, count = 30) {
    this.rng = mulberry32(seed ^ 0x77e31a);
    const material = solidMaterial(0.8, 0);
    material.color.set("#ffffff");
    const body = new SolidBuilder().capsule(0.115, 0.24, [0, 0.56, 0], "#ffffff").sphere(0.095, [0, 0.86, 0], "#6f4a33").sphere(0.1, [0, 0.885, -0.015], "#17120f").build();
    const leg = new SolidBuilder().capsule(0.045, 0.26, [0, -0.17, 0], "#272c33").build();
    const canopy = new SolidBuilder().cone(0.4, 0.17, [0, 1.22, 0.04], "#ffffff", 8).cylinder(0.01, 0.01, 0.5, [0, 0.98, 0.04], "#3a3a3a", 5).build();
    this.bodies = new THREE.InstancedMesh(body, material, count);
    this.legs = new THREE.InstancedMesh(leg, material, count * 2);
    this.umbrellas = new THREE.InstancedMesh(canopy, solidMaterial(0.45, 0.1), count);
    const coats = ["#6d4a4a", "#3f5a6b", "#4d6650", "#6a5a78", "#7c6a52", "#525a63"];
    const brollies = ["#2a3138", "#5a2e35", "#2f4a5c", "#3b5542", "#4b3d5c"];
    for (let i = 0; i < count; i += 1) {
      const p = this.spot();
      const q = this.near(p.x, p.y);
      this.walkers.push({ x: p.x, y: p.y, tx: q.x, ty: q.y, speed: 0.8 + this.rng() * 0.6, phase: this.rng() * 9, yaw: 0, pause: 0 });
      this.bodies.setColorAt(i, new THREE.Color(coats[i % coats.length]));
      this.umbrellas.setColorAt(i, new THREE.Color(brollies[i % brollies.length]));
    }
    for (const m of [this.bodies, this.legs, this.umbrellas]) {
      m.castShadow = true;
      m.frustumCulled = false;
      this.group.add(m);
    }
  }

  private free(x: number, y: number): boolean {
    const t = getTile(this.map, Math.floor(x), Math.floor(y));
    return t === "sidewalk" && this.map.places.every((p) => p.id === "bus_stop" || Math.hypot(p.doorX + 0.5 - x, p.doorY + 0.5 - y) > 1.7);
  }

  private spot(): { x: number; y: number } {
    for (let i = 0; i < 200; i += 1) {
      const x = 1 + this.rng() * (this.map.cols - 2);
      const y = 1 + this.rng() * (this.map.rows - 2);
      if (this.free(x, y)) return { x, y };
    }
    return { x: 10, y: 10 };
  }

  private near(x: number, y: number): { x: number; y: number } {
    for (let i = 0; i < 24; i += 1) {
      const a = this.rng() * Math.PI * 2;
      const r = 1.5 + this.rng() * 5;
      const nx = x + Math.cos(a) * r;
      const ny = y + Math.sin(a) * r * 0.6;
      let ok = true;
      for (let k = 1; k <= 8 && ok; k += 1) ok = this.free(x + ((nx - x) * k) / 8, y + ((ny - y) * k) / 8);
      if (ok) return { x: nx, y: ny };
    }
    return { x, y };
  }

  update(player: PlayerState, time: number, dt: number): void {
    this.walkers.forEach((w, i) => {
      const dx = w.tx - w.x;
      const dy = w.ty - w.y;
      const d = Math.hypot(dx, dy);
      let moving = 0;
      if (w.pause > 0) w.pause -= dt;
      else if (d < 0.15) {
        const q = this.near(w.x, w.y);
        w.tx = q.x;
        w.ty = q.y;
        w.pause = this.rng() * 1.6;
      } else {
        moving = 1;
        w.x += (dx / d) * w.speed * dt;
        w.y += (dy / d) * w.speed * dt;
        let turn = Math.atan2(dx, dy) - w.yaw;
        turn = Math.atan2(Math.sin(turn), Math.cos(turn));
        w.yaw += turn * (1 - Math.exp(-6 * dt));
      }
      const px = w.x - player.x;
      const py = w.y - player.y;
      const pd = Math.hypot(px, py);
      if (pd < 0.6 && pd > 0.001) {
        const push = (0.6 - pd) * 5 * dt;
        const nx = w.x + (px / pd) * push;
        const ny = w.y + (py / pd) * push;
        if (getTile(this.map, Math.floor(nx), Math.floor(ny)) !== "building") {
          w.x = nx;
          w.y = ny;
        }
      }
      const step = time * 6.5 * w.speed + w.phase;
      this.dummy.rotation.set(0, w.yaw, 0);
      this.dummy.position.set(w.x, Math.abs(Math.sin(step)) * 0.025 * moving, w.y);
      this.dummy.updateMatrix();
      this.bodies.setMatrixAt(i, this.dummy.matrix);
      this.umbrellas.setMatrixAt(i, this.dummy.matrix);
      for (let k = 0; k < 2; k += 1) {
        const s = k === 0 ? 1 : -1;
        this.dummy.position.set(w.x + Math.cos(w.yaw) * 0.055 * s, 0.4, w.y - Math.sin(w.yaw) * 0.055 * s);
        this.dummy.rotation.set(Math.sin(step) * 0.5 * s * moving, w.yaw, 0, "YXZ");
        this.dummy.updateMatrix();
        this.legs.setMatrixAt(i * 2 + k, this.dummy.matrix);
      }
      this.dummy.rotation.order = "XYZ";
    });
    this.bodies.instanceMatrix.needsUpdate = true;
    this.umbrellas.instanceMatrix.needsUpdate = true;
    this.legs.instanceMatrix.needsUpdate = true;
  }
}
