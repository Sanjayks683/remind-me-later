import { mulberry32 } from "../rules/rng";
import { getTile, type CityMap } from "./map";
import { PLAYER_MASS, PLAYER_RADIUS, knockDown, type PlayerState } from "./movement";
import { collideDiscs, knockProp, type PropBody } from "./physics";

export type Vehicle = {
  id: number;
  kind: "auto" | "bus";
  axis: "h" | "v";
  x: number;
  y: number;
  vx: number;
  vy: number;
  dir: 1 | -1;
  speed: number;
  cruise: number;
  acceleration: number;
  length: number;
  width: number;
  minPos: number;
  maxPos: number;
  honk: boolean;
  braking: boolean;
};

export type AlleyDog = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  homeX: number;
  homeY: number;
  active: boolean;
  wag: number;
};

export type SignalState = { horizontal: "go" | "slow" | "stop"; vertical: "go" | "slow" | "stop" };

export type TrafficOutcome = {
  hitVehicle: boolean;
  hitSpeed: number;
  honkFrom: { x: number; y: number } | null;
  scatter: number;
};

export const JUNCTIONS = [
  { x: 20, y: 11 },
  { x: 38, y: 11 },
  { x: 20, y: 27 },
  { x: 38, y: 27 },
];
const JUNCTION_WIDTH = 2;
const JUNCTION_DEPTH = 3;
const SIGNAL_CYCLE = 14;

export function getSignal(time: number): SignalState {
  const t = time % SIGNAL_CYCLE;
  if (t < 6.4) return { horizontal: "go", vertical: "stop" };
  if (t < 7.6) return { horizontal: "slow", vertical: "stop" };
  if (t < 12.6) return { horizontal: "stop", vertical: "go" };
  if (t < 13.4) return { horizontal: "stop", vertical: "slow" };
  return { horizontal: "stop", vertical: "stop" };
}

export function createVehicles(map: CityMap, seed: number, dense: boolean): Vehicle[] {
  const rng = mulberry32(seed ^ 0x2468ace1);
  const vehicles: Vehicle[] = [];
  let id = 1;
  const add = (axis: "h" | "v", lane: number, dir: 1 | -1, along: number, isBus: boolean) => {
    const span = axis === "h" ? map.cols : map.rows;
    vehicles.push({
      id: id++,
      kind: isBus ? "bus" : "auto",
      axis,
      x: axis === "h" ? along : lane,
      y: axis === "h" ? lane : along,
      vx: 0,
      vy: 0,
      dir,
      speed: 0,
      cruise: (isBus ? 3.3 : 4.6) + rng() * (dense ? 1.3 : 0.8),
      acceleration: isBus ? 2.6 : 4.6,
      length: isBus ? 3.9 : 1.42,
      width: isBus ? 1.0 : 0.76,
      minPos: -6,
      maxPos: span + 6,
      honk: false,
      braking: false,
    });
  };

  const lanes: Array<{ lane: number; dir: 1 | -1 }> = [
    { lane: 11.62, dir: -1 },
    { lane: 13.22, dir: 1 },
    { lane: 27.62, dir: -1 },
    { lane: 29.22, dir: 1 },
  ];
  for (const { lane, dir } of lanes) {
    const count = dense ? 4 : 2;
    const busAt = rng() < 0.6 ? 0 : -1;
    for (let i = 0; i < count; i += 1) {
      add("h", lane, dir, (i * (map.cols / count) + rng() * 5) % map.cols, i === busAt);
    }
  }
  for (const { lane, dir } of [
    { lane: 20.5, dir: 1 as const },
    { lane: 21.5, dir: -1 as const },
    { lane: 38.5, dir: 1 as const },
    { lane: 39.5, dir: -1 as const },
  ]) {
    const count = dense ? 2 : 1;
    for (let i = 0; i < count; i += 1) {
      add("v", lane, dir, (i * (map.rows / count) + rng() * 8) % map.rows, false);
    }
  }
  // Nobody starts on top of the player's bus stop.
  for (const v of vehicles) {
    if (v.axis === "h" && v.y < 14 && Math.abs(v.x - 15.5) < 3) v.x += 6;
  }
  return vehicles;
}

export function createAlleyDog(): AlleyDog {
  return { x: 27.5, y: 16.5, vx: 0, vy: 0, homeX: 27.5, homeY: 16.5, active: false, wag: 0 };
}

function clearAhead(
  v: Vehicle,
  vehicles: Vehicle[],
  player: PlayerState,
  map: CityMap,
  signal: SignalState,
): { gap: number; person: boolean } {
  const along = v.axis === "h" ? v.x : v.y;
  const lane = v.axis === "h" ? v.y : v.x;
  const nose = along + (v.dir * v.length) / 2;
  let gap = 99;
  let person = false;

  for (const o of vehicles) {
    if (o === v) continue;
    const oAlong = v.axis === "h" ? o.x : o.y;
    const oLane = v.axis === "h" ? o.y : o.x;
    const oLong = o.axis === v.axis ? o.length : o.width;
    const oWide = o.axis === v.axis ? o.width : o.length;
    if (Math.abs(oLane - lane) > (oWide + v.width) / 2 + 0.05) continue;
    const d = (oAlong - nose) * v.dir - oLong / 2;
    if (d > -0.4 && d < gap) gap = d;
  }

  const pAlong = v.axis === "h" ? player.x : player.y;
  const pLane = v.axis === "h" ? player.y : player.x;
  if (Math.abs(pLane - lane) < v.width / 2 + PLAYER_RADIUS + 0.12) {
    const d = (pAlong - nose) * v.dir - PLAYER_RADIUS;
    if (d > -0.2 && d < gap) {
      gap = d;
      person = true;
    }
  }

  const light = v.axis === "h" ? signal.horizontal : signal.vertical;
  if (light !== "go") {
    for (const j of JUNCTIONS) {
      const crosses = v.axis === "h" ? lane > j.y && lane < j.y + JUNCTION_DEPTH : lane > j.x && lane < j.x + JUNCTION_WIDTH;
      if (!crosses) continue;
      const near = v.axis === "h" ? (v.dir > 0 ? j.x : j.x + JUNCTION_WIDTH) : v.dir > 0 ? j.y : j.y + JUNCTION_DEPTH;
      const d = (near - v.dir * 0.45 - nose) * v.dir;
      const canStop = d > (v.speed * v.speed) / 14 - 0.3;
      if (d > -0.35 && d < gap && (light === "stop" || canStop)) gap = d;
    }
  }

  if (map.weddingRect && v.axis === "h") {
    const w = map.weddingRect;
    if (lane > w.y && lane < w.y + w.h) {
      const d = ((v.dir > 0 ? w.x : w.x + w.w) - v.dir * 0.4 - nose) * v.dir;
      if (d > -0.5 && d < gap) gap = d;
    }
  }
  return { gap, person };
}

export function stepTrafficAndDog(
  vehicles: Vehicle[],
  dog: AlleyDog,
  player: PlayerState,
  props: PropBody[],
  map: CityMap,
  time: number,
  dt: number,
): TrafficOutcome {
  const outcome: TrafficOutcome = { hitVehicle: false, hitSpeed: 0, honkFrom: null, scatter: 0 };
  const signal = getSignal(time);

  for (const v of vehicles) {
    const { gap, person } = clearAhead(v, vehicles, player, map, signal);
    // Highest speed from which this driver can still stop in the space ahead.
    const grip = person ? 7.5 : 6;
    const safe = Math.sqrt(Math.max(0, 2 * grip * Math.max(0, gap - 0.35)));
    const target = Math.min(v.cruise, safe);
    const before = v.speed;
    if (target < v.speed) v.speed = Math.max(target, v.speed - 9 * dt);
    else v.speed = Math.min(target, v.speed + v.acceleration * dt);
    v.braking = v.speed < before - 0.4 * dt;
    v.honk = person && gap < 3.4 && v.speed > 0.8;
    if (v.honk && !outcome.honkFrom) outcome.honkFrom = { x: v.x, y: v.y };

    v.vx = v.axis === "h" ? v.dir * v.speed : 0;
    v.vy = v.axis === "v" ? v.dir * v.speed : 0;
    v.x += v.vx * dt;
    v.y += v.vy * dt;

    const along = v.axis === "h" ? v.x : v.y;
    if (along > v.maxPos || along < v.minPos) {
      const back = v.dir > 0 ? v.minPos : v.maxPos;
      const blocked = vehicles.some(
        (o) => o !== v && o.axis === v.axis && (v.axis === "h" ? o.y === v.y && Math.abs(o.x - back) < 6 : o.x === v.x && Math.abs(o.y - back) < 4),
      );
      if (!blocked) {
        if (v.axis === "h") v.x = back;
        else v.y = back;
      }
    }

    const hx = (v.axis === "h" ? v.length : v.width) / 2;
    const hy = (v.axis === "h" ? v.width : v.length) / 2;
    const cx = Math.max(v.x - hx, Math.min(v.x + hx, player.x));
    const cy = Math.max(v.y - hy, Math.min(v.y + hy, player.y));
    const nx = player.x - cx;
    const ny = player.y - cy;
    const dist = Math.hypot(nx, ny);
    if (dist < PLAYER_RADIUS) {
      const ux = dist > 1e-4 ? nx / dist : -Math.sign(v.vx) || 1;
      const uy = dist > 1e-4 ? ny / dist : 0;
      player.x += ux * (PLAYER_RADIUS - dist);
      player.y += uy * (PLAYER_RADIUS - dist);
      const closing = (v.vx - player.vx) * ux + (v.vy - player.vy) * uy;
      if (v.speed > 1.1 && closing > 1.1 && player.stumbleRemaining <= 0) {
        outcome.hitVehicle = true;
        outcome.hitSpeed = v.speed;
        knockDown(player, v.vx * 0.5 + ux * 2.4, v.vy * 0.5 + uy * 2.4);
        v.speed *= 0.25;
      } else {
        const into = player.vx * ux + player.vy * uy;
        if (into < 0) {
          player.vx -= ux * into;
          player.vy -= uy * into;
        }
      }
    }

    for (const p of props) {
      if (Math.abs(p.x - v.x) > hx + 0.4 || Math.abs(p.y - v.y) > hy + 0.4) continue;
      const qx = Math.max(v.x - hx, Math.min(v.x + hx, p.x));
      const qy = Math.max(v.y - hy, Math.min(v.y + hy, p.y));
      const dx = p.x - qx;
      const dy = p.y - qy;
      const d = Math.hypot(dx, dy);
      if (d >= p.radius) continue;
      const ux = d > 1e-4 ? dx / d : 0;
      const uy = d > 1e-4 ? dy / d : 1;
      p.x += ux * (p.radius - d);
      p.y += uy * (p.radius - d);
      p.vx = v.vx * 1.15 + ux * 1.4;
      p.vy = v.vy * 1.15 + uy * 1.4;
      knockProp(p, v.speed + 1, Math.sign(v.vx) || ux, Math.sign(v.vy) || uy, ((p.x * 13.7) % 1 + 1) % 1);
      outcome.scatter = Math.max(outcome.scatter, v.speed);
    }
  }

  for (const p of props) {
    if (Math.abs(p.x - player.x) > 0.7 || Math.abs(p.y - player.y) > 0.7) continue;
    const before = Math.hypot(player.vx, player.vy);
    const hit = collideDiscs(player, PLAYER_RADIUS, PLAYER_MASS, p, p.radius, p.mass, 0.15);
    if (hit > 0.4) {
      const len = Math.hypot(player.vx, player.vy) || 1;
      knockProp(p, hit * (player.sprinting ? 1.25 : 0.8), (p.x - player.x) / 0.5, (p.y - player.y) / 0.5, ((p.y * 9.1) % 1 + 1) % 1);
      outcome.scatter = Math.max(outcome.scatter, hit);
      // Clutter costs a little momentum, never the whole run.
      const floor = before * 0.72;
      if (len < floor) {
        player.vx *= floor / len;
        player.vy *= floor / len;
      }
    }
  }

  const tile = getTile(map, Math.floor(player.x), Math.floor(player.y));
  const away = Math.hypot(player.x - dog.x, player.y - dog.y);
  if (tile === "alley" && away < 6.5) dog.active = true;
  else if (tile === "road" || away > 8.5) dog.active = false;

  const goalX = dog.active ? player.x : dog.homeX;
  const goalY = dog.active ? player.y : dog.homeY;
  const gx = goalX - dog.x;
  const gy = goalY - dog.y;
  const gl = Math.hypot(gx, gy);
  const pace = gl > (dog.active ? 0.62 : 0.25) ? (dog.active ? 3.9 : 1.7) : 0;
  const blend = 1 - Math.exp(-7 * dt);
  dog.vx += ((gl > 0 ? (gx / gl) * pace : 0) - dog.vx) * blend;
  dog.vy += ((gl > 0 ? (gy / gl) * pace : 0) - dog.vy) * blend;
  dog.x += dog.vx * dt;
  dog.y += dog.vy * dt;
  dog.wag += dt * (dog.active ? 18 : 5);
  player.dogSlowed = dog.active && away < 1.35;

  return outcome;
}
