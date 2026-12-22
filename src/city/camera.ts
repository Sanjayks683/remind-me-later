import { GRID_COLS, GRID_ROWS } from "../rules/places";
import { TILE_SIZE } from "./map";

export type Camera = {
  x: number;
  y: number;
  shake: number;
};

export function createCamera(playerX: number, playerY: number): Camera {
  return {
    x: playerX * TILE_SIZE,
    y: playerY * TILE_SIZE,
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
): void {
  const worldW = GRID_COLS * TILE_SIZE;
  const worldH = GRID_ROWS * TILE_SIZE;

  const targetX = playerX * TILE_SIZE;
  const targetY = playerY * TILE_SIZE;
  const follow = 1 - Math.exp(-8 * dt);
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

  camera.shake = Math.max(0, camera.shake - dt * 18);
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
