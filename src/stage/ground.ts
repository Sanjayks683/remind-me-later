import * as THREE from "three";
import { Reflector } from "three/examples/jsm/objects/Reflector.js";
import { getTile, type CityMap } from "../city/map";
import { JUNCTIONS } from "../city/traffic";
import { canvasTexture, fractal, makeNoise, type Uniform } from "./kit";

export type Ground = {
  group: THREE.Group;
  reflector: Reflector;
  time: Uniform<number>;
  reflectivity: Uniform<number>;
  rain: Uniform<number>;
};

const APRON = 8;

function paintAlbedo(map: CityMap, px: number) {
  return (ctx: CanvasRenderingContext2D, w: number, h: number) => {
    const noise = makeNoise(77, 64);
    const tint = makeNoise(12, 32);
    ctx.fillStyle = "#1a2129";
    ctx.fillRect(0, 0, w, h);

    for (let y = 0; y < map.rows; y += 1) {
      for (let x = 0; x < map.cols; x += 1) {
        const tile = getTile(map, x, y);
        const X = x * px;
        const Y = y * px;
        const shade = tint(x * 0.7, y * 0.7);
        if (tile === "road") {
          ctx.fillStyle = `rgb(${38 + shade * 8},${42 + shade * 8},${48 + shade * 8})`;
          ctx.fillRect(X, Y, px + 1, px + 1);
        } else if (tile === "alley") {
          ctx.fillStyle = `rgb(${44 + shade * 12},${42 + shade * 11},${42 + shade * 10})`;
          ctx.fillRect(X, Y, px + 1, px + 1);
          // Old stone setts, laid in offset rows.
          const rows = 5;
          for (let r = 0; r < rows; r += 1) {
            for (let c = 0; c < 4; c += 1) {
              const off = (r % 2) * (px / 8);
              const v = noise(x * 9 + c * 2.3, y * 9 + r * 2.7);
              ctx.fillStyle = `rgba(${70 + v * 45},${66 + v * 42},${62 + v * 40},0.75)`;
              ctx.fillRect(X + c * (px / 4) + off + 1.5, Y + r * (px / rows) + 1.5, px / 4 - 3, px / rows - 3);
            }
          }
        } else {
          // Chequered cement pavers, the kind on most Indian footpaths.
          const n = 3;
          for (let r = 0; r < n; r += 1) {
            for (let c = 0; c < n; c += 1) {
              const v = noise(x * 5 + c * 1.9, y * 5 + r * 1.7);
              const warm = (x * n + c + y * n + r) % 2 === 0;
              const base = warm ? [104, 84, 74] : [92, 95, 98];
              const k = 0.72 + v * 0.42;
              ctx.fillStyle = `rgb(${base[0] * k},${base[1] * k},${base[2] * k})`;
              ctx.fillRect(X + c * (px / n) + 0.8, Y + r * (px / n) + 0.8, px / n - 1.6, px / n - 1.6);
            }
          }
        }
      }
    }

    // Tar grain, cracks and patches on the carriageway.
    const isRoad = (tx: number, ty: number) => getTile(map, tx, ty) === "road";
    for (let i = 0; i < 26000; i += 1) {
      const x = noise(i * 0.713, 3.1) * 1.18 - 0.09;
      const y = noise(9.7, i * 0.591) * 1.18 - 0.09;
      const gx = ((x * 7919 + i * 0.61803) % 1) * w;
      const gy = ((y * 6271 + i * 0.41421) % 1) * h;
      if (!isRoad(Math.floor(gx / px), Math.floor(gy / px))) continue;
      const v = (i * 0.377) % 1;
      ctx.fillStyle = v > 0.5 ? "rgba(120,128,138,0.22)" : "rgba(8,10,14,0.3)";
      ctx.fillRect(gx, gy, 1.6, 1.6);
    }
    ctx.lineCap = "round";
    for (let i = 0; i < 70; i += 1) {
      let x = ((i * 0.754877) % 1) * w;
      let y = ((i * 0.569840) % 1) * h;
      if (!isRoad(Math.floor(x / px), Math.floor(y / px))) continue;
      ctx.strokeStyle = "rgba(8,10,14,0.55)";
      ctx.lineWidth = 1 + (i % 3) * 0.7;
      ctx.beginPath();
      ctx.moveTo(x, y);
      let a = i * 2.4;
      for (let s = 0; s < 14; s += 1) {
        a += (noise(i * 3.1, s * 1.7) - 0.5) * 1.7;
        x += Math.cos(a) * px * 0.16;
        y += Math.sin(a) * px * 0.16;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // Lane paint, worn through in places.
    const worn = (x: number, y: number, ww: number, hh: number, color: string) => {
      const step = 5;
      for (let ax = 0; ax < ww; ax += step) {
        for (let ay = 0; ay < hh; ay += step) {
          const v = fractal(noise, (x + ax) / 38, (y + ay) / 38, 3);
          if (v < 0.36) continue;
          ctx.globalAlpha = Math.min(0.86, (v - 0.3) * 2.2);
          ctx.fillStyle = color;
          ctx.fillRect(x + ax, y + ay, Math.min(step, ww - ax), Math.min(step, hh - ay));
        }
      }
      ctx.globalAlpha = 1;
    };
    const paint = "#c9ced2";
    const nearJunction = (x: number, y: number) =>
      JUNCTIONS.some((j) => x > j.x - 1.4 && x < j.x + 3.2 && y > j.y - 1.4 && y < j.y + 4.2);
    for (let x = 0; x < map.cols; x += 1.6) {
      for (const y of [12.42, 28.42]) if (!nearJunction(x, y)) worn(x * px, (y - 0.03) * px, 0.85 * px, 0.07 * px, paint);
    }
    for (let y = 0; y < map.rows; y += 1.6) {
      for (const x of [21, 39]) if (!nearJunction(x, y)) worn((x - 0.03) * px, y * px, 0.07 * px, 0.85 * px, paint);
    }
    for (const j of JUNCTIONS) {
      for (let i = 0; i < 6; i += 1) {
        worn((j.x - 0.95) * px, (j.y + 0.12 + i * 0.5) * px, 0.75 * px, 0.25 * px, paint);
        worn((j.x + 2.2) * px, (j.y + 0.12 + i * 0.5) * px, 0.75 * px, 0.25 * px, paint);
      }
      for (let i = 0; i < 4; i += 1) {
        worn((j.x + 0.12 + i * 0.5) * px, (j.y - 0.95) * px, 0.25 * px, 0.75 * px, paint);
        worn((j.x + 0.12 + i * 0.5) * px, (j.y + 3.2) * px, 0.25 * px, 0.75 * px, paint);
      }
    }

    // Kerbs in alternating black and white, as on Indian city roads.
    for (let y = 0; y < map.rows; y += 1) {
      for (let x = 0; x < map.cols; x += 1) {
        if (!isRoad(x, y)) continue;
        const edge = (nx: number, ny: number) => {
          const t = getTile(map, nx, ny);
          return nx >= 0 && ny >= 0 && nx < map.cols && ny < map.rows && (t === "sidewalk" || t === "building");
        };
        for (let k = 0; k < 2; k += 1) {
          ctx.fillStyle = (x + y + k) % 2 === 0 ? "#b9bcbd" : "#22262b";
          if (edge(x, y - 1)) ctx.fillRect((x + k / 2) * px, y * px, px / 2, px * 0.09);
          if (edge(x, y + 1)) ctx.fillRect((x + k / 2) * px, (y + 0.91) * px, px / 2, px * 0.09);
          if (edge(x - 1, y)) ctx.fillRect(x * px, (y + k / 2) * px, px * 0.09, px / 2);
          if (edge(x + 1, y)) ctx.fillRect((x + 0.91) * px, (y + k / 2) * px, px * 0.09, px / 2);
        }
      }
    }

    // Manholes and drain covers.
    for (let i = 0; i < 22; i += 1) {
      const x = 2 + ((i * 0.618034) % 1) * (map.cols - 4);
      const y = 2 + ((i * 0.381966 + 0.21) % 1) * (map.rows - 4);
      if (getTile(map, Math.floor(x), Math.floor(y)) === "building") continue;
      ctx.fillStyle = "#23282d";
      ctx.beginPath();
      ctx.arc(x * px, y * px, px * 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#555d64";
      ctx.lineWidth = 2;
      ctx.stroke();
      for (let k = -2; k <= 2; k += 1) {
        ctx.fillStyle = "#454d54";
        ctx.fillRect(x * px - px * 0.13, y * px + k * px * 0.06 - 1.5, px * 0.26, 3);
      }
    }

    // Contact darkening where walls meet the ground.
    ctx.globalCompositeOperation = "multiply";
    for (let y = 0; y < map.rows; y += 1) {
      for (let x = 0; x < map.cols; x += 1) {
        if (getTile(map, x, y) === "building") continue;
        const dark = (gx0: number, gy0: number, gx1: number, gy1: number) => {
          const g = ctx.createLinearGradient(gx0 * px, gy0 * px, gx1 * px, gy1 * px);
          g.addColorStop(0, "rgba(20,24,34,0.85)");
          g.addColorStop(0.35, "rgba(70,76,92,0.42)");
          g.addColorStop(1, "rgba(255,255,255,0)");
          ctx.fillStyle = g;
          ctx.fillRect(x * px, y * px, px, px);
        };
        const inside = (nx: number, ny: number) => nx >= 0 && ny >= 0 && nx < map.cols && ny < map.rows && getTile(map, nx, ny) === "building";
        if (inside(x, y - 1)) dark(x, y, x, y + 0.75);
        if (inside(x, y + 1)) dark(x, y + 1, x, y + 0.4);
        if (inside(x - 1, y)) dark(x, y, x + 0.6, y);
        if (inside(x + 1, y)) dark(x + 1, y, x + 0.4, y);
      }
    }
    ctx.globalCompositeOperation = "source-over";
  };
}

/** Red channel is how wet a spot is: thin film on tar, less on paving, full in puddles. */
function wetnessTexture(map: CityMap): THREE.DataTexture {
  const scale = 20;
  const w = map.cols * scale;
  const h = map.rows * scale;
  const data = new Uint8Array(w * h * 4);
  const noise = makeNoise(404, 128);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const tx = x / scale;
      const ty = y / scale;
      const tile = getTile(map, Math.floor(tx), Math.floor(ty));
      const film = tile === "road" ? 0.5 : tile === "alley" ? 0.38 : 0.24;
      const n = fractal(noise, tx * 0.72, ty * 0.72, 4);
      const threshold = tile === "road" ? 0.52 : tile === "alley" ? 0.5 : 0.58;
      const puddle = Math.max(0, Math.min(1, (n - threshold) * 13));
      const wet = Math.min(1, film * (0.72 + n * 0.5) + puddle * (1 - film));
      const i = (y * w + x) * 4;
      data[i] = wet * 255;
      // Green doubles as roughness for the lit surface below.
      data[i + 1] = (0.88 - wet * 0.72) * 255;
      data[i + 2] = 0;
      data[i + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, w, h);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.flipY = false;
  texture.needsUpdate = true;
  return texture;
}

function grainNormal(): THREE.CanvasTexture {
  const noise = makeNoise(5, 64);
  return canvasTexture(
    256,
    256,
    (ctx, w, h) => {
      const image = ctx.createImageData(w, h);
      const height = (x: number, y: number) => fractal(noise, x / 4, y / 4, 3);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const dx = height(x + 1, y) - height(x - 1, y);
          const dy = height(x, y + 1) - height(x, y - 1);
          const i = (y * w + x) * 4;
          image.data[i] = 128 - dx * 190;
          image.data[i + 1] = 128 + dy * 190;
          image.data[i + 2] = 235;
          image.data[i + 3] = 255;
        }
      }
      ctx.putImageData(image, 0, 0);
    },
    { srgb: false, repeat: true },
  );
}

const WET_SHADER = {
  name: "WetStreet",
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
    tWet: { value: null },
    uTime: { value: 0 },
    uStrength: { value: 1 },
    uRain: { value: 1 },
  },
  vertexShader: `
    uniform mat4 textureMatrix;
    varying vec4 vMirror;
    varying vec3 vWorld;
    varying vec2 vMap;
    void main() {
      vMap = uv;
      vMirror = textureMatrix * vec4(position, 1.0);
      vec4 world = modelMatrix * vec4(position, 1.0);
      vWorld = world.xyz;
      gl_Position = projectionMatrix * viewMatrix * world;
    }`,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform sampler2D tWet;
    uniform float uTime;
    uniform float uStrength;
    uniform float uRain;
    varying vec4 vMirror;
    varying vec3 vWorld;
    varying vec2 vMap;

    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

    // Expanding rings from raindrops landing on standing water.
    vec2 ripples(vec2 p, float t) {
      vec2 push = vec2(0.0);
      for (int layer = 0; layer < 2; layer++) {
        vec2 q = p * (1.0 + float(layer) * 0.7) + float(layer) * 17.3;
        vec2 cell = floor(q);
        vec2 f = fract(q) - 0.5;
        float h = hash(cell);
        vec2 off = (vec2(hash(cell + 3.1), hash(cell + 7.7)) - 0.5) * 0.5;
        float life = fract(t * (0.8 + h * 0.7) + h * 9.0);
        vec2 d = f - off;
        float r = length(d);
        float ring = sin((r - life * 0.46) * 62.0) * smoothstep(0.07, 0.0, abs(r - life * 0.46)) * (1.0 - life);
        push += (d / max(r, 0.001)) * ring;
      }
      return push;
    }

    void main() {
      float wet = texture2D(tWet, vMap).r;
      float puddle = smoothstep(0.62, 0.95, wet);
      vec2 mirror = vMirror.xy / vMirror.w;
      vec2 wobble = vec2(
        sin(vWorld.z * 9.0 + uTime * 1.3) + sin(vWorld.x * 13.0 - uTime),
        cos(vWorld.x * 11.0 + uTime * 1.1)
      ) * 0.0009;
      wobble += ripples(vWorld.xz * 2.6, uTime) * 0.011 * puddle * uRain;
      float grain = hash(floor(vWorld.xz * 46.0)) - 0.5;
      float spread = mix(0.030, 0.0025, puddle);
      wobble.x += grain * spread * 0.45;

      // Rough water stretches a reflection towards the viewer, so blur along that axis.
      vec3 light = vec3(0.0);
      float total = 0.0;
      for (int i = 0; i < 9; i++) {
        float k = (float(i) - 4.0) / 4.0;
        float weight = exp(-k * k * 2.2);
        vec2 at = mirror + wobble + vec2(sin(float(i) * 2.4) * spread * 0.35, k * spread * 2.3);
        light += min(texture2D(tDiffuse, clamp(at, 0.001, 0.999)).rgb, vec3(6.0)) * weight;
        total += weight;
      }
      light /= total;

      vec3 eye = normalize(cameraPosition - vWorld);
      float grazing = 0.34 + 0.66 * pow(1.0 - max(eye.y, 0.0), 2.0);
      float amount = wet * wet * grazing * mix(0.62, 1.15, puddle) * uStrength;
      gl_FragColor = vec4(light * amount, 1.0);
    }`,
};

export function createGround(map: CityMap, textureWidth: number, reflectionSize: number): Ground {
  const group = new THREE.Group();
  const px = Math.round(textureWidth / map.cols);
  const albedo = canvasTexture(map.cols * px, map.rows * px, paintAlbedo(map, px));
  const wet = wetnessTexture(map);
  const grain = grainNormal();
  grain.repeat.set(map.cols * 1.5, map.rows * 1.5);

  // PlaneGeometry's v runs bottom-up while the map's rows run top-down; flipping v lines all layers up.
  const plane = new THREE.PlaneGeometry(map.cols, map.rows);
  const uv = plane.getAttribute("uv") as THREE.BufferAttribute;
  const wetPlane = plane.clone();
  const wetUv = wetPlane.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < wetUv.count; i += 1) wetUv.setY(i, 1 - uv.getY(i));
  plane.setAttribute("uv1", wetUv.clone());
  wet.channel = 1;

  const lit = new THREE.Mesh(
    plane,
    new THREE.MeshStandardMaterial({
      map: albedo,
      roughnessMap: wet,
      normalMap: grain,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughness: 1,
      metalness: 0,
    }),
  );
  lit.rotation.x = -Math.PI / 2;
  lit.position.set(map.cols / 2, 0, map.rows / 2);
  lit.receiveShadow = true;
  group.add(lit);

  const apron = new THREE.Mesh(
    new THREE.PlaneGeometry(map.cols + APRON * 6, map.rows + APRON * 6),
    new THREE.MeshStandardMaterial({ color: "#1b222a", roughness: 0.9 }),
  );
  apron.rotation.x = -Math.PI / 2;
  apron.position.set(map.cols / 2, -0.03, map.rows / 2);
  apron.receiveShadow = true;
  group.add(apron);

  const reflector = new Reflector(wetPlane, {
    textureWidth: reflectionSize,
    textureHeight: Math.round(reflectionSize * 0.56),
    multisample: 0,
    clipBias: 0.002,
    shader: WET_SHADER,
  });
  const material = reflector.material as THREE.ShaderMaterial;
  material.transparent = true;
  material.depthWrite = false;
  material.blending = THREE.AdditiveBlending;
  material.uniforms.tWet.value = wet;
  reflector.rotation.x = -Math.PI / 2;
  reflector.position.set(map.cols / 2, 0.012, map.rows / 2);
  reflector.renderOrder = 1;
  group.add(reflector);

  return {
    group,
    reflector,
    time: material.uniforms.uTime as Uniform<number>,
    reflectivity: material.uniforms.uStrength as Uniform<number>,
    rain: material.uniforms.uRain as Uniform<number>,
  };
}
