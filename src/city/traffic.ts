import { mulberry32 } from "../rules/rng";
import { getTile, type CityMap } from "./map";
import { triggerStumble, type PlayerState } from "./movement";

export type Vehicle = {
  id: number;
  kind: "auto" | "bus";
  axis: "h" | "v";
  x: number;
  y: number;
  vx: number;
  vy: number;
  length: number;
  width: number;
  minPos: number;
  maxPos: number;
};

export type AlleyDog = {
  x: number;
  y: number;
  homeX: number;
  homeY: number;
  active: boolean;
  wag: number;
};

export function createVehicles(map: CityMap, seed: number, dense: boolean): Vehicle[] {
  const rng = mulberry32(seed ^ 0x2468ace1);
  const vehicles: Vehicle[] = [];
  let id = 1;

  const hLanes = [
    { y: 11.45, dir: 1 },
    { y: 13.05, dir: -1 },
    { y: 27.45, dir: 1 },
    { y: 29.05, dir: -1 },
  ];
  for (const lane of hLanes) {
    const count = dense ? 4 : 2;
    for (let i = 0; i < count; i += 1) {
      const isBus = i === 0 && rng() < 0.5;
      const speed = (isBus ? 3.2 : 4.8) + rng() * (dense ? 1.4 : 0.8);
      vehicles.push({
        id: id++,
        kind: isBus ? "bus" : "auto",
        axis: "h",
        x: (i * (map.cols / count) + rng() * 6) % map.cols,
        y: lane.y,
        vx: lane.dir * speed,
        vy: 0,
        length: isBus ? 2.4 : 1.15,
        width: isBus ? 0.92 : 0.72,
        minPos: -3,
        maxPos: map.cols + 3,
      });
    }
  }

  const vLanes = [
    { x: 20.5, dir: 1 },
    { x: 21.4, dir: -1 },
    { x: 38.5, dir: 1 },
    { x: 39.4, dir: -1 },
  ];
  for (const lane of vLanes) {
    const count = dense ? 2 : 1;
    for (let i = 0; i < count; i += 1) {
      const speed = 3.8 + rng() * 1.1;
      vehicles.push({
        id: id++,
        kind: "auto",
        axis: "v",
        x: lane.x,
        y: (i * (map.rows / count) + rng() * 8) % map.rows,
        vx: 0,
        vy: lane.dir * speed,
        length: 1.15,
        width: 0.72,
        minPos: -2,
        maxPos: map.rows + 2,
      });
    }
  }

  return vehicles;
}

export function createAlleyDog(): AlleyDog {
  return {
    x: 24,
    y: 16.5,
    homeX: 24,
    homeY: 16.5,
    active: false,
    wag: 0,
  };
}

export function stepTrafficAndDog(
  vehicles: Vehicle[],
  dog: AlleyDog,
  player: PlayerState,
  map: CityMap,
  dt: number,
): { hitVehicle: boolean } {
  let hitVehicle = false;

  for (const v of vehicles) {
    let nextX = v.x + v.vx * dt;
    let nextY = v.y + v.vy * dt;

    // Avoid driving through the wedding procession block.
    if (map.weddingRect) {
      const wr = map.weddingRect;
      const insideBlock =
        nextX > wr.x - 0.8 &&
        nextX < wr.x + wr.w + 0.8 &&
        nextY > wr.y - 0.2 &&
        nextY < wr.y + wr.h + 0.2;
      if (insideBlock) {
        if (v.axis === "h") nextX = v.vx > 0 ? wr.x - 1.1 : wr.x + wr.w + 1.1;
      }
    }

    v.x = nextX;
    v.y = nextY;

    if (v.axis === "h") {
      if (v.x > v.maxPos) v.x = v.minPos;
      if (v.x < v.minPos) v.x = v.maxPos;
    } else {
      if (v.y > v.maxPos) v.y = v.minPos;
      if (v.y < v.minPos) v.y = v.maxPos;
    }

    const halfW = (v.axis === "h" ? v.length : v.width) / 2 + 0.22;
    const halfH = (v.axis === "h" ? v.width : v.length) / 2 + 0.22;
    if (
      Math.abs(player.x - v.x) < halfW &&
      Math.abs(player.y - v.y) < halfH &&
      player.stumbleRemaining <= 0
    ) {
      triggerStumble(player, v.x, v.y, map);
      hitVehicle = true;
    }
  }

  // Alley dog wakes up when the player cuts through the inner alley, slowing until shaken off.
  const playerTile = getTile(map, Math.floor(player.x), Math.floor(player.y));
  const distToPlayer = Math.hypot(player.x - dog.x, player.y - dog.y);
  if (playerTile === "alley" && distToPlayer < 6.5) {
    dog.active = true;
  } else if (playerTile === "road" || distToPlayer > 8.5) {
    dog.active = false;
  }

  const targetX = dog.active ? player.x : dog.homeX;
  const targetY = dog.active ? player.y : dog.homeY;
  const ddx = targetX - dog.x;
  const ddy = targetY - dog.y;
  const dlen = Math.hypot(ddx, ddy);
  if (dlen > 0.2) {
    const dogSpeed = dog.active ? 3.5 : 1.6;
    dog.x += (ddx / dlen) * dogSpeed * dt;
    dog.y += (ddy / dlen) * dogSpeed * dt;
    dog.wag += dt * (dog.active ? 18 : 6);
  }

  player.dogSlowed = dog.active && Math.hypot(player.x - dog.x, player.y - dog.y) < 1.35;

  return { hitVehicle };
}
