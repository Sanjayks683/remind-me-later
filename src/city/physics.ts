import { mulberry32 } from "../rules/rng";
import { getTile, type CityMap } from "./map";

export type PropKind = "cone" | "crate" | "stool" | "drum" | "carton";

export type PropBody = {
  kind: PropKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  mass: number;
  angle: number;
  spin: number;
  tilt: number;
  tiltVelocity: number;
  fallX: number;
  fallY: number;
  toppled: boolean;
};

export type Disc = { x: number; y: number; vx: number; vy: number };

const PROP_SPECS: Record<PropKind, { radius: number; mass: number; friction: number; tippy: number }> = {
  cone: { radius: 0.15, mass: 0.35, friction: 5.5, tippy: 1.5 },
  crate: { radius: 0.24, mass: 1.5, friction: 8.5, tippy: 0.35 },
  stool: { radius: 0.17, mass: 0.45, friction: 5, tippy: 1.7 },
  drum: { radius: 0.21, mass: 2.4, friction: 6.5, tippy: 0.6 },
  carton: { radius: 0.2, mass: 0.3, friction: 6, tippy: 0.8 },
};

const TOPPLED_ANGLE = Math.PI / 2;

/** Pushes a disc out of any wall it overlaps and removes the velocity going into that wall. */
export function resolveWalls(map: CityMap, body: Disc, radius: number, bounce = 0): number {
  let impact = 0;
  const separate = (minX: number, minY: number, maxX: number, maxY: number) => {
    const cx = Math.max(minX, Math.min(maxX, body.x));
    const cy = Math.max(minY, Math.min(maxY, body.y));
    let nx = body.x - cx;
    let ny = body.y - cy;
    let dist = Math.hypot(nx, ny);
    if (dist >= radius) return;
    let depth = radius - dist;
    if (dist < 1e-5) {
      const left = body.x - minX;
      const right = maxX - body.x;
      const top = body.y - minY;
      const bottom = maxY - body.y;
      const least = Math.min(left, right, top, bottom);
      nx = least === left ? -1 : least === right ? 1 : 0;
      ny = nx !== 0 ? 0 : least === top ? -1 : 1;
      depth = least + radius;
      dist = 1;
    }
    nx /= dist;
    ny /= dist;
    body.x += nx * depth;
    body.y += ny * depth;
    const into = body.vx * nx + body.vy * ny;
    if (into < 0) {
      body.vx -= nx * into * (1 + bounce);
      body.vy -= ny * into * (1 + bounce);
      impact = Math.max(impact, -into);
    }
  };

  const reach = Math.ceil(radius) + 1;
  const tx = Math.floor(body.x);
  const ty = Math.floor(body.y);
  for (let y = ty - reach; y <= ty + reach; y += 1) {
    for (let x = tx - reach; x <= tx + reach; x += 1) {
      if (getTile(map, x, y) === "building") separate(x, y, x + 1, y + 1);
    }
  }
  if (map.weddingRect) {
    const w = map.weddingRect;
    separate(w.x, w.y, w.x + w.w, w.y + w.h);
  }
  return impact;
}

export function createProps(map: CityMap, seed: number): PropBody[] {
  const rng = mulberry32(seed ^ 0x5bd1e995);
  const props: PropBody[] = [];
  // Shopfronts stay clear so nothing hides a counter or its prices.
  const doorsClear = (x: number, y: number) =>
    map.places.every((p) => {
      const front = p.tileY + p.height;
      const blocksFront = x > p.tileX - 0.4 && x < p.tileX + p.width + 0.4 && y > front - 0.2 && y < front + 2;
      return !blocksFront && Math.hypot(p.doorX + 0.5 - x, p.doorY + 0.5 - y) > 1.9;
    });

  const add = (kind: PropKind, x: number, y: number) => {
    const spec = PROP_SPECS[kind];
    if (getTile(map, Math.floor(x), Math.floor(y)) === "building") return;
    props.push({
      kind,
      x,
      y,
      vx: 0,
      vy: 0,
      radius: spec.radius,
      mass: spec.mass,
      angle: rng() * Math.PI * 2,
      spin: 0,
      tilt: 0,
      tiltVelocity: 0,
      fallX: 1,
      fallY: 0,
      toppled: false,
    });
  };

  // Clusters lean against walls, where people really leave things.
  let guard = 0;
  while (props.length < 54 && guard < 900) {
    guard += 1;
    const tx = 1 + Math.floor(rng() * (map.cols - 2));
    const ty = 1 + Math.floor(rng() * (map.rows - 2));
    const tile = getTile(map, tx, ty);
    if (tile === "building" || tile === "road") continue;
    const wallNorth = getTile(map, tx, ty - 1) === "building";
    const wallWest = getTile(map, tx - 1, ty) === "building";
    if (!wallNorth && !wallWest) continue;
    const x = tx + (wallWest ? 0.3 : 0.5);
    const y = ty + (wallNorth ? 0.3 : 0.5);
    if (!doorsClear(x, y)) continue;
    const roll = rng();
    const kind: PropKind = roll < 0.3 ? "crate" : roll < 0.55 ? "carton" : roll < 0.75 ? "drum" : "stool";
    add(kind, x, y);
    if (rng() < 0.55) add(kind === "drum" ? "crate" : kind, x + 0.42, y + rng() * 0.18);
  }

  const tea = map.places.find((p) => p.id === "tea_stall");
  if (tea) {
    for (let i = 0; i < 5; i += 1) {
      add("stool", tea.doorX - 1.9 + (i % 2) * 0.6 + (i > 2 ? 3.6 : 0), tea.doorY + 0.9 + (i % 3) * 0.45);
    }
  }
  // Roadworks along the main road give the player something to scatter.
  for (let i = 0; i < 6; i += 1) add("cone", 30.5 + i * 0.7, 14.35);
  for (let i = 0; i < 5; i += 1) add("cone", 9.5 + i * 0.7, 26.65);
  return props;
}

/** Circle against circle with an impulse shared by mass. Returns closing speed at contact. */
export function collideDiscs(
  a: Disc,
  ra: number,
  massA: number,
  b: Disc,
  rb: number,
  massB: number,
  restitution = 0.2,
): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dist = Math.hypot(dx, dy) || 1e-4;
  const overlap = ra + rb - dist;
  if (overlap <= 0) return 0;
  const nx = dx / dist;
  const ny = dy / dist;
  const invA = 1 / massA;
  const invB = 1 / massB;
  const share = overlap / (invA + invB);
  a.x -= nx * share * invA;
  a.y -= ny * share * invA;
  b.x += nx * share * invB;
  b.y += ny * share * invB;
  const closing = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
  if (closing <= 0) return 0;
  const impulse = ((1 + restitution) * closing) / (invA + invB);
  a.vx -= impulse * nx * invA;
  a.vy -= impulse * ny * invA;
  b.vx += impulse * nx * invB;
  b.vy += impulse * ny * invB;
  return closing;
}

export function knockProp(prop: PropBody, speed: number, nx: number, ny: number, rand: number): void {
  const spec = PROP_SPECS[prop.kind];
  prop.spin += (rand - 0.5) * speed * 2.6;
  if (!prop.toppled) {
    prop.fallX = nx;
    prop.fallY = ny;
    prop.tiltVelocity += speed * spec.tippy * 1.5;
  }
}

export function stepProps(props: PropBody[], map: CityMap, dt: number): void {
  for (let i = 0; i < props.length; i += 1) {
    const p = props[i];
    const spec = PROP_SPECS[p.kind];
    const speed = Math.hypot(p.vx, p.vy);
    const awake = speed > 0.01 || Math.abs(p.tiltVelocity) > 0.01 || (p.tilt > 0 && !p.toppled);
    if (!awake) continue;

    // Rolling drums keep going; everything else scrapes to a stop.
    const friction = spec.friction * (p.toppled && p.kind === "drum" ? 0.3 : 1);
    const keep = speed > 0 ? Math.max(0, speed - friction * dt) / speed : 0;
    p.vx *= keep;
    p.vy *= keep;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.angle += p.spin * dt;
    p.spin *= Math.exp(-3.2 * dt);
    resolveWalls(map, p, p.radius, 0.35);

    if (!p.toppled) {
      // Inverted pendulum: gravity rights it below the balance point and pulls it over beyond.
      const balance = 0.52 / spec.tippy + 0.22;
      const gravity = p.tilt < balance ? -17 * (p.tilt / balance) : 19 * Math.sin(p.tilt);
      p.tiltVelocity += gravity * dt;
      p.tiltVelocity *= Math.exp(-1.1 * dt);
      p.tilt += p.tiltVelocity * dt;
      if (p.tilt < 0) {
        p.tilt = 0;
        p.tiltVelocity *= -0.25;
        if (Math.abs(p.tiltVelocity) < 0.2) p.tiltVelocity = 0;
      }
      if (p.tilt >= TOPPLED_ANGLE) {
        p.tilt = TOPPLED_ANGLE;
        if (p.tiltVelocity > 2.4) p.tiltVelocity *= -0.24;
        else {
          p.tiltVelocity = 0;
          p.toppled = true;
        }
      }
    }

    for (let j = i + 1; j < props.length; j += 1) {
      const q = props[j];
      if (Math.abs(q.x - p.x) > 0.6 || Math.abs(q.y - p.y) > 0.6) continue;
      const hit = collideDiscs(p, p.radius, p.mass, q, q.radius, q.mass, 0.25);
      if (hit > 0.6) knockProp(q, hit * 0.7, Math.sign(q.x - p.x), Math.sign(q.y - p.y), 0.7);
    }
  }
}
