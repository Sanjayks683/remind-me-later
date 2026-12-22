import { PLAYER_SPEED_TILES } from "../rules/types";
import { isWalkable, type CityMap } from "./map";

export type PlayerState = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  facingX: number;
  facingY: number;
  stamina: number;
  exhausted: boolean;
  sprinting: boolean;
  stumbleRemaining: number;
  dogSlowed: boolean;
  walkCycle: number;
  target: { x: number; y: number } | null;
};

export type MoveInput = {
  dx: number;
  dy: number;
  sprint: boolean;
};

export function createPlayer(startX: number, startY: number): PlayerState {
  return {
    x: startX,
    y: startY,
    vx: 0,
    vy: 0,
    facingX: 0,
    facingY: 1,
    stamina: 1,
    exhausted: false,
    sprinting: false,
    stumbleRemaining: 0,
    dogSlowed: false,
    walkCycle: 0,
    target: null,
  };
}

export function stepPlayer(
  player: PlayerState,
  map: CityMap,
  input: MoveInput,
  dt: number,
): { moved: boolean } {
  if (player.stumbleRemaining > 0) {
    player.stumbleRemaining = Math.max(0, player.stumbleRemaining - dt);
    player.sprinting = false;
    player.vx = 0;
    player.vy = 0;
    return { moved: false };
  }

  let dirX = input.dx;
  let dirY = input.dy;

  if (Math.abs(dirX) > 0.05 || Math.abs(dirY) > 0.05) {
    player.target = null;
  } else if (player.target) {
    const tdx = player.target.x - player.x;
    const tdy = player.target.y - player.y;
    const dist = Math.hypot(tdx, tdy);
    if (dist < 0.22) {
      player.target = null;
    } else {
      dirX = tdx / dist;
      dirY = tdy / dist;
    }
  }

  const mag = Math.hypot(dirX, dirY);
  if (mag > 0.01) {
    dirX /= mag;
    dirY /= mag;
  }

  const moving = mag > 0.05;
  const wantsSprint = moving && input.sprint && !player.exhausted && player.stamina > 0.05;
  player.sprinting = wantsSprint;

  if (wantsSprint) {
    player.stamina = Math.max(0, player.stamina - 0.34 * dt);
    if (player.stamina <= 0.01) {
      player.exhausted = true;
    }
  } else {
    player.stamina = Math.min(1, player.stamina + (moving ? 0.16 : 0.28) * dt);
    if (player.exhausted && player.stamina >= 0.32) {
      player.exhausted = false;
    }
  }

  let speed = PLAYER_SPEED_TILES;
  if (player.sprinting) speed *= 1.48;
  if (player.dogSlowed) speed *= 0.72;

  player.vx = dirX * speed;
  player.vy = dirY * speed;

  if (moving) {
    player.facingX = dirX;
    player.facingY = dirY;
    player.walkCycle += dt * (player.sprinting ? 14 : 9);
  }

  const nextX = player.x + player.vx * dt;
  const nextY = player.y + player.vy * dt;

  let moved = false;
  if (isWalkable(map, nextX, player.y)) {
    if (Math.abs(nextX - player.x) > 0.0001) moved = true;
    player.x = nextX;
  }
  if (isWalkable(map, player.x, nextY)) {
    if (Math.abs(nextY - player.y) > 0.0001) moved = true;
    player.y = nextY;
  }

  return { moved };
}

export function triggerStumble(player: PlayerState, fromX: number, fromY: number, map: CityMap): void {
  if (player.stumbleRemaining > 0) return;
  player.stumbleRemaining = 1.0;
  const dx = player.x - fromX;
  const dy = player.y - fromY;
  const len = Math.hypot(dx, dy) || 1;
  const pushX = player.x + (dx / len) * 0.65;
  const pushY = player.y + (dy / len) * 0.65;
  if (isWalkable(map, pushX, pushY)) {
    player.x = pushX;
    player.y = pushY;
  }
}
