import * as THREE from "three";
import type { CityMap } from "../city/map";
import type { MoveId, PlaceId, Run } from "../rules/types";
import { SolidBuilder, solidMaterial } from "./kit";
import type { PlaceVisual } from "./city";

export const HUB = new THREE.Vector3(24, 5.6, -0.6);

export function moveTargets(move: MoveId): PlaceId[] {
  switch (move) {
    case "take_email":
      return ["cyber_cafe"];
    case "take_chat":
    case "ask_family":
      return ["home"];
    case "reset_upi":
      return ["sim_shop", "bank"];
    case "send_money":
    case "shop_card":
      return ["bank"];
    case "move_sim":
      return ["sim_shop"];
    case "read_messages":
    case "guess_pin":
    case "go_dark":
    case "come_online":
      return ["tea_stall"];
  }
}

export function placeThreat(run: Run): Partial<Record<PlaceId, number>> {
  const out: Partial<Record<PlaceId, number>> = {};
  for (const [move, p] of Object.entries(run.moveProbabilities)) {
    if (!p) continue;
    const targets = moveTargets(move as MoveId);
    for (const t of targets) out[t] = Math.min(1, (out[t] ?? 0) + p / targets.length);
  }
  return out;
}

export function routeCut(run: Run, id: PlaceId): boolean {
  if (id === "sim_shop") return run.sim === "blocked";
  if (id === "bank") return run.bankFrozen;
  if (id === "tea_stall") return run.phoneLocked;
  if (id === "cyber_cafe") return run.email === "safe";
  if (id === "home") return run.familyWarned;
  return false;
}

const SHADER = {
  vertexShader: `
    uniform float uRadius;
    uniform float uTime;
    uniform float uSway;
    uniform float uSlack;
    varying float vT;
    varying float vFacing;
    void main() {
      vT = uv.x;
      vec3 p = position + normal * (uRadius - 0.02);
      float slack = sin(uv.x * 3.14159) * uSlack;
      p.x += sin(uTime * 1.3 + uSway) * 0.05 * slack;
      p.z += cos(uTime * 1.05 + uSway * 1.7) * 0.05 * slack;
      vec4 view = modelViewMatrix * vec4(p, 1.0);
      vFacing = abs(dot(normalize(normalMatrix * normal), normalize(-view.xyz)));
      gl_Position = projectionMatrix * view;
    }`,
  fragmentShader: `
    uniform float uTime;
    uniform float uHeat;
    uniform float uHead;
    uniform float uCut;
    uniform float uLength;
    uniform vec3 uIdle;
    uniform vec3 uHot;
    varying float vT;
    varying float vFacing;
    void main() {
      float along = vT * uLength;
      float dash = smoothstep(0.35, 0.65, fract(along * 0.9 - uTime * 3.2));
      float reached = uHead < 0.0 ? 1.0 : smoothstep(uHead + 0.015, uHead - 0.015, vT);
      float tip = uHead < 0.0 ? 0.0 : exp(-pow((vT - uHead) * uLength * 1.6, 2.0));
      float core = 0.45 + 0.55 * vFacing;
      vec3 hot = uHot * (0.35 + dash * 1.5) * reached * uHeat * core + uHot * tip * 5.0 * step(0.01, uHeat);
      vec3 base = mix(uIdle, uIdle * 0.18, uCut) * core;
      gl_FragColor = vec4(base + hot, 1.0);
    }`,
};

type Line = {
  id: PlaceId;
  curve: THREE.CatmullRomCurve3;
  length: number;
  sway: number;
  uniforms: Record<string, THREE.IUniform>;
  heat: number;
};

export class CableNetwork {
  readonly group = new THREE.Group();
  readonly head = new THREE.Vector3(0, -50, 0);
  headLevel = 0;
  private lines: Line[] = [];
  private sparks: THREE.Points;
  private sparkState: Array<{ v: THREE.Vector3; life: number }> = [];
  private sparkPosition: THREE.BufferAttribute;
  private sparkLife: THREE.BufferAttribute;
  private nextSpark = 0;
  private beacon: THREE.MeshBasicMaterial;

  constructor(map: CityMap, places: Map<PlaceId, PlaceVisual>, private still: boolean) {
    for (const p of map.places) {
      if (p.id === "bus_stop" || p.id === "veg_cart") continue;
      const end = places.get(p.id)!.top.clone();
      const points: THREE.Vector3[] = [];
      const span = end.distanceTo(HUB);
      for (let i = 0; i <= 30; i += 1) {
        const t = i / 30;
        const at = HUB.clone().lerp(end, t);
        at.y -= Math.sin(t * Math.PI) * Math.min(1.1, span * 0.045);
        points.push(at);
      }
      const curve = new THREE.CatmullRomCurve3(points);
      const uniforms = {
        uRadius: { value: 0.02 },
        uTime: { value: 0 },
        uSway: { value: p.tileX * 1.7 },
        uSlack: { value: this.still ? 0 : 1 },
        uHeat: { value: 0 },
        uHead: { value: -1 },
        uCut: { value: 0 },
        uLength: { value: span },
        uIdle: { value: new THREE.Color("#5f7f98").multiplyScalar(0.5) },
        uHot: { value: new THREE.Color("#f0563a").multiplyScalar(1.9) },
      };
      const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 110, 0.02, 7), new THREE.ShaderMaterial({ ...SHADER, uniforms }));
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.lines.push({ id: p.id, curve, length: span, sway: p.tileX * 1.7, uniforms, heat: 0 });
    }

    const mast = new SolidBuilder();
    for (const [x, z] of [[-0.45, -0.45], [0.45, -0.45], [-0.45, 0.45], [0.45, 0.45]]) {
      mast.cylinder(0.03, 0.05, 6.4, [HUB.x + x * 0.6, 3.2, HUB.z - 1 + z * 0.6], "#7b858e", 6, [z * 0.05, 0, -x * 0.05]);
    }
    for (let i = 0; i < 9; i += 1) {
      mast.box([0.6, 0.025, 0.025], [HUB.x, 0.5 + i * 0.68, HUB.z - 1.27], "#68727b", [0, 0, i % 2 ? 0.7 : -0.7]);
      mast.box([0.6, 0.025, 0.025], [HUB.x, 0.5 + i * 0.68, HUB.z - 0.73], "#68727b", [0, 0, i % 2 ? -0.7 : 0.7]);
    }
    for (let i = 0; i < 3; i += 1) mast.box([0.13, 0.7, 0.07], [HUB.x + (i - 1) * 0.42, 5.8, HUB.z - 0.65], "#c3c9ce");
    mast.cylinder(0.07, 0.07, 0.12, [HUB.x, HUB.y, HUB.z], "#23292f", 10);
    const tower = new THREE.Mesh(mast.build(), solidMaterial(0.45, 0.6));
    tower.castShadow = true;
    this.beacon = new THREE.MeshBasicMaterial({ color: "#ff2a18" });
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), this.beacon);
    lamp.position.set(HUB.x, 6.5, HUB.z - 1);
    this.group.add(tower, lamp);

    const count = 90;
    const geometry = new THREE.BufferGeometry();
    this.sparkPosition = new THREE.BufferAttribute(new Float32Array(count * 3).fill(-50), 3);
    this.sparkLife = new THREE.BufferAttribute(new Float32Array(count), 1);
    geometry.setAttribute("position", this.sparkPosition);
    geometry.setAttribute("aLife", this.sparkLife);
    for (let i = 0; i < count; i += 1) this.sparkState.push({ v: new THREE.Vector3(), life: 0 });
    this.sparks = new THREE.Points(
      geometry,
      new THREE.ShaderMaterial({
        vertexShader: `attribute float aLife; varying float vLife; void main() { vLife = aLife; vec4 v = modelViewMatrix * vec4(position, 1.0); gl_PointSize = (18.0 + 46.0 * aLife) / -v.z; gl_Position = projectionMatrix * v; }`,
        fragmentShader: `varying float vLife; void main() { float d = length(gl_PointCoord - 0.5); if (d > 0.5 || vLife <= 0.0) discard; gl_FragColor = vec4(vec3(6.0, 2.3, 0.7) * vLife * smoothstep(0.5, 0.0, d), 1.0); }`,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.sparks.frustumCulled = false;
    this.group.add(this.sparks);
  }

  pointOn(id: PlaceId, t: number, time: number): THREE.Vector3 | null {
    const line = this.lines.find((l) => l.id === id);
    if (!line) return null;
    const p = line.curve.getPointAt(Math.max(0, Math.min(1, t)));
    const slack = this.still ? 0 : Math.sin(t * Math.PI);
    p.x += Math.sin(time * 1.3 + line.sway) * 0.05 * slack;
    p.z += Math.cos(time * 1.05 + line.sway * 1.7) * 0.05 * slack;
    return p;
  }

  burst(at: THREE.Vector3, amount: number): void {
    for (let i = 0; i < amount; i += 1) {
      const k = this.nextSpark;
      this.nextSpark = (k + 1) % this.sparkState.length;
      this.sparkPosition.setXYZ(k, at.x, at.y, at.z);
      const a = Math.random() * Math.PI * 2;
      const s = 0.6 + Math.random() * 2.2;
      this.sparkState[k].v.set(Math.cos(a) * s, 0.6 + Math.random() * 2.2, Math.sin(a) * s);
      this.sparkState[k].life = 1;
    }
  }

  update(run: Run, intro: PlaceId | null, time: number, dt: number): void {
    const threat = placeThreat(run);
    const acting = run.thiefPhase === "acting" && run.activeMove ? new Set(moveTargets(run.activeMove)) : null;
    const rise = run.thiefPhase === "telegraph" ? Math.max(0.2, Math.min(1, 1 - run.telegraphRemaining / 2)) : 1;
    this.beacon.color.set("#ff2a18").multiplyScalar(Math.sin(time * 2.6) > 0.2 ? 4 : 0.25);

    let live = false;
    for (const line of this.lines) {
      const cut = routeCut(run, line.id);
      let heat = 0;
      let radius = 0.02;
      let head = -1;
      if (intro === line.id) {
        heat = 1.1;
        radius = 0.05;
      } else if (run.thiefPhase === "telegraph") {
        const p = threat[line.id] ?? 0;
        heat = p > 0.02 ? (0.22 + p * 1.25) * rise : 0;
        radius = 0.02 + p * 0.06 * rise;
      } else if (acting?.has(line.id)) {
        head = run.activeMoveTotal > 0 ? 1 - run.activeMoveRemaining / run.activeMoveTotal : 0;
        heat = 1.35;
        radius = 0.052;
        const at = this.pointOn(line.id, head, time);
        if (at) {
          this.head.copy(at);
          live = true;
          if (Math.random() < dt * 34) this.burst(at, 1);
        }
      }
      line.heat += (heat - line.heat) * (1 - Math.exp(-9 * dt));
      const u = line.uniforms;
      u.uHeat.value = line.heat;
      u.uRadius.value += (radius - u.uRadius.value) * (1 - Math.exp(-9 * dt));
      u.uHead.value = head;
      u.uCut.value = cut ? 1 : 0;
      u.uTime.value = time;
    }
    this.headLevel += ((live ? 1 : 0) - this.headLevel) * (1 - Math.exp(-8 * dt));

    this.sparkState.forEach((s, i) => {
      if (s.life <= 0) return;
      s.life = Math.max(0, s.life - dt * 1.7);
      s.v.y -= 7.5 * dt;
      let y = this.sparkPosition.getY(i) + s.v.y * dt;
      if (y < 0.03) {
        y = 0.03;
        s.v.y *= -0.35;
        s.v.x *= 0.6;
        s.v.z *= 0.6;
      }
      this.sparkPosition.setXYZ(i, this.sparkPosition.getX(i) + s.v.x * dt, s.life > 0 ? y : -50, this.sparkPosition.getZ(i) + s.v.z * dt);
      this.sparkLife.setX(i, s.life);
    });
    this.sparkPosition.needsUpdate = true;
    this.sparkLife.needsUpdate = true;
  }
}
