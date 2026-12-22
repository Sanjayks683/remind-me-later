import { TILE_SIZE, type CityMap } from "../city/map";
import type { PlayerState } from "../city/movement";
import type { AlleyDog, Vehicle } from "../city/traffic";
import type { PlaceDef } from "../rules/places";
import type { ActionablePlaceId, Run } from "../rules/types";
import { drawOverheadCables, type FlyingPacket } from "./cablesRenderer";
import { FONTS, PALETTE } from "./palette";

function isPlaceSecured(run: Run, id: PlaceDef["id"]): boolean {
  switch (id) {
    case "tea_stall":
      return run.phoneLocked;
    case "sim_shop":
      return run.sim === "blocked";
    case "bank":
      return run.bankFrozen;
    case "cyber_cafe":
      return run.email === "safe";
    case "home":
      return run.familyWarned;
    case "veg_cart":
      return run.hasItem;
    default:
      return false;
  }
}

function isPlaceLost(run: Run, id: PlaceDef["id"]): boolean {
  switch (id) {
    case "cyber_cafe":
      return run.email === "his";
    case "home":
      return run.chat === "his" && !run.familyWarned;
    case "sim_shop":
      return run.sim === "moved";
    case "bank":
      return run.upi === "his" && !run.bankFrozen;
    default:
      return false;
  }
}

function drawEye(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  openAmount: number,
  nowSec: number,
): void {
  const pulse = 1 + 0.08 * Math.sin(nowSec * 6);
  const w = 18 * pulse;
  const h = Math.max(2, 9 * openAmount);

  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = PALETTE.streetDeep;
  ctx.beginPath();
  ctx.arc(0, 0, 18, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = PALETTE.oxideStreet;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(-w, 0);
  ctx.quadraticCurveTo(0, -h * 1.4, w, 0);
  ctx.quadraticCurveTo(0, h * 1.4, -w, 0);
  ctx.closePath();
  ctx.fillStyle = PALETTE.oxideStreet;
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = PALETTE.streetDeep;
  ctx.beginPath();
  ctx.arc(0, 0, 4.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = PALETTE.white;
  ctx.beginPath();
  ctx.arc(1.6, -1.6, 1.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function renderCityScene(
  ctx: CanvasRenderingContext2D,
  viewWidth: number,
  viewHeight: number,
  ox: number,
  oy: number,
  map: CityMap,
  player: PlayerState,
  vehicles: Vehicle[],
  dog: AlleyDog,
  run: Run,
  nearbyPlace: PlaceDef | null,
  holdProgress: number,
  nowSec: number,
  packets: FlyingPacket[],
  introHighlightPlace: ActionablePlaceId | null,
): void {
  ctx.save();
  ctx.fillStyle = PALETTE.streetDeep;
  ctx.fillRect(0, 0, viewWidth, viewHeight);
  ctx.translate(ox, oy);

  // Tiles.
  const startCol = Math.max(0, Math.floor(-ox / TILE_SIZE) - 1);
  const endCol = Math.min(map.cols - 1, Math.ceil((viewWidth - ox) / TILE_SIZE) + 1);
  const startRow = Math.max(0, Math.floor(-oy / TILE_SIZE) - 1);
  const endRow = Math.min(map.rows - 1, Math.ceil((viewHeight - oy) / TILE_SIZE) + 1);

  for (let ty = startRow; ty <= endRow; ty += 1) {
    for (let tx = startCol; tx <= endCol; tx += 1) {
      const tile = map.tiles[ty * map.cols + tx];
      const px = tx * TILE_SIZE;
      const py = ty * TILE_SIZE;

      if (tile === "road") {
        ctx.fillStyle = PALETTE.road;
        ctx.fillRect(px, py, TILE_SIZE, TILE_SIZE);
      } else if (tile === "alley") {
        ctx.fillStyle = PALETTE.alley;
        ctx.fillRect(px, py, TILE_SIZE, TILE_SIZE);
      } else if (tile === "sidewalk") {
        ctx.fillStyle = PALETTE.sidewalk;
        ctx.fillRect(px, py, TILE_SIZE, TILE_SIZE);
        ctx.strokeStyle = "rgba(16, 38, 58, 0.35)";
        ctx.lineWidth = 1;
        ctx.strokeRect(px, py, TILE_SIZE, TILE_SIZE);
      } else {
        ctx.fillStyle = PALETTE.buildingRoof;
        ctx.fillRect(px, py, TILE_SIZE, TILE_SIZE);
      }
    }
  }

  // Painted lane dashes on main roads.
  ctx.fillStyle = "rgba(159, 179, 194, 0.28)";
  for (let tx = 0; tx < map.cols; tx += 2) {
    ctx.fillRect(tx * TILE_SIZE + 6, 12.45 * TILE_SIZE, TILE_SIZE * 0.85, 3);
    ctx.fillRect(tx * TILE_SIZE + 6, 28.45 * TILE_SIZE, TILE_SIZE * 0.85, 3);
  }
  for (let ty = 0; ty < map.rows; ty += 2) {
    ctx.fillRect(20.95 * TILE_SIZE, ty * TILE_SIZE + 6, 3, TILE_SIZE * 0.85);
    ctx.fillRect(38.95 * TILE_SIZE, ty * TILE_SIZE + 6, 3, TILE_SIZE * 0.85);
  }

  // Streetlight warm pools.
  for (const lamp of map.lights) {
    const lx = lamp.x * TILE_SIZE;
    const ly = lamp.y * TILE_SIZE;
    const grad = ctx.createRadialGradient(lx, ly, 4, lx, ly, 78);
    grad.addColorStop(0, "rgba(242, 183, 5, 0.14)");
    grad.addColorStop(1, "rgba(242, 183, 5, 0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(lx, ly, 78, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = PALETTE.signYellow;
    ctx.beginPath();
    ctx.arc(lx, ly, 3, 0, Math.PI * 2);
    ctx.fill();
  }

  // Wedding procession event blocking a main road lane in Rush Hour.
  if (map.weddingRect) {
    const wr = map.weddingRect;
    const rx = wr.x * TILE_SIZE;
    const ry = wr.y * TILE_SIZE;
    const rw = wr.w * TILE_SIZE;
    const rh = wr.h * TILE_SIZE;
    ctx.fillStyle = "rgba(138, 28, 18, 0.45)";
    ctx.fillRect(rx, ry, rw, rh);
    ctx.strokeStyle = PALETTE.signYellow;
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.strokeRect(rx + 2, ry + 2, rw - 4, rh - 4);
    ctx.setLineDash([]);
    ctx.font = `600 13px ${FONTS.sign}`;
    ctx.fillStyle = PALETTE.signYellow;
    ctx.textAlign = "center";
    ctx.fillText("BARAT — TAKE ALLEY", rx + rw / 2, ry + rh / 2 + 4);
  }

  // Background neighborhood blocks.
  for (const b of map.decorBlocks) {
    const bx = b.x * TILE_SIZE;
    const by = b.y * TILE_SIZE;
    const bw = b.w * TILE_SIZE;
    const bh = b.h * TILE_SIZE;
    ctx.fillStyle = PALETTE.buildingRoof;
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = PALETTE.buildingWall;
    ctx.fillRect(bx, by + bh - 14, bw, 14);
    ctx.strokeStyle = "rgba(11, 27, 41, 0.8)";
    ctx.lineWidth = 2;
    ctx.strokeRect(bx, by, bw, bh);
  }

  // Playable buildings and hand-painted signs.
  for (const place of map.places) {
    if (place.id === "bus_stop") {
      const bx = place.tileX * TILE_SIZE;
      const by = place.tileY * TILE_SIZE;
      ctx.fillStyle = "rgba(159, 179, 194, 0.16)";
      ctx.fillRect(bx, by, place.width * TILE_SIZE, 16);
      ctx.strokeStyle = PALETTE.quietBlue;
      ctx.lineWidth = 2;
      ctx.strokeRect(bx, by, place.width * TILE_SIZE, 16);
      ctx.font = `600 11px ${FONTS.mono}`;
      ctx.fillStyle = PALETTE.quietBlue;
      ctx.textAlign = "center";
      ctx.fillText("BUS STOP", bx + (place.width * TILE_SIZE) / 2, by + 12);
      continue;
    }

    const bx = place.tileX * TILE_SIZE;
    const by = place.tileY * TILE_SIZE;
    const bw = place.width * TILE_SIZE;
    const bh = place.height * TILE_SIZE;

    const secured = isPlaceSecured(run, place.id);
    const lost = isPlaceLost(run, place.id);
    const isNear = nearbyPlace?.id === place.id;
    const simLunchClosed =
      place.id === "sim_shop" &&
      run.simLunchWindow !== null &&
      run.time >= run.simLunchWindow[0] &&
      run.time <= run.simLunchWindow[1];

    const flicker = lost && Math.sin(nowSec * 21 + place.tileX) > 0.72;
    const signLit = !lost || flicker;

    // Warm storefront glow on sidewalk when lit.
    if (signLit && !simLunchClosed) {
      const dx = (place.doorX + 0.5) * TILE_SIZE;
      const dy = (place.doorY + 0.4) * TILE_SIZE;
      const g = ctx.createRadialGradient(dx, dy, 6, dx, dy, isNear ? 76 : 58);
      g.addColorStop(
        0,
        secured ? "rgba(54, 168, 116, 0.25)" : "rgba(242, 183, 5, 0.24)",
      );
      g.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(dx, dy, isNear ? 76 : 58, 0, Math.PI * 2);
      ctx.fill();
    }

    // Building mass.
    ctx.fillStyle = lost ? PALETTE.buildingDark : PALETTE.buildingRoof;
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = lost ? "#0E1D2B" : PALETTE.buildingWall;
    ctx.fillRect(bx, by + bh - 20, bw, 20);
    ctx.strokeStyle = isNear
      ? PALETTE.signYellow
      : secured
        ? PALETTE.safeGlow
        : "rgba(11, 27, 41, 0.9)";
    ctx.lineWidth = isNear ? 3 : 2;
    ctx.strokeRect(bx, by, bw, bh);

    // Doorway mat.
    const matX = place.doorX * TILE_SIZE + 8;
    const matY = by + bh - 6;
    ctx.fillStyle = secured
      ? PALETTE.safeGreen
      : simLunchClosed
        ? "#524B42"
        : lost
          ? "#3B1D1B"
          : PALETTE.signYellow;
    ctx.fillRect(matX, matY, TILE_SIZE - 16, 12);

    // Painted SIM shop recharge counters.
    if (place.id === "sim_shop") {
      const cw = (bw - 18) / 3;
      for (let i = 0; i < 3; i += 1) {
        const cx = bx + 6 + i * (cw + 3);
        const cy = by + bh - 18;
        ctx.fillStyle = simLunchClosed ? "#2A343D" : PALETTE.signYellow;
        ctx.fillRect(cx, cy, cw, 12);
        ctx.font = `600 10px ${FONTS.mono}`;
        ctx.fillStyle = simLunchClosed ? PALETTE.quietBlue : PALETTE.ink;
        ctx.textAlign = "center";
        ctx.fillText(`₹${run.simCounters[i]}`, cx + cw / 2, cy + 9.5);
      }
    }

    // Hand-painted overhead signboard.
    const signBg = secured
      ? PALETTE.safeGreen
      : lost && !flicker
        ? PALETTE.signDark
        : PALETTE.signYellow;
    const signFg = secured
      ? PALETTE.white
      : lost && !flicker
        ? "#647483"
        : PALETTE.ink;
    const signW = Math.max(bw - 8, 92);
    const signX = bx + (bw - signW) / 2;
    const signY = by + 10;

    ctx.fillStyle = signBg;
    ctx.fillRect(signX, signY, signW, 28);
    ctx.strokeStyle = lost && !flicker ? "#1C2935" : PALETTE.ink;
    ctx.lineWidth = 2;
    ctx.strokeRect(signX, signY, signW, 28);

    ctx.font = `400 15px ${FONTS.sign}`;
    ctx.fillStyle = signFg;
    ctx.textAlign = "center";
    ctx.fillText(place.signLabel, signX + signW / 2, signY + 20);

    // Short status tag below sign when secured or closed.
    ctx.font = `600 11px ${FONTS.mono}`;
    ctx.textAlign = "center";
    if (secured) {
      ctx.fillStyle = PALETTE.safeGlow;
      ctx.fillText("SECURED", bx + bw / 2, by + 56);
    } else if (simLunchClosed) {
      ctx.fillStyle = PALETTE.oxideStreet;
      ctx.fillText("LUNCH", bx + bw / 2, by + 56);
    } else if (lost) {
      ctx.fillStyle = PALETTE.oxideStreet;
      ctx.fillText("BREACHED", bx + bw / 2, by + 56);
    } else if (place.id === "tea_stall" && run.lockWaiting) {
      ctx.fillStyle = PALETTE.signYellow;
      ctx.fillText("LOCK WAITING", bx + bw / 2, by + 56);
    } else {
      ctx.fillStyle = PALETTE.quietBlue;
      ctx.fillText(place.shortLabel.toUpperCase(), bx + bw / 2, by + 56);
    }
  }

  // Vehicles (autos and buses).
  for (const v of vehicles) {
    ctx.save();
    ctx.translate(v.x * TILE_SIZE, v.y * TILE_SIZE);
    const angle = v.axis === "h" ? (v.vx > 0 ? 0 : Math.PI) : v.vy > 0 ? Math.PI / 2 : -Math.PI / 2;
    ctx.rotate(angle);
    const lw = v.length * TILE_SIZE;
    const ww = v.width * TILE_SIZE;

    ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
    ctx.fillRect(-lw / 2 + 2, -ww / 2 + 4, lw, ww);

    ctx.fillStyle = v.kind === "bus" ? PALETTE.busBody : PALETTE.autoBody;
    ctx.fillRect(-lw / 2, -ww / 2, lw, ww);
    if (v.kind === "auto") {
      ctx.fillStyle = "#1E6B4A";
      ctx.fillRect(-lw / 2 + 4, -ww / 2 + 3, lw * 0.55, ww - 6);
    } else {
      ctx.fillStyle = "rgba(255, 255, 255, 0.25)";
      ctx.fillRect(-lw / 2 + 8, -ww / 2 + 4, lw - 22, 6);
    }

    // Headlight beam.
    const beam = ctx.createLinearGradient(lw / 2, 0, lw / 2 + 52, 0);
    beam.addColorStop(0, "rgba(255, 244, 180, 0.36)");
    beam.addColorStop(1, "rgba(255, 244, 180, 0)");
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(lw / 2, -ww * 0.35);
    ctx.lineTo(lw / 2 + 52, -ww * 0.85);
    ctx.lineTo(lw / 2 + 52, ww * 0.85);
    ctx.lineTo(lw / 2, ww * 0.35);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // Alley dog.
  {
    const dx = dog.x * TILE_SIZE;
    const dy = dog.y * TILE_SIZE;
    ctx.fillStyle = PALETTE.dogCoat;
    ctx.beginPath();
    ctx.ellipse(dx, dy, 10, 7, 0, 0, Math.PI * 2);
    ctx.fill();
    if (dog.active) {
      ctx.strokeStyle = PALETTE.oxideStreet;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(dx, dy, 14 + Math.sin(dog.wag) * 2, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // Player silhouette with flowing yellow scarf and carried item.
  {
    const px = player.x * TILE_SIZE;
    const py = player.y * TILE_SIZE;
    const bob = Math.sin(player.walkCycle) * 2;

    // Ground shadow.
    ctx.fillStyle = "rgba(0, 0, 0, 0.38)";
    ctx.beginPath();
    ctx.ellipse(px, py + 11, 13, 6, 0, 0, Math.PI * 2);
    ctx.fill();

    // Flowing yellow scarf behind facing vector.
    const sx = px - player.facingX * 14 + Math.sin(nowSec * 10) * 3;
    const sy = py - player.facingY * 14 + Math.cos(nowSec * 8) * 2;
    ctx.strokeStyle = PALETTE.signYellow;
    ctx.lineWidth = 6;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(px, py - 2);
    ctx.quadraticCurveTo((px + sx) / 2, (py + sy) / 2 + 4, sx, sy);
    ctx.stroke();

    // Body.
    ctx.fillStyle = player.stumbleRemaining > 0 ? PALETTE.oxideStreet : "#203D58";
    ctx.beginPath();
    ctx.arc(px, py + bob, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = PALETTE.signYellow;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Head.
    ctx.fillStyle = PALETTE.white;
    ctx.beginPath();
    ctx.arc(px, py - 7 + bob, 6.5, 0, Math.PI * 2);
    ctx.fill();

    // Carried proof item in hand.
    if (run.hasItem) {
      ctx.fillStyle = PALETTE.safeGlow;
      ctx.beginPath();
      ctx.arc(px + 13, py + bob, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = PALETTE.white;
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }

    // Stamina ring when sprinting or recovering.
    if (player.stamina < 0.99) {
      ctx.strokeStyle = "rgba(159, 179, 194, 0.25)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(px, py, 22, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = player.exhausted ? PALETTE.oxideStreet : PALETTE.signYellow;
      ctx.beginPath();
      ctx.arc(px, py, 22, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * player.stamina);
      ctx.stroke();
    }

    // Radial hold progress ring while acting at a building.
    if (holdProgress > 0) {
      ctx.strokeStyle = PALETTE.white;
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.arc(px, py, 29, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, holdProgress));
      ctx.stroke();
    }
  }

  // Overhead cables and flying OTP packets.
  drawOverheadCables(ctx, map, run, nowSec, packets, introHighlightPlace);

  // Prediction eye over the building the AI expects you to visit next (Night 2+ / other modes).
  if (run.ownerPrediction && run.thiefPhase !== "idle") {
    const target = map.places.find((p) => p.id === run.ownerPrediction);
    if (target) {
      drawEye(
        ctx,
        (target.tileX + target.width / 2) * TILE_SIZE,
        target.tileY * TILE_SIZE - 14,
        1,
        nowSec,
      );
    }
  }

  // Rush Hour power cut overlay on one inner district.
  if (map.powerCutRect) {
    const pc = map.powerCutRect;
    ctx.fillStyle = "rgba(5, 11, 18, 0.56)";
    ctx.fillRect(
      pc.x * TILE_SIZE,
      pc.y * TILE_SIZE,
      pc.w * TILE_SIZE,
      pc.h * TILE_SIZE,
    );
  }

  ctx.restore();

  // Gentle edge-vignette when battery drops low.
  if (run.battery < 7) {
    const pulse = 0.25 + 0.16 * Math.abs(Math.sin(nowSec * (run.battery < 4 ? 7 : 3.5)));
    const vig = ctx.createRadialGradient(
      viewWidth / 2,
      viewHeight / 2,
      Math.min(viewWidth, viewHeight) * 0.3,
      viewWidth / 2,
      viewHeight / 2,
      Math.max(viewWidth, viewHeight) * 0.72,
    );
    vig.addColorStop(0, "rgba(0,0,0,0)");
    vig.addColorStop(1, `rgba(138, 28, 18, ${pulse})`);
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, viewWidth, viewHeight);
  }
}
