import { PLAYER_SPEED_TILES } from "../rules/types";
import type { CityMap } from "./map";
import type { Point } from "./pathing";
import { resolveWalls } from "./physics";

export const PLAYER_RADIUS = 0.28;
export const PLAYER_MASS = 1.4;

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
  path: Point[];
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
    path: [],
  };
}

const ACCELERATION = 30;
const BRAKING = 24;
const SLIDE_FRICTION = 6.5;

export function stepPlayer(player: PlayerState, map: CityMap, input: MoveInput, dt: number): void {
  let wantX = 0;
  let wantY = 0;

  if (player.stumbleRemaining > 0) {
    // Knocked down: no control, the body slides on the wet road until friction wins.
    player.stumbleRemaining = Math.max(0, player.stumbleRemaining - dt);
    player.sprinting = false;
    const speed = Math.hypot(player.vx, player.vy);
    const keep = speed > 0 ? Math.max(0, speed - SLIDE_FRICTION * dt) / speed : 0;
    player.vx *= keep;
    player.vy *= keep;
  } else {
    let dirX = input.dx;
    let dirY = input.dy;
    let arriving = Infinity;
    if (Math.abs(dirX) > 0.05 || Math.abs(dirY) > 0.05) {
      player.path.length = 0;
    } else if (player.path.length > 0) {
      const target = player.path[0];
      const tx = target.x - player.x;
      const ty = target.y - player.y;
      const dist = Math.hypot(tx, ty);
      if (dist < (player.path.length > 1 ? 0.35 : 0.14)) player.path.shift();
      else {
        dirX = tx / dist;
        dirY = ty / dist;
        // Ease off in time to stop on the spot that was clicked.
        if (player.path.length === 1) arriving = Math.sqrt(2 * BRAKING * 0.7 * dist);
      }
    }

    const mag = Math.hypot(dirX, dirY);
    const moving = mag > 0.05;
    if (moving) {
      dirX /= mag;
      dirY /= mag;
    }

    player.sprinting = moving && input.sprint && !player.exhausted && player.stamina > 0.05;
    if (player.sprinting) {
      player.stamina = Math.max(0, player.stamina - 0.34 * dt);
      if (player.stamina <= 0.01) player.exhausted = true;
    } else {
      player.stamina = Math.min(1, player.stamina + (moving ? 0.16 : 0.28) * dt);
      if (player.exhausted && player.stamina >= 0.32) player.exhausted = false;
    }

    let top = PLAYER_SPEED_TILES;
    if (player.sprinting) top *= 1.48;
    if (player.dogSlowed) top *= 0.72;
    top = Math.min(top, arriving);
    wantX = moving ? dirX * top : 0;
    wantY = moving ? dirY * top : 0;

    const dvx = wantX - player.vx;
    const dvy = wantY - player.vy;
    const dv = Math.hypot(dvx, dvy);
    const limit = (moving ? ACCELERATION : BRAKING) * dt;
    const scale = dv > limit ? limit / dv : 1;
    player.vx += dvx * scale;
    player.vy += dvy * scale;

    if (moving) {
      const turn = 1 - Math.exp(-14 * dt);
      player.facingX += (dirX - player.facingX) * turn;
      player.facingY += (dirY - player.facingY) * turn;
      const fl = Math.hypot(player.facingX, player.facingY) || 1;
      player.facingX /= fl;
      player.facingY /= fl;
    }
  }

  // Small substeps so a sprint can't tunnel through a corner on a slow frame.
  const steps = Math.max(1, Math.ceil((Math.hypot(player.vx, player.vy) * dt) / 0.12));
  for (let i = 0; i < steps; i += 1) {
    player.x += (player.vx * dt) / steps;
    player.y += (player.vy * dt) / steps;
    resolveWalls(map, player, PLAYER_RADIUS);
  }
  player.x = Math.max(PLAYER_RADIUS, Math.min(map.cols - PLAYER_RADIUS, player.x));
  player.y = Math.max(PLAYER_RADIUS, Math.min(map.rows - PLAYER_RADIUS, player.y));

  player.walkCycle += Math.hypot(player.vx, player.vy) * dt * 2.05;
}

export function knockDown(player: PlayerState, vx: number, vy: number): void {
  if (player.stumbleRemaining > 0) return;
  player.stumbleRemaining = 1.0;
  player.path.length = 0;
  player.vx = vx;
  player.vy = vy;
}
