import { GRID_COLS, GRID_ROWS } from "../rules/places";

export function computeTileSize(viewWidth: number): number {
  if (viewWidth <= 0) return 52;
  return Math.max(40, Math.min(72, Math.round(viewWidth / 20)));
}

export type Camera = {
  x: number;
  y: number;
  tileSize: number;
  shake: number;
};

export function createCamera(playerX: number, playerY: number, tileSize = 52): Camera {
  return {
    x: playerX * tileSize,
    y: playerY * tileSize,
    tileSize,
    shake: 0,
  };
}

export function stepCamera(
  camera: Camera,
  playerX: number,
  playerY: number,
  viewWidth: number,
  viewHeight: number,
  dt: number,
  reducedMotion = false,
): void {
  const newSize = computeTileSize(viewWidth);
  if (newSize !== camera.tileSize) {
    const ratio = newSize / camera.tileSize;
    camera.x *= ratio;
    camera.y *= ratio;
    camera.tileSize = newSize;
  }

  const worldW = GRID_COLS * camera.tileSize;
  const worldH = GRID_ROWS * camera.tileSize;

  const targetX = playerX * camera.tileSize;
  const targetY = playerY * camera.tileSize;
  const follow = reducedMotion ? 1 : 1 - Math.exp(-8 * dt);
  camera.x += (targetX - camera.x) * follow;
  camera.y += (targetY - camera.y) * follow;

  const halfW = viewWidth / 2;
  const halfH = viewHeight / 2;

  if (worldW <= viewWidth) {
    camera.x = worldW / 2;
  } else {
    camera.x = Math.max(halfW, Math.min(worldW - halfW, camera.x));
  }

  if (worldH <= viewHeight) {
    camera.y = worldH / 2;
  } else {
    camera.y = Math.max(halfH, Math.min(worldH - halfH, camera.y));
  }

  camera.shake = reducedMotion ? 0 : Math.max(0, camera.shake - dt * 22);
}

export function getCameraOffset(
  camera: Camera,
  viewWidth: number,
  viewHeight: number,
): { ox: number; oy: number } {
  const sx = camera.shake > 0 ? (Math.random() - 0.5) * camera.shake : 0;
  const sy = camera.shake > 0 ? (Math.random() - 0.5) * camera.shake : 0;
  return {
    ox: Math.round(viewWidth / 2 - camera.x + sx),
    oy: Math.round(viewHeight / 2 - camera.y + sy),
  };
}
