import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export type Uniform<T> = { value: T };

export function canvasTexture(
  width: number,
  height: number,
  paint: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  options: { srgb?: boolean; repeat?: boolean } = {},
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");
  paint(ctx, width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = options.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  if (options.repeat) {
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
  }
  return texture;
}

const BAYER = `
float bayer4(vec2 p) {
  int x = int(mod(p.x, 4.0));
  int y = int(mod(p.y, 4.0));
  const float m[16] = float[16](0.0,8.0,2.0,10.0,12.0,4.0,14.0,6.0,3.0,11.0,1.0,9.0,15.0,7.0,13.0,5.0);
  return (m[y * 4 + x] + 0.5) / 16.0;
}`;

/** Dissolves a building in front of the player without sorting or extra draw calls. */
export function dissolvable<T extends THREE.Material>(material: T, fade: Uniform<number>): T {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFade = fade;
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nuniform float uFade;\n${BAYER}`)
      .replace(
        "#include <clipping_planes_fragment>",
        "#include <clipping_planes_fragment>\nif (uFade < 0.99 && bayer4(gl_FragCoord.xy) >= uFade) discard;",
      );
  };
  material.customProgramCacheKey = () => "dissolvable";
  return material;
}

export const MAX_BLOCKS = 48;

export type BlockState = { fades: Uniform<Float32Array>; glows: Uniform<Float32Array> };

/** Same dissolve, but for many buildings merged into one mesh: each vertex knows its own block. */
export function blockDissolvable<T extends THREE.Material>(material: T, state: BlockState): T {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFades = state.fades;
    shader.uniforms.uGlows = state.glows;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\nattribute float aBlock;\nuniform float uFades[${MAX_BLOCKS}];\nuniform float uGlows[${MAX_BLOCKS}];\nvarying float vBlockFade;\nvarying float vBlockGlow;`)
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvBlockFade = uFades[int(aBlock + 0.5)];\nvBlockGlow = uGlows[int(aBlock + 0.5)];");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying float vBlockFade;\nvarying float vBlockGlow;\n${BAYER}`)
      .replace("#include <clipping_planes_fragment>", "#include <clipping_planes_fragment>\nif (vBlockFade < 0.99 && bayer4(gl_FragCoord.xy) >= vBlockFade) discard;")
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance *= vBlockGlow;");
  };
  material.customProgramCacheKey = () => "blockDissolvable";
  return material;
}

type Vec3 = [number, number, number];

/** Collects simple solids with baked vertex colours so a whole street of clutter is one draw call. */
export class SolidBuilder {
  private parts: THREE.BufferGeometry[] = [];
  block: number | null = null;
  private matrix = new THREE.Matrix4();
  private quaternion = new THREE.Quaternion();
  private euler = new THREE.Euler();

  private push(geometry: THREE.BufferGeometry, color: string, at: Vec3, rotation: Vec3, scale: Vec3 = [1, 1, 1], glow = 0): this {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    this.quaternion.setFromEuler(this.euler.set(rotation[0], rotation[1], rotation[2]));
    this.matrix.compose(new THREE.Vector3(...at), this.quaternion, new THREE.Vector3(...scale));
    g.applyMatrix4(this.matrix);
    const count = g.getAttribute("position").count;
    const c = new THREE.Color(color).multiplyScalar(1 + glow);
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) colors.set([c.r, c.g, c.b], i * 3);
    g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    if (this.block !== null) g.setAttribute("aBlock", new THREE.BufferAttribute(new Float32Array(count).fill(this.block), 1));
    this.parts.push(g);
    return this;
  }

  box(size: Vec3, at: Vec3, color: string, rotation: Vec3 = [0, 0, 0]): this {
    return this.push(new THREE.BoxGeometry(...size), color, at, rotation);
  }

  cylinder(top: number, bottom: number, height: number, at: Vec3, color: string, sides = 12, rotation: Vec3 = [0, 0, 0]): this {
    return this.push(new THREE.CylinderGeometry(top, bottom, height, sides), color, at, rotation);
  }

  sphere(radius: number, at: Vec3, color: string, scale: Vec3 = [1, 1, 1], detail = 12): this {
    return this.push(new THREE.SphereGeometry(radius, detail, Math.max(6, detail - 4)), color, at, [0, 0, 0], scale);
  }

  capsule(radius: number, length: number, at: Vec3, color: string, rotation: Vec3 = [0, 0, 0]): this {
    return this.push(new THREE.CapsuleGeometry(radius, length, 4, 10), color, at, rotation);
  }

  cone(radius: number, height: number, at: Vec3, color: string, sides = 12, rotation: Vec3 = [0, 0, 0]): this {
    return this.push(new THREE.ConeGeometry(radius, height, sides), color, at, rotation);
  }

  torus(radius: number, tube: number, at: Vec3, color: string, rotation: Vec3 = [0, 0, 0]): this {
    return this.push(new THREE.TorusGeometry(radius, tube, 6, 18), color, at, rotation);
  }

  get empty(): boolean {
    return this.parts.length === 0;
  }

  build(): THREE.BufferGeometry {
    const merged = mergeGeometries(this.parts, false);
    for (const p of this.parts) p.dispose();
    this.parts = [];
    return merged;
  }
}

export function solidMaterial(roughness = 0.72, metalness = 0.08): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ vertexColors: true, roughness, metalness });
}

/** Smooth value noise, tileable at the given period, for wear, stains and puddles. */
export function makeNoise(seed: number, period: number): (x: number, y: number) => number {
  const table = new Float32Array(period * period);
  let s = seed >>> 0;
  for (let i = 0; i < table.length; i += 1) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    table[i] = s / 4294967296;
  }
  const at = (x: number, y: number) => table[(((y % period) + period) % period) * period + (((x % period) + period) % period)];
  return (x, y) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const u = fx * fx * (3 - 2 * fx);
    const v = fy * fy * (3 - 2 * fy);
    const a = at(xi, yi) * (1 - u) + at(xi + 1, yi) * u;
    const b = at(xi, yi + 1) * (1 - u) + at(xi + 1, yi + 1) * u;
    return a * (1 - v) + b * v;
  };
}

export function fractal(noise: (x: number, y: number) => number, x: number, y: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let total = 0;
  for (let i = 0; i < octaves; i += 1) {
    sum += noise(x * freq, y * freq) * amp;
    total += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / total;
}

export function disposeTree(root: THREE.Object3D): void {
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    mesh.geometry?.dispose();
    // A reflector owns a render target that disposing its material leaves behind.
    const owner = node as unknown as { isReflector?: boolean; dispose?: () => void };
    if (owner.isReflector) owner.dispose?.();
    const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const m of materials) {
      for (const value of Object.values(m)) if (value instanceof THREE.Texture) value.dispose();
      m.dispose();
    }
  });
}
