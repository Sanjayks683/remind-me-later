import {
  GRID_COLS,
  GRID_ROWS,
  getPlacesForMode,
  type PlaceDef,
} from "../rules/places";
import type { ActionablePlaceId, ModeId, PlaceId, RushEvent } from "../rules/types";

export const TILE_SIZE = 44;

export type TileKind = "road" | "alley" | "sidewalk" | "building" | "median";

export type BlockRect = {
  x: number;
  y: number;
  w: number;
  h: number;
  kind: "decor";
};

export type StreetLight = {
  x: number;
  y: number;
};

export type CityMap = {
  cols: number;
  rows: number;
  tiles: TileKind[];
  places: PlaceDef[];
  decorBlocks: BlockRect[];
  lights: StreetLight[];
  rushEvent: RushEvent;
  powerCutRect: { x: number; y: number; w: number; h: number } | null;
  weddingRect: { x: number; y: number; w: number; h: number } | null;
};

function isMainRoad(x: number, y: number): boolean {
  // Horizontal avenues at y=10..12 and y=20..22 (skipping building footprints below).
  if (y >= 11 && y <= 13) return true;
  if (y >= 27 && y <= 29) return true;
  // Vertical avenues at x=3..4, x=20..21, x=36..37.
  if (x >= 2 && x <= 4) return true;
  if (x >= 20 && x <= 21) return true;
  if (x >= 38 && x <= 39) return true;
  return false;
}

function isAlley(x: number, y: number): boolean {
  // Darker shortcut alleys linking the inner blocks.
  if (y === 16 && x >= 11 && x <= 38) return true;
  if (x === 14 && y >= 7 && y <= 27) return true;
  if (x === 28 && y >= 6 && y <= 27) return true;
  if (x === 33 && y >= 13 && y <= 27) return true;
  if (y === 22 && x >= 5 && x <= 38) return true;
  return false;
}

export function buildCityMap(
  mode: ModeId,
  seed: number,
  rushEvent: RushEvent,
): CityMap {
  const places = getPlacesForMode(mode, seed);
  const tiles: TileKind[] = new Array(GRID_COLS * GRID_ROWS).fill("sidewalk");

  for (let y = 0; y < GRID_ROWS; y += 1) {
    for (let x = 0; x < GRID_COLS; x += 1) {
      const idx = y * GRID_COLS + x;
      if (isMainRoad(x, y)) {
        tiles[idx] = "road";
      } else if (isAlley(x, y)) {
        tiles[idx] = "alley";
      } else {
        tiles[idx] = "sidewalk";
      }
    }
  }

  // Stamp non-interactive neighborhood blocks away from doorways and alleys.
  const decorBlocks: BlockRect[] = [
    { x: 1, y: 1, w: 5, h: 3, kind: "decor" },
    { x: 15, y: 1, w: 4, h: 3, kind: "decor" },
    { x: 30, y: 1, w: 6, h: 3, kind: "decor" },
    { x: 42, y: 1, w: 5, h: 4, kind: "decor" },
    { x: 42, y: 15, w: 5, h: 4, kind: "decor" },
    { x: 42, y: 22, w: 5, h: 4, kind: "decor" },
    { x: 1, y: 15, w: 3, h: 4, kind: "decor" },
    { x: 23, y: 14, w: 3, h: 2, kind: "decor" },
    { x: 23, y: 23, w: 4, h: 3, kind: "decor" },
    { x: 11, y: 23, w: 2, h: 3, kind: "decor" },
  ];

  // Clear footprints of places first so buildings never collide with decor.
  const overlapsAnyPlace = (bx: number, by: number, bw: number, bh: number): boolean => {
    for (const p of places) {
      const pad = 1;
      const overlapX = bx < p.tileX + p.width + pad && bx + bw > p.tileX - pad;
      const overlapY = by < p.tileY + p.height + pad && by + bh > p.tileY - pad;
      if (overlapX && overlapY) return true;
      const doorNear =
        p.doorX >= bx - 1 &&
        p.doorX <= bx + bw &&
        p.doorY >= by - 1 &&
        p.doorY <= by + bh;
      if (doorNear) return true;
    }
    return false;
  };

  const validDecor = decorBlocks.filter((b) => !overlapsAnyPlace(b.x, b.y, b.w, b.h));
  for (const b of validDecor) {
    for (let y = b.y; y < b.y + b.h; y += 1) {
      for (let x = b.x; x < b.x + b.w; x += 1) {
        if (x >= 0 && x < GRID_COLS && y >= 0 && y < GRID_ROWS) {
          tiles[y * GRID_COLS + x] = "building";
        }
      }
    }
  }

  for (const p of places) {
    if (p.id === "bus_stop") continue;
    for (let y = p.tileY; y < p.tileY + p.height; y += 1) {
      for (let x = p.tileX; x < p.tileX + p.width; x += 1) {
        if (x >= 0 && x < GRID_COLS && y >= 0 && y < GRID_ROWS) {
          tiles[y * GRID_COLS + x] = "building";
        }
      }
    }
    // Keep doorway tile walkable.
    if (p.doorX >= 0 && p.doorX < GRID_COLS && p.doorY >= 0 && p.doorY < GRID_ROWS) {
      tiles[p.doorY * GRID_COLS + p.doorX] = "sidewalk";
    }
  }

  const lights: StreetLight[] = [];
  for (let x = 5; x < GRID_COLS - 2; x += 7) {
    lights.push({ x: x + 0.5, y: 10.6 });
    lights.push({ x: x + 0.5, y: 26.6 });
  }
  for (let y = 5; y < GRID_ROWS - 2; y += 8) {
    lights.push({ x: 19.6, y: y + 0.5 });
    lights.push({ x: 37.6, y: y + 0.5 });
  }

  const powerCutRect =
    rushEvent === "power_cut"
      ? { x: 24, y: 14, w: 16, h: 12 }
      : null;

  const weddingRect =
    rushEvent === "wedding_block"
      ? { x: 23, y: 11, w: 9, h: 3 }
      : null;

  return {
    cols: GRID_COLS,
    rows: GRID_ROWS,
    tiles,
    places,
    decorBlocks: validDecor,
    lights,
    rushEvent,
    powerCutRect,
    weddingRect,
  };
}

export function getTile(map: CityMap, tx: number, ty: number): TileKind {
  if (tx < 0 || ty < 0 || tx >= map.cols || ty >= map.rows) return "building";
  return map.tiles[ty * map.cols + tx];
}

export function isWalkable(map: CityMap, x: number, y: number, radius = 0.28): boolean {
  const samples = [
    [x - radius, y - radius],
    [x + radius, y - radius],
    [x - radius, y + radius],
    [x + radius, y + radius],
  ];
  for (const [sx, sy] of samples) {
    const tx = Math.floor(sx);
    const ty = Math.floor(sy);
    if (getTile(map, tx, ty) === "building") return false;
    if (
      map.weddingRect &&
      sx >= map.weddingRect.x &&
      sx <= map.weddingRect.x + map.weddingRect.w &&
      sy >= map.weddingRect.y &&
      sy <= map.weddingRect.y + map.weddingRect.h
    ) {
      return false;
    }
  }
  return true;
}

export function findNearbyPlace(
  map: CityMap,
  px: number,
  py: number,
): PlaceDef | null {
  let best: PlaceDef | null = null;
  let bestDist = 1.95;
  for (const place of map.places) {
    if (place.id === "bus_stop") continue;
    const dx = px - (place.doorX + 0.5);
    const dy = py - (place.doorY + 0.4);
    const dist = Math.hypot(dx, dy);
    if (dist <= bestDist) {
      bestDist = dist;
      best = place;
    }
  }
  return best;
}

export function getPlaceCenter(map: CityMap, id: PlaceId | ActionablePlaceId): { x: number; y: number } {
  const p = map.places.find((pl) => pl.id === id) ?? map.places[0];
  return {
    x: p.tileX + p.width / 2,
    y: p.tileY + p.height / 2,
  };
}
