import { getTile, type CityMap } from "./map";

export type Point = { x: number; y: number };

function open(map: CityMap, x: number, y: number): boolean {
  if (getTile(map, x, y) === "building") return false;
  const w = map.weddingRect;
  return !(w && x >= w.x && x < w.x + w.w && y >= w.y && y < w.y + w.h);
}

function clearLine(map: CityMap, a: Point, b: Point, avoid: (x: number, y: number) => boolean): boolean {
  const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 4);
  for (let i = 0; i <= steps; i += 1) {
    const x = a.x + ((b.x - a.x) * i) / steps;
    const y = a.y + ((b.y - a.y) * i) / steps;
    for (const [ox, oy] of [[-0.3, -0.3], [0.3, -0.3], [-0.3, 0.3], [0.3, 0.3]]) {
      const tx = Math.floor(x + ox);
      const ty = Math.floor(y + oy);
      if (!open(map, tx, ty) || avoid(tx, ty)) return false;
    }
  }
  return true;
}

/** A* over tiles, then straightened so the player doesn't walk in a staircase. */
export function findPath(map: CityMap, from: Point, to: Point, avoid: (x: number, y: number) => boolean = () => false): Point[] {
  const sx = Math.floor(from.x);
  const sy = Math.floor(from.y);
  let gx = Math.max(0, Math.min(map.cols - 1, Math.floor(to.x)));
  let gy = Math.max(0, Math.min(map.rows - 1, Math.floor(to.y)));
  let goal: Point = { x: to.x, y: to.y };

  if (!open(map, gx, gy)) {
    let best = Infinity;
    for (let y = gy - 5; y <= gy + 5; y += 1) {
      for (let x = gx - 5; x <= gx + 5; x += 1) {
        if (!open(map, x, y)) continue;
        // Prefer the street in front of a shop, because that's where its door is.
        const d = Math.hypot(x + 0.5 - to.x, y + 0.5 - to.y) - (y > gy ? 0.6 : 0);
        if (d < best) {
          best = d;
          goal = { x: x + 0.5, y: y + 0.5 };
        }
      }
    }
    if (best === Infinity) return [];
    gx = Math.floor(goal.x);
    gy = Math.floor(goal.y);
  }

  const cols = map.cols;
  const size = cols * map.rows;
  const cost = new Float32Array(size).fill(Infinity);
  const parent = new Int32Array(size).fill(-1);
  const closed = new Uint8Array(size);
  const start = sy * cols + sx;
  const end = gy * cols + gx;
  const queue: Array<[number, number]> = [[0, start]];
  cost[start] = 0;

  while (queue.length > 0) {
    let lowest = 0;
    for (let i = 1; i < queue.length; i += 1) if (queue[i][0] < queue[lowest][0]) lowest = i;
    const [, node] = queue.splice(lowest, 1)[0];
    if (node === end) break;
    if (closed[node]) continue;
    closed[node] = 1;
    const x = node % cols;
    const y = Math.floor(node / cols);
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (dx === 0 && dy === 0) continue;
        const nx = x + dx;
        const ny = y + dy;
        if (!open(map, nx, ny) || avoid(nx, ny)) continue;
        if (dx !== 0 && dy !== 0 && (!open(map, nx, y) || !open(map, x, ny))) continue;
        const next = ny * cols + nx;
        const road = getTile(map, nx, ny) === "road" ? 0.25 : 0;
        const g = cost[node] + Math.hypot(dx, dy) + road;
        if (g < cost[next]) {
          cost[next] = g;
          parent[next] = node;
          queue.push([g + Math.hypot(nx - gx, ny - gy), next]);
        }
      }
    }
  }
  if (parent[end] === -1 && end !== start) return [];

  const tiles: Point[] = [];
  for (let n = end; n !== -1 && n !== start; n = parent[n]) {
    tiles.unshift({ x: (n % cols) + 0.5, y: Math.floor(n / cols) + 0.5 });
  }
  if (tiles.length > 0) tiles[tiles.length - 1] = goal;
  else tiles.push(goal);

  const path: Point[] = [];
  let anchor: Point = from;
  let i = 0;
  while (i < tiles.length) {
    let far = i;
    for (let j = tiles.length - 1; j > i; j -= 1) {
      if (clearLine(map, anchor, tiles[j], avoid)) {
        far = j;
        break;
      }
    }
    path.push(tiles[far]);
    anchor = tiles[far];
    i = far + 1;
  }
  return path;
}
