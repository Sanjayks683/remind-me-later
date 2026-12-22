import * as THREE from "three";
import type { CityMap } from "../city/map";
import { getTile } from "../city/map";
import { JUNCTIONS, type SignalState } from "../city/traffic";
import { mulberry32 } from "../rules/rng";
import type { PlaceDef } from "../rules/places";
import type { PlaceId } from "../rules/types";
import { interiorTexture, roofTexture, signTexture, streetFacade, upperFacade, type FacadeSet, type Interior } from "./facades";
import { MAX_BLOCKS, SolidBuilder, blockDissolvable, canvasTexture, dissolvable, solidMaterial, type BlockState } from "./kit";

export type Emitter = {
  position: THREE.Vector3;
  color: THREE.Color;
  strength: number;
  range: number;
  level: number;
  place: PlaceId | null;
  halo: number;
};

export type Occluder = {
  minX: number;
  maxX: number;
  minZ: number;
  height: number;
  fade: number;
  setFade: (value: number) => void;
  glow: number;
  setGlow: ((value: number) => void) | null;
};

export type PlaceVisual = {
  def: PlaceDef;
  emitter: Emitter;
  sign: THREE.MeshStandardMaterial | null;
  signOpen: THREE.Texture | null;
  signSafe: THREE.Texture | null;
  interior: THREE.MeshStandardMaterial | null;
  shutter: THREE.Mesh | null;
  shutterDown: number;
  power: number;
  top: THREE.Vector3;
  signAt: THREE.Vector3;
  signHalf: number;
};

export type CityVisual = {
  group: THREE.Group;
  emitters: Emitter[];
  lamps: Emitter[];
  occluders: Occluder[];
  places: Map<PlaceId, PlaceVisual>;
  setCounters: (amounts: readonly number[]) => void;
  setCounterFocus: (index: number | null) => void;
  setSignals: (state: SignalState) => void;
  amma: THREE.Group | null;
  steam: THREE.Vector3 | null;
};

const GROUND_FLOOR = 1.02;
const STOREY = 1.06;

class ShellBuilder {
  private faces = [0, 1, 2].map(() => ({ position: [] as number[], normal: [] as number[], uv: [] as number[], color: [] as number[], block: [] as number[] }));
  block = 0;

  private quad(slot: number, p: number[][], n: number[], uv: number[][], tint: THREE.Color): void {
    const f = this.faces[slot];
    for (const i of [0, 1, 2, 0, 2, 3]) {
      f.position.push(...p[i]);
      f.normal.push(...n);
      f.uv.push(...uv[i]);
      f.color.push(tint.r, tint.g, tint.b);
      f.block.push(this.block);
    }
  }

  add(x: number, z: number, w: number, d: number, storeys: number, tint: THREE.Color, shift: number): number {
    const top = GROUND_FLOOR + storeys * STOREY;
    const sides: Array<{ a: [number, number]; b: [number, number]; n: number[]; len: number }> = [
      { a: [x, z + d], b: [x + w, z + d], n: [0, 0, 1], len: w },
      { a: [x + w, z + d], b: [x + w, z], n: [1, 0, 0], len: d },
      { a: [x + w, z], b: [x, z], n: [0, 0, -1], len: w },
      { a: [x, z], b: [x, z + d], n: [-1, 0, 0], len: d },
    ];
    for (const s of sides) {
      const u0 = shift * 0.25;
      const u1 = u0 + Math.max(1, Math.round(s.len)) / 4;
      const wall = (y0: number, y1: number) => [
        [s.a[0], y0, s.a[1]],
        [s.b[0], y0, s.b[1]],
        [s.b[0], y1, s.b[1]],
        [s.a[0], y1, s.a[1]],
      ];
      this.quad(0, wall(0, GROUND_FLOOR), s.n, [[u0, 0], [u1, 0], [u1, 1], [u0, 1]], tint);
      const v1 = storeys / 3;
      if (storeys > 0) this.quad(1, wall(GROUND_FLOOR, top), s.n, [[u0, 0], [u1, 0], [u1, v1], [u0, v1]], tint);
    }
    this.quad(
      2,
      [[x, top, z + d], [x + w, top, z + d], [x + w, top, z], [x, top, z]],
      [0, 1, 0],
      [[0, 0], [w / 3, 0], [w / 3, d / 3], [0, d / 3]],
      new THREE.Color("#ffffff"),
    );
    return top;
  }

  build(materials: THREE.Material[]): THREE.Group {
    const group = new THREE.Group();
    this.faces.forEach((f, i) => {
      if (f.position.length === 0) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(f.position, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(f.normal, 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute(f.uv, 2));
      g.setAttribute("color", new THREE.Float32BufferAttribute(f.color, 3));
      g.setAttribute("aBlock", new THREE.Float32BufferAttribute(f.block, 1));
      const mesh = new THREE.Mesh(g, materials[i]);
      mesh.castShadow = i !== 0;
      mesh.receiveShadow = true;
      group.add(mesh);
    });
    return group;
  }
}

const PLASTER = ["#7fa39d", "#b98d7b", "#8d9fb5", "#b7a58c", "#a3799a", "#86a07c", "#b5b0a6", "#9a7f6d"];

function facadeMaterials(street: FacadeSet, upper: FacadeSet, roof: THREE.Texture, state: BlockState): THREE.Material[] {
  const make = (set: { map: THREE.Texture; glow?: THREE.Texture }, glow: number) => {
    const m = new THREE.MeshStandardMaterial({
      map: set.map,
      vertexColors: true,
      roughness: 0.86,
      emissive: set.glow ? "#ffffff" : "#000000",
      emissiveMap: set.glow ?? null,
      emissiveIntensity: glow,
    });
    return blockDissolvable(m, state);
  };
  return [make(street, 0.95), make(upper, 1.15), make({ map: roof }, 0)];
}

function roofClutter(b: SolidBuilder, x: number, z: number, w: number, d: number, top: number, rng: () => number): void {
  const t = 0.09;
  const rim = "#8f8980";
  b.box([w, 0.2, t], [x + w / 2, top + 0.1, z + t / 2], rim);
  b.box([w, 0.2, t], [x + w / 2, top + 0.1, z + d - t / 2], rim);
  b.box([t, 0.2, d], [x + t / 2, top + 0.1, z + d / 2], rim);
  b.box([t, 0.2, d], [x + w - t / 2, top + 0.1, z + d / 2], rim);
  const tanks = 1 + Math.floor(rng() * 2);
  for (let i = 0; i < tanks; i += 1) {
    const cx = x + 0.6 + rng() * Math.max(0.1, w - 1.2);
    const cz = z + 0.6 + rng() * Math.max(0.1, d - 1.2);
    b.cylinder(0.27, 0.27, 0.42, [cx, top + 0.33, cz], "#20242a", 14);
    b.cylinder(0.13, 0.25, 0.09, [cx, top + 0.58, cz], "#2a2f36", 14);
    b.box([0.5, 0.12, 0.5], [cx, top + 0.06, cz], "#77716a");
  }
  if (rng() < 0.6) {
    const cx = x + 0.5 + rng() * Math.max(0.1, w - 1);
    b.cylinder(0.015, 0.015, 0.6, [cx, top + 0.3, z + 0.5], "#9aa0a6", 6);
    b.cone(0.2, 0.09, [cx, top + 0.58, z + 0.54], "#b9bec4", 14, [Math.PI * 0.62, 0, 0]);
  }
  if (rng() < 0.5 && w > 3) {
    // Washing left out in the rain.
    const y = top + 0.52;
    b.cylinder(0.02, 0.02, 0.6, [x + 0.35, top + 0.3, z + d * 0.6], "#6d6a66", 6);
    b.cylinder(0.02, 0.02, 0.6, [x + w - 0.35, top + 0.3, z + d * 0.6], "#6d6a66", 6);
    const cloth = ["#a34d43", "#4f7f8d", "#d7cfbf", "#6b5a86", "#5e8a62"];
    for (let k = 0.6; k < w - 0.7; k += 0.42) {
      b.box([0.3, 0.3 + rng() * 0.14, 0.015], [x + k, y - 0.16, z + d * 0.6], cloth[Math.floor(rng() * cloth.length)], [rng() * 0.2 - 0.1, 0, 0]);
    }
  }
}

function shutterTexture(): THREE.CanvasTexture {
  return canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = "#4b5a66";
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 14) {
      ctx.fillStyle = "rgba(0,0,0,0.42)";
      ctx.fillRect(0, y, w, 4);
      ctx.fillStyle = "rgba(255,255,255,0.14)";
      ctx.fillRect(0, y + 4, w, 3);
    }
    ctx.fillStyle = "rgba(20,14,10,0.35)";
    for (let i = 0; i < 30; i += 1) ctx.fillRect(((i * 0.618) % 1) * w, ((i * 0.381) % 1) * h, 3 + (i % 9), 30);
  });
}

type ShopStyle = { interior: Interior; wall: string; trim: string; height: number; opening: [number, number]; light: string; strength: number };

const SHOPS: Partial<Record<PlaceId, ShopStyle>> = {
  tea_stall: { interior: "tea", wall: "#4f8480", trim: "#2f5754", height: 1.95, opening: [0.1, 0.9], light: "#ffb45e", strength: 11 },
  sim_shop: { interior: "sim", wall: "#a5675a", trim: "#6b3a33", height: 2.35, opening: [0.05, 0.95], light: "#ffc987", strength: 12 },
  bank: { interior: "bank", wall: "#a9adb0", trim: "#63707a", height: 2.95, opening: [0.12, 0.88], light: "#d3e6f2", strength: 8 },
  cyber_cafe: { interior: "cafe", wall: "#4d6787", trim: "#2b3d54", height: 2.45, opening: [0.08, 0.92], light: "#8fd0f2", strength: 11 },
  home: { interior: "home", wall: "#b5806a", trim: "#6e4435", height: 2.9, opening: [0.34, 0.66], light: "#ffc078", strength: 10 },
  helpline: { interior: "helpline", wall: "#c9a035", trim: "#1d1a16", height: 1.75, opening: [0.2, 0.8], light: "#ffd894", strength: 9 },
};

function buildAmma(): THREE.Group {
  const g = new THREE.Group();
  const b = new SolidBuilder();
  b.cylinder(0.12, 0.22, 0.56, [0, 0.28, 0], "#8f2f3c", 14);
  b.capsule(0.125, 0.18, [0, 0.62, 0], "#8f2f3c");
  b.box([0.06, 0.5, 0.05], [0.07, 0.56, 0.12], "#d9b45a", [0.08, 0, 0.42]);
  b.capsule(0.04, 0.2, [-0.17, 0.58, 0.03], "#2f6b52", [0, 0, -0.28]);
  b.capsule(0.04, 0.2, [0.17, 0.58, 0.03], "#2f6b52", [0, 0, 0.28]);
  b.sphere(0.036, [-0.2, 0.44, 0.06], "#a9714c");
  b.sphere(0.036, [0.2, 0.44, 0.06], "#a9714c");
  const body = new THREE.Mesh(b.build(), solidMaterial(0.8, 0));
  body.castShadow = true;
  const h = new SolidBuilder();
  h.sphere(0.115, [0, 0, 0], "#b07a53", [1, 1.12, 1], 18);
  h.sphere(0.124, [0, 0.03, -0.022], "#1b1512", [1, 1.02, 0.95], 16);
  h.sphere(0.062, [0, 0.0, -0.14], "#1b1512");
  h.sphere(0.014, [-0.042, 0.012, 0.106], "#15100d");
  h.sphere(0.014, [0.042, 0.012, 0.106], "#15100d");
  h.sphere(0.011, [0, 0.05, 0.112], "#8a1c12");
  h.sphere(0.017, [0, -0.018, 0.117], "#a87049");
  h.box([0.05, 0.011, 0.012], [0, -0.058, 0.104], "#7a3a30");
  const head = new THREE.Mesh(h.build(), solidMaterial(0.7, 0));
  head.position.y = 0.9;
  head.name = "head";
  g.add(body, head);
  return g;
}

export function createCity(map: CityMap, seed: number): CityVisual {
  const rng = mulberry32(seed ^ 0x1f123bb5);
  const group = new THREE.Group();
  const emitters: Emitter[] = [];
  const lamps: Emitter[] = [];
  const occluders: Occluder[] = [];
  const places = new Map<PlaceId, PlaceVisual>();
  const streets = [1, 2, 3].map(streetFacade);
  const uppers = [4, 5, 6].map(upperFacade);
  const roof = roofTexture();
  const shutterMap = shutterTexture();

  const tintFor = () => new THREE.Color(PLASTER[Math.floor(rng() * PLASTER.length)]);

  const state: BlockState = {
    fades: { value: new Float32Array(MAX_BLOCKS).fill(1) },
    glows: { value: new Float32Array(MAX_BLOCKS).fill(1) },
  };
  // Buildings share three meshes, one per facade style, so the whole district is a handful of draws.
  const shells = [0, 1, 2].map(() => new ShellBuilder());
  const clutter = new SolidBuilder();
  let index = 1;
  for (const block of map.decorBlocks) {
    const slot = index;
    index += 1;
    const inset = 0.04;
    const x = block.x + inset;
    const z = block.y + inset;
    const w = block.w - inset * 2;
    const d = block.h - inset * 2;
    // Keep the building across the street from a shop low, so it never hides the person at the door.
    const facesDoor = map.places.some((p) => p.doorX > block.x - 2 && p.doorX < block.x + block.w + 1 && block.y > p.doorY && block.y - p.doorY < 6);
    const storeys = block.y > 22 || facesDoor ? 1 : 1 + Math.floor(rng() * 2.4);
    const variant = Math.floor(rng() * 3);
    const shell = shells[variant];
    shell.block = slot;
    const top = shell.add(x, z, w, d, storeys, tintFor(), Math.floor(rng() * 4));
    clutter.block = slot;
    roofClutter(clutter, x, z, w, d, top, rng);
    // Cloth shade over the shopfront, short enough to never hide someone standing below it.
    if (rng() < 0.7) {
      const c = ["#7a3b35", "#3c5d6b", "#4a6b4f", "#5d5470"][Math.floor(rng() * 4)];
      clutter.box([w * 0.94, 0.03, 0.5], [x + w / 2, 1.02, z + d + 0.2], c, [0.42, 0, 0]);
    }
    occluders.push({
      minX: block.x,
      maxX: block.x + block.w,
      minZ: block.y,
      height: top + 0.4,
      fade: 1,
      setFade: (v) => (state.fades.value[slot] = v),
      glow: 1,
      setGlow: (v) => (state.glows.value[slot] = v),
    });
  }

  // Skyline beyond the playable streets, so the city never ends in a void.
  const ring = shells[1];
  ring.block = 0;
  clutter.block = 0;
  const outer = (x: number, z: number, w: number, d: number, storeys: number) => {
    const top = ring.add(x, z, w, d, storeys, tintFor(), Math.floor(rng() * 4));
    roofClutter(clutter, x, z, w, d, top, rng);
  };
  for (let x = -14; x < map.cols + 12; ) {
    const w = 3 + Math.floor(rng() * 3);
    outer(x, -5.4, w - 0.15, 4.4, 1 + Math.floor(rng() * 3));
    outer(x, -11.2, w - 0.15, 4.6, 2 + Math.floor(rng() * 3));
    outer(x, map.rows + 1.4, w - 0.15, 4, 0);
    x += w;
  }
  for (let z = -1; z < map.rows + 1; ) {
    const d = 3 + Math.floor(rng() * 3);
    outer(-6, z, 4.6, d - 0.15, 1 + Math.floor(rng() * 2));
    outer(map.cols + 1.2, z, 4.6, d - 0.15, 1 + Math.floor(rng() * 2));
    outer(-12, z, 4.6, d - 0.15, 2);
    outer(map.cols + 6.6, z, 4.6, d - 0.15, 2);
    z += d;
  }
  shells.forEach((shell, i) => group.add(shell.build(facadeMaterials(streets[i], uppers[(i + 1) % 3], roof, state))));
  const clutterMesh = new THREE.Mesh(clutter.build(), blockDissolvable(solidMaterial(0.8), state));
  clutterMesh.castShadow = true;
  clutterMesh.receiveShadow = true;
  group.add(clutterMesh);

  const counterMaterials: THREE.MeshStandardMaterial[] = [];
  const pads: THREE.MeshBasicMaterial[] = [];
  let amma: THREE.Group | null = null;
  let steam: THREE.Vector3 | null = null;

  for (const def of map.places) {
    const x = def.tileX;
    const z = def.tileY;
    const w = def.width;
    const d = def.height;
    const front = z + d;
    const cx = x + w / 2;
    const fade = { value: 1 };
    const solid = new SolidBuilder();
    const emitter: Emitter = {
      position: new THREE.Vector3(cx, 0.9, front + 0.3),
      color: new THREE.Color("#ffc27a"),
      strength: 14,
      range: 6.5,
      level: 1,
      place: def.id,
      halo: 0,
    };
    const visual: PlaceVisual = {
      def,
      emitter,
      sign: null,
      signOpen: null,
      signSafe: null,
      interior: null,
      shutter: null,
      shutterDown: 0,
      power: 1,
      top: new THREE.Vector3(cx, 2, z + d * 0.5),
      signAt: new THREE.Vector3(cx, 1.5, front),
      signHalf: w / 2,
    };
    places.set(def.id, visual);

    if (def.id === "bus_stop") {
      for (const px of [x + 0.2, x + w - 0.2]) {
        solid.box([0.08, 1.4, 0.08], [px, 0.7, z + 0.2], "#7c8791");
        solid.box([0.08, 1.4, 0.08], [px, 0.7, z + 1.3], "#7c8791");
      }
      solid.box([w, 0.07, 1.6], [cx, 1.42, z + 0.75], "#3c5566", [0.05, 0, 0]);
      solid.box([w - 0.8, 0.06, 0.3], [cx, 0.36, z + 0.5], "#8b6b4b");
      solid.box([0.06, 0.34, 0.24], [x + 0.7, 0.17, z + 0.5], "#5c666e");
      solid.box([0.06, 0.34, 0.24], [x + w - 0.7, 0.17, z + 0.5], "#5c666e");
      emitter.position.set(cx, 1.25, z + 0.9);
      emitter.color.set("#d8e9f4");
      emitter.strength = 8;
      emitter.range = 5;
      emitters.push(emitter);
      occluders.push({ minX: x, maxX: x + w, minZ: z, height: 1.6, fade: 1, setFade: (v) => (fade.value = v), glow: 1, setGlow: null });
    } else if (def.id === "veg_cart") {
      const y = 0.52;
      solid.box([w - 0.5, 0.07, d - 0.75], [cx, y, z + d / 2], "#7a5636");
      solid.box([w - 0.4, 0.14, 0.05], [cx, y + 0.06, z + 0.36], "#5d3f27");
      solid.box([w - 0.4, 0.14, 0.05], [cx, y + 0.06, front - 0.36], "#5d3f27");
      for (const px of [x + 0.55, x + w - 0.55]) {
        for (const pz of [z + 0.5, front - 0.5]) {
          solid.torus(0.24, 0.035, [px, 0.26, pz], "#2a2622");
          solid.cylinder(0.03, 0.03, 0.5, [px, 0.26, pz], "#4a4038", 6, [0, 0, 0.8]);
          solid.cylinder(0.03, 0.03, 0.5, [px, 0.26, pz], "#4a4038", 6, [0, 0, -0.8]);
        }
      }
      const heap = (hx: number, hz: number, colors: string[], n: number, r: number, scale: [number, number, number]) => {
        for (let i = 0; i < n; i += 1) {
          const a = i * 2.399;
          const q = Math.sqrt(i / n);
          solid.sphere(r * (0.8 + rng() * 0.4), [hx + Math.cos(a) * q * 0.3, y + 0.09 + (1 - q) * 0.17, hz + Math.sin(a) * q * 0.3], colors[i % colors.length], scale, 8);
        }
      };
      heap(x + 0.75, z + d / 2, ["#2f7a45", "#3c8d52", "#266a3b"], 26, 0.075, [1.7, 0.5, 0.8]);
      heap(cx, z + d / 2, ["#7dbb5b", "#93cc6e", "#68a84c"], 24, 0.085, [1, 1, 1]);
      heap(x + w - 0.75, z + d / 2, ["#2c8f6a", "#1f7a59", "#39a57c"], 26, 0.05, [0.7, 0.7, 2.3]);
      for (const px of [x + 0.4, x + w - 0.4]) solid.cylinder(0.025, 0.025, 1.0, [px, 1.0, z + 0.4], "#8c6a48", 6);
      solid.box([w - 0.2, 0.03, 1.05], [cx, 1.5, z + 0.6], "#7a3b35", [-0.16, 0, 0]);
      solid.sphere(0.06, [cx, 1.28, z + 0.75], "#fff0c8");
      emitter.position.set(cx, 1.22, z + d * 0.72);
      emitter.color.set("#ffd9a0");
      emitter.strength = 11;
      emitter.halo = 1;
      visual.top.set(cx, 1.55, z + d / 2);
      emitters.push(emitter);
    } else {
      const style = SHOPS[def.id]!;
      const H = style.height;
      const open0 = x + w * style.opening[0];
      const open1 = x + w * style.opening[1];
      const openW = open1 - open0;
      const lintel = def.id === "home" ? 1.16 : 1.12;
      const recess = 0.62;
      solid.box([w - 0.08, H, d - recess], [cx, H / 2, z + (d - recess) / 2], style.wall);
      solid.box([w - 0.08, H - lintel, recess], [cx, lintel + (H - lintel) / 2, front - recess / 2], style.wall);
      solid.box([open0 - x, lintel, recess], [x + (open0 - x) / 2 + 0.02, lintel / 2, front - recess / 2], style.trim);
      solid.box([x + w - open1, lintel, recess], [open1 + (x + w - open1) / 2 - 0.02, lintel / 2, front - recess / 2], style.trim);
      solid.box([w, 0.07, 0.1], [cx, H - 0.02, front - 0.02], style.trim);
      roofClutter(solid, x + 0.04, z, w - 0.08, d, H, rng);
      emitter.color.set(style.light);
      emitter.strength = style.strength;

      const inside = new THREE.MeshStandardMaterial({ map: interiorTexture(style.interior), roughness: 0.8, emissive: "#ffffff", emissiveIntensity: 1 });
      inside.emissiveMap = inside.map;
      const back = new THREE.Mesh(new THREE.PlaneGeometry(openW, lintel), dissolvable(inside, fade));
      back.position.set((open0 + open1) / 2, lintel / 2, front - recess + 0.012);
      group.add(back);
      visual.interior = inside;

      const roller = new THREE.Mesh(
        new THREE.PlaneGeometry(openW, lintel),
        dissolvable(new THREE.MeshStandardMaterial({ map: shutterMap, roughness: 0.55, metalness: 0.45, side: THREE.DoubleSide }), fade),
      );
      roller.geometry.translate(0, -lintel / 2, 0);
      roller.position.set((open0 + open1) / 2, lintel, front - 0.05);
      roller.scale.y = 0.03;
      roller.castShadow = true;
      group.add(roller);
      visual.shutter = roller;

      const signW = Math.min(w * 0.94, def.id === "home" ? 1.25 : w * 0.94);
      const signH = signW * (208 / 768) * (def.id === "home" ? 1 : 0.82);
      visual.signOpen = signTexture(def.signLabel, "open");
      visual.signSafe = signTexture(def.signLabel, "safe");
      const paint = new THREE.MeshStandardMaterial({
        map: visual.signOpen,
        emissive: "#ffffff",
        emissiveMap: visual.signOpen,
        emissiveIntensity: 1,
        roughness: 0.95,
      });
      visual.sign = paint;
      visual.signAt.set(cx, 0, front + 0.14);
      visual.signHalf = signW / 2;
      const edge = dissolvable(new THREE.MeshStandardMaterial({ color: "#3a2f1d", roughness: 0.7 }), fade);
      const board = new THREE.Mesh(new THREE.BoxGeometry(signW, signH, 0.07), edge);
      const face = new THREE.Mesh(new THREE.PlaneGeometry(signW, signH), dissolvable(paint, fade));
      face.position.z = 0.037;
      board.add(face);
      const signY = def.id === "home" ? 1.92 : lintel + signH / 2 + 0.1;
      visual.signAt.y = signY;
      board.position.set(cx, signY, front + 0.1);
      board.rotation.set(-0.16, 0, (((def.tileX % 3) - 1) * 0.7 * Math.PI) / 180);
      board.castShadow = true;
      group.add(board);
      // Little brass lamps leaning over the board.
      if (def.id !== "home") {
        for (let i = 0; i < 3; i += 1) {
          const lx = cx + (i - 1) * signW * 0.32;
          solid.cylinder(0.012, 0.012, 0.34, [lx, signY + signH / 2 + 0.08, front + 0.24], "#8d7442", 5, [1.15, 0, 0]);
          solid.cone(0.06, 0.09, [lx, signY + signH / 2 + 0.12, front + 0.4], "#b08d47", 10, [0.35, 0, 0]);
        }
      }

      if (def.id === "tea_stall") {
        solid.box([openW, 0.5, 0.34], [(open0 + open1) / 2, 0.25, front - 0.24], "#6b4a30");
        solid.box([openW + 0.06, 0.05, 0.42], [(open0 + open1) / 2, 0.52, front - 0.22], "#9a7148");
        const kx = open0 + 0.55;
        solid.box([0.42, 0.1, 0.32], [kx, 0.6, front - 0.24], "#2b2f33");
        solid.sphere(0.15, [kx, 0.77, front - 0.24], "#c3c8cc", [1, 0.86, 1], 16);
        solid.cylinder(0.02, 0.035, 0.18, [kx + 0.18, 0.8, front - 0.22], "#c3c8cc", 8, [0, 0, -0.85]);
        solid.torus(0.1, 0.012, [kx, 0.9, front - 0.24], "#8f959a");
        for (let i = 0; i < 6; i += 1) solid.cylinder(0.035, 0.028, 0.085, [kx + 0.6 + i * 0.13, 0.59, front - 0.16 - (i % 2) * 0.11], "#b5713a", 10);
        for (let i = 0; i < 3; i += 1) solid.cylinder(0.085, 0.085, 0.2, [open1 - 0.3 - i * 0.21, 0.65, front - 0.3], ["#c89a5e", "#a8603c", "#d7c08a"][i], 14);
        // The borrowed phone, propped where you can reach it.
        solid.box([0.1, 0.17, 0.02], [open1 - 0.95, 0.63, front - 0.1], "#10151a", [-0.4, 0, 0]);
        steam = new THREE.Vector3(kx, 1.0, front - 0.24);
      } else if (def.id === "sim_shop") {
        solid.box([openW, 0.52, 0.3], [(open0 + open1) / 2, 0.26, front - 0.2], "#5b3830");
        for (let i = 0; i < 3; i += 1) {
          const bx = x + w * ((i + 0.5) / 3);
          const mat = new THREE.MeshStandardMaterial({ roughness: 0.6, emissive: "#ffffff", emissiveIntensity: 0.8 });
          counterMaterials.push(mat);
          const card = new THREE.Mesh(new THREE.PlaneGeometry(1.24, 0.44), dissolvable(mat, fade));
          card.position.set(bx, 0.34, front + 0.012);
          group.add(card);
          const pad = new THREE.MeshBasicMaterial({ color: "#f2b705", transparent: true, opacity: 0.08, depthWrite: false, blending: THREE.AdditiveBlending });
          pads.push(pad);
          const tile = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.25), pad);
          tile.rotation.x = -Math.PI / 2;
          tile.position.set(bx, 0.02, front + 0.78);
          tile.renderOrder = 2;
          group.add(tile);
          if (i > 0) solid.box([0.05, 0.62, 0.32], [x + (w * i) / 3, 0.31, front - 0.18], "#7c5148");
        }
      } else if (def.id === "bank") {
        for (const px of [x + 0.16, x + w - 0.16]) {
          solid.cylinder(0.1, 0.13, H - 0.25, [px, (H - 0.25) / 2, front + 0.08], "#c3c7c9", 12);
          solid.box([0.34, 0.1, 0.34], [px, H - 0.22, front + 0.08], "#c3c7c9");
        }
        solid.box([w, 0.1, 0.5], [cx, 0.05, front + 0.12], "#8b9196");
        solid.box([0.22, 0.34, 0.1], [open1 - 0.3, 0.72, front - 0.5], "#b3261e");
        solid.capsule(0.028, 0.14, [open1 - 0.3, 0.74, front - 0.43], "#1d1a16");
      } else if (def.id === "cyber_cafe") {
        solid.box([openW, 0.4, 0.26], [(open0 + open1) / 2, 0.2, front - 0.28], "#2c3a4a");
        for (let i = 0; i < 4; i += 1) {
          const px = open0 + (openW * (i + 0.5)) / 4;
          solid.box([0.3, 0.4, 0.05], [px, 0.42, front - 0.05], "#20262d", [0.12, 0, 0]);
        }
      } else if (def.id === "home") {
        solid.box([1.7, 0.06, 0.2], [cx, lintel + 0.05, front + 0.06], "#d0a98e");
        for (const px of [x + 0.75, x + w - 0.75]) {
          solid.box([0.72, 0.8, 0.05], [px, 1.95, front + 0.01], "#5a3a2e");
          solid.box([0.6, 0.68, 0.05], [px, 1.95, front + 0.03], "#ffcf8f");
          for (let k = -2; k <= 2; k += 1) solid.box([0.025, 0.68, 0.03], [px + k * 0.12, 1.95, front + 0.07], "#4a2f25");
        }
        for (const px of [x + 0.55, x + 1.0, x + w - 0.55, x + w - 1.0]) {
          solid.cylinder(0.12, 0.09, 0.2, [px, 0.1, front + 0.2], "#9c4f36", 10);
          for (let k = 0; k < 7; k += 1) solid.sphere(0.075, [px + Math.cos(k * 2.4) * 0.08, 0.28 + (k % 3) * 0.07, front + 0.2 + Math.sin(k * 2.4) * 0.08], k % 2 ? "#3b7a48" : "#2f6a3e", [1, 0.8, 1], 7);
        }
        amma = buildAmma();
        amma.position.set(cx - 0.3, 0, front + 0.02);
        group.add(amma);
      } else if (def.id === "helpline") {
        solid.box([w + 0.3, 0.09, d * 0.5 + 0.5], [cx, H + 0.05, front - d * 0.25 + 0.2], "#1d1a16", [0.06, 0, 0]);
        solid.box([0.34, 0.42, 0.12], [cx, 0.72, front - 0.5], "#a8261c");
        solid.capsule(0.035, 0.2, [cx - 0.09, 0.76, front - 0.41], "#15120f");
        solid.box([openW, 0.05, 0.3], [cx, 0.44, front - 0.4], "#7a5b2f");
      }
      visual.top.set(cx, H + 0.2, z + d * 0.55);
      occluders.push({ minX: x, maxX: x + w, minZ: z, height: H + 0.4, fade: 1, setFade: (v) => (fade.value = v), glow: 1, setGlow: null });
      emitters.push(emitter);
    }
    const mesh = new THREE.Mesh(solid.build(), dissolvable(solidMaterial(0.66, 0.1), fade));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // Street lamps, signals and slack overhead wiring.
  const poles = new SolidBuilder();
  const bulbs = new SolidBuilder();
  for (const l of map.lights) {
    poles.cylinder(0.03, 0.045, 2.5, [l.x, 1.25, l.y], "#3c464f", 8);
    poles.cylinder(0.022, 0.022, 0.55, [l.x, 2.48, l.y + 0.25], "#3c464f", 6, [Math.PI / 2 - 0.12, 0, 0]);
    poles.box([0.16, 0.05, 0.3], [l.x, 2.5, l.y + 0.55], "#2b333a");
    bulbs.box([0.11, 0.02, 0.22], [l.x, 2.468, l.y + 0.55], "#fff1d6");
    const lamp: Emitter = {
      position: new THREE.Vector3(l.x, 2.3, l.y + 0.6),
      color: new THREE.Color("#ffb066"),
      strength: 11,
      range: 6.5,
      level: 1,
      place: null,
      halo: 1,
    };
    lamps.push(lamp);
    emitters.push(lamp);
  }
  const lampGlow = new THREE.MeshBasicMaterial({ color: new THREE.Color("#ffd3a0").multiplyScalar(3.2) });
  group.add(new THREE.Mesh(bulbs.build(), lampGlow));

  const lights = { horizontal: [] as THREE.MeshBasicMaterial[], vertical: [] as THREE.MeshBasicMaterial[] };
  for (const key of ["horizontal", "vertical"] as const) {
    for (let i = 0; i < 3; i += 1) lights[key].push(new THREE.MeshBasicMaterial({ color: "#111111" }));
  }
  const dot = new THREE.SphereGeometry(0.055, 10, 8);
  for (const j of JUNCTIONS) {
    const posts: Array<{ x: number; z: number; key: "horizontal" | "vertical"; face: number }> = [
      { x: j.x - 0.25, z: j.y + 3.25, key: "horizontal", face: 0 },
      { x: j.x + 2.25, z: j.y - 0.25, key: "vertical", face: 0 },
    ];
    for (const p of posts) {
      if (getTile(map, Math.floor(p.x), Math.floor(p.z)) === "building") continue;
      poles.cylinder(0.03, 0.03, 1.5, [p.x, 0.75, p.z], "#39424a", 8);
      poles.box([0.17, 0.46, 0.12], [p.x, 1.6, p.z], "#14181c");
      for (let i = 0; i < 3; i += 1) {
        const bulb = new THREE.Mesh(dot, lights[p.key][i]);
        bulb.position.set(p.x, 1.75 - i * 0.145, p.z + 0.06);
        group.add(bulb);
      }
    }
  }
  const poleMesh = new THREE.Mesh(poles.build(), solidMaterial(0.5, 0.5));
  poleMesh.castShadow = true;
  group.add(poleMesh);

  const wirePoints: number[] = [];
  const string = (a: THREE.Vector3, b: THREE.Vector3, sag: number) => {
    let prev = a.clone();
    for (let i = 1; i <= 14; i += 1) {
      const t = i / 14;
      const p = a.clone().lerp(b, t);
      p.y -= Math.sin(t * Math.PI) * sag;
      wirePoints.push(prev.x, prev.y, prev.z, p.x, p.y, p.z);
      prev = p;
    }
  };
  const rows = new Map<number, Emitter[]>();
  for (const l of lamps) rows.set(Math.round(l.position.z), [...(rows.get(Math.round(l.position.z)) ?? []), l]);
  for (const row of rows.values()) {
    row.sort((a, b) => a.position.x - b.position.x);
    for (let i = 1; i < row.length; i += 1) {
      for (let k = 0; k < 3; k += 1) {
        const lift = new THREE.Vector3(0, 0.22 - k * 0.07, -0.6);
        string(row[i - 1].position.clone().add(lift), row[i].position.clone().add(lift), 0.28 + k * 0.12);
      }
    }
  }
  const wires = new THREE.BufferGeometry();
  wires.setAttribute("position", new THREE.Float32BufferAttribute(wirePoints, 3));
  group.add(new THREE.LineSegments(wires, new THREE.LineBasicMaterial({ color: "#05080c" })));

  if (map.weddingRect) {
    const r = map.weddingRect;
    const stage = new SolidBuilder();
    const lit = new SolidBuilder();
    const bulbColors = ["#ff8a6a", "#ffd98a", "#7fd6a4", "#8fd0f2", "#ff9ec4"];
    for (let i = 0; i <= r.w; i += 1) {
      for (const pz of [r.y + 0.1, r.y + r.h - 0.1]) {
        stage.cylinder(0.03, 0.03, 1.7, [r.x + i, 0.85, pz], "#7a5a34", 6);
        stage.box([0.96, 0.4, 0.02], [r.x + i + 0.5, 1.5, pz], i % 2 ? "#a1303c" : "#c8a04a");
        for (let k = 0; k < 5; k += 1) lit.sphere(0.035, [r.x + i + k * 0.2, 1.28 - Math.sin((k / 4) * Math.PI) * 0.12, pz + 0.04], bulbColors[(i + k) % 5], [1, 1, 1], 6);
      }
    }
    for (let i = 0; i < 26; i += 1) {
      const px = r.x + 0.6 + rng() * (r.w - 1.2);
      const pz = r.y + 0.5 + rng() * (r.h - 1);
      const c = ["#a1303c", "#2f6b52", "#c8783a", "#5d4a86", "#d8c9a4"][i % 5];
      stage.capsule(0.12, 0.42, [px, 0.36, pz], c);
      stage.sphere(0.1, [px, 0.78, pz], "#7c5236");
    }
    const m = new THREE.Mesh(stage.build(), solidMaterial(0.8));
    m.castShadow = true;
    group.add(m, new THREE.Mesh(lit.build(), new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(3, 3, 3) })));
    for (let i = 0; i < 3; i += 1) {
      emitters.push({ position: new THREE.Vector3(r.x + 1.5 + i * 3, 1.5, r.y + 1.5), color: new THREE.Color("#ffc48a"), strength: 14, range: 5, level: 1, place: null, halo: 0 });
    }
  }

  let shown = "";
  return {
    group,
    emitters,
    lamps,
    occluders,
    places,
    amma,
    steam,
    setCounters(amounts) {
      const key = amounts.join();
      if (key === shown) return;
      shown = key;
      counterMaterials.forEach((m, i) => {
        m.map?.dispose();
        const t = canvasTexture(320, 112, (ctx, w, h) => {
          ctx.fillStyle = "#2a1712";
          ctx.fillRect(0, 0, w, h);
          ctx.strokeStyle = "#f2b705";
          ctx.lineWidth = 6;
          ctx.strokeRect(6, 6, w - 12, h - 12);
          ctx.fillStyle = "#ffe9b0";
          ctx.font = '400 76px "Yatra One", Georgia, serif';
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(`₹${amounts[i]}`, w / 2, h / 2 + 5);
        });
        m.map = t;
        m.emissiveMap = t;
        m.needsUpdate = true;
      });
    },
    setCounterFocus(index) {
      pads.forEach((p, i) => {
        p.opacity = i === index ? 0.5 : 0.07;
      });
      counterMaterials.forEach((m, i) => {
        m.emissiveIntensity = i === index ? 1.9 : 0.75;
      });
    },
    setSignals(state) {
      const on = { stop: 0, slow: 1, go: 2 } as const;
      const hot = ["#ff3b24", "#ffb02e", "#48e08a"];
      for (const key of ["horizontal", "vertical"] as const) {
        lights[key].forEach((m, i) => {
          if (on[state[key]] === i) m.color.set(hot[i]).multiplyScalar(2.8);
          else m.color.set("#15181b");
        });
      }
    },
  };
}
