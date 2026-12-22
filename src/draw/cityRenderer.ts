import { type CityMap } from "../city/map";
import type { PlayerState } from "../city/movement";
import type { AlleyDog, Vehicle } from "../city/traffic";
import type { PlaceDef } from "../rules/places";
import type { ActionablePlaceId, PlaceId, Run } from "../rules/types";
import { drawOverheadCables, type FlyingPacket } from "./cablesRenderer";
import { FONTS, PALETTE } from "./palette";

export type RenderExtras = {
  tileSize: number;
  lostAt: Partial<Record<PlaceId, number>>;
  eyeOpenProgress: number;
  activeSimCounter: number | null;
  showFirstTeaHint: boolean;
  scarfTrail: Array<{ x: number; y: number }>;
  reducedMotion: boolean;
  actionLabel: string | null;
  showQuickCodeHint: boolean;
};

function isPlaceSecured(run: Run, id: PlaceId): boolean {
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

export function isPlaceLost(run: Run, id: PlaceId): boolean {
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
): void {
  const clamped = Math.max(0.05, Math.min(1, openAmount));
  const w = 18;
  const h = 9 * clamped;

  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = PALETTE.building;
  ctx.beginPath();
  ctx.arc(0, 0, 19, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = PALETTE.pale;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(-w, 0);
  if (clamped < 0.14) {
    ctx.lineTo(w, 0);
    ctx.stroke();
  } else {
    ctx.quadraticCurveTo(0, -h * 1.45, w, 0);
    ctx.quadraticCurveTo(0, h * 1.45, -w, 0);
    ctx.closePath();
    ctx.fillStyle = PALETTE.paper;
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = PALETTE.ink;
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(2, 4.8 * clamped), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawShutter(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  ctx.fillStyle = "#122334";
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = "#2A435B";
  ctx.lineWidth = 1.5;
  for (let sy = y + 6; sy < y + h; sy += 6) {
    ctx.beginPath();
    ctx.moveTo(x, sy);
    ctx.lineTo(x + w, sy);
    ctx.stroke();
  }
}

function drawPaintedSign(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  width: number,
  label: string,
  tiltDeg: number,
  isDark: boolean,
  isSecured: boolean,
  isNear: boolean,
): void {
  const h = 30;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((tiltDeg * Math.PI) / 180);

  // Hand-painted offset drop shadow in #8A1C12 when lit.
  if (!isDark) {
    ctx.fillStyle = isSecured ? PALETTE.safePaper : PALETTE.loss;
    ctx.fillRect(-width / 2 + 2, -h / 2 + 2, width, h);
  }

  ctx.fillStyle = isDark ? "#132332" : isSecured ? PALETTE.safePaper : PALETTE.sign;
  ctx.fillRect(-width / 2, -h / 2, width, h);

  ctx.strokeStyle = isSecured ? PALETTE.safe : isNear ? PALETTE.pale : PALETTE.ink;
  ctx.lineWidth = isNear || isSecured ? 2.5 : 1.8;
  ctx.strokeRect(-width / 2, -h / 2, width, h);

  ctx.font = `400 21px ${FONTS.sign}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = isDark ? "#445B70" : isSecured ? PALETTE.pale : PALETTE.ink;
  ctx.fillText(label, 0, 2);

  ctx.restore();
}

function drawPlaceDetails(
  ctx: CanvasRenderingContext2D,
  place: PlaceDef,
  bx: number,
  by: number,
  bw: number,
  bh: number,
  run: Run,
  nowSec: number,
  isDark: boolean,
  activeSimCounter: number | null,
  reducedMotion: boolean,
): void {
  if (place.id === "tea_stall" && !isDark) {
    // Kettle, steam wisps, and borrowed phone on counter.
    ctx.fillStyle = "#2A4761";
    ctx.fillRect(bx + 12, by + bh - 18, bw - 24, 8);
    ctx.fillStyle = PALETTE.quiet;
    ctx.beginPath();
    ctx.arc(bx + 26, by + bh - 22, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = PALETTE.sign;
    ctx.fillRect(bx + bw - 34, by + bh - 26, 10, 14);
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(bx + bw - 34, by + bh - 26, 10, 14);

    if (!reducedMotion) {
      ctx.strokeStyle = "rgba(234, 240, 244, 0.45)";
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 2; i += 1) {
        const rise = ((nowSec * 16 + i * 9) % 18);
        ctx.beginPath();
        ctx.arc(bx + 24 + i * 6, by + bh - 30 - rise, 3, 0, Math.PI);
        ctx.stroke();
      }
    }
  } else if (place.id === "sim_shop") {
    const gap = 5;
    const cw = (bw - gap * 4) / 3;
    const cooldown = run.time < run.simWrongCooldownUntil;
    const lunch =
      run.simLunchWindow !== null &&
      run.time >= run.simLunchWindow[0] &&
      run.time <= run.simLunchWindow[1];
    for (let i = 0; i < 3; i += 1) {
      const cx = bx + gap + i * (cw + gap);
      const cy = by + bh - 24;
      const highlighted = activeSimCounter === i;

      // Floor light pad in front of the active counter.
      if (highlighted && !cooldown && !lunch) {
        ctx.fillStyle = "rgba(242, 183, 5, 0.28)";
        ctx.fillRect(cx, by + bh + 2, cw, 22);
      }

      if (cooldown || lunch || isDark) {
        drawShutter(ctx, cx, cy, cw, 20);
      } else {
        ctx.fillStyle = highlighted ? PALETTE.sign : PALETTE.buildingFacade;
        ctx.fillRect(cx, cy, cw, 20);
        ctx.strokeStyle = highlighted ? PALETTE.ink : PALETTE.sign;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(cx, cy, cw, 20);
        ctx.font = `500 15px ${FONTS.mono}`;
        ctx.fillStyle = highlighted ? PALETTE.ink : PALETTE.pale;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(`₹${run.simCounters[i]}`, cx + cw / 2, cy + 10.5);
      }
    }
  } else if (place.id === "bank") {
    // ATM recess and red help phone beside it.
    ctx.fillStyle = isDark ? "#0D1B28" : "#183956";
    ctx.fillRect(bx + 18, by + bh - 26, 30, 22);
    ctx.fillStyle = isDark ? "#233648" : PALETTE.window;
    ctx.fillRect(bx + 23, by + bh - 22, 20, 9);
    // Red help phone.
    ctx.fillStyle = PALETTE.attack;
    ctx.fillRect(bx + 56, by + bh - 24, 10, 16);
  } else if (place.id === "cyber_cafe" && !isDark) {
    // Cool blue screen glow in the window.
    ctx.fillStyle = "#4DA6D6";
    ctx.fillRect(bx + 16, by + bh - 24, 24, 12);
    ctx.fillRect(bx + 50, by + bh - 24, 24, 12);
    ctx.fillStyle = "rgba(77, 166, 214, 0.22)";
    ctx.fillRect(bx + 12, by + bh - 28, 66, 20);
  } else if (place.id === "home") {
    // Lit doorway frame and Amma (the ONLY character with a visible face).
    const dx = bx + bw / 2 - 14;
    const dy = by + bh - 28;
    ctx.fillStyle = isDark ? "#0D1B28" : PALETTE.window;
    ctx.fillRect(dx, dy, 28, 28);
    if (!isDark) {
      // Amma silhouette + gentle face dots.
      ctx.fillStyle = "#6B2D2C";
      ctx.beginPath();
      ctx.arc(dx + 14, dy + 22, 9, Math.PI, 0);
      ctx.fill();
      ctx.fillStyle = "#E8B98D";
      ctx.beginPath();
      ctx.arc(dx + 14, dy + 11, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = PALETTE.ink;
      ctx.fillRect(dx + 11.5, dy + 10, 1.8, 1.8);
      ctx.fillRect(dx + 15, dy + 10, 1.8, 1.8);
      ctx.fillRect(dx + 13, dy + 13.5, 2.2, 1.1);
    }
  } else if (place.id === "helpline") {
    // Small roof canopy and receiver.
    ctx.fillStyle = isDark ? "#132332" : PALETTE.buildingFacade;
    ctx.fillRect(bx + 8, by + bh - 26, bw - 16, 10);
    ctx.strokeStyle = isDark ? "#445B70" : PALETTE.pale;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(bx + bw / 2, by + bh - 12, 7, Math.PI * 0.15, Math.PI * 0.85);
    ctx.stroke();
  }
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
  extras: RenderExtras,
): void {
  const tileSize = extras.tileSize;
  ctx.save();
  ctx.fillStyle = PALETTE.street;
  ctx.fillRect(0, 0, viewWidth, viewHeight);
  ctx.translate(ox, oy);

  const startCol = Math.max(0, Math.floor(-ox / tileSize) - 1);
  const endCol = Math.min(map.cols - 1, Math.ceil((viewWidth - ox) / tileSize) + 1);
  const startRow = Math.max(0, Math.floor(-oy / tileSize) - 1);
  const endRow = Math.min(map.rows - 1, Math.ceil((viewHeight - oy) / tileSize) + 1);

  for (let ty = startRow; ty <= endRow; ty += 1) {
    for (let tx = startCol; tx <= endCol; tx += 1) {
      const tile = map.tiles[ty * map.cols + tx];
      const px = tx * tileSize;
      const py = ty * tileSize;

      if (tile === "road") {
        ctx.fillStyle = PALETTE.road;
        ctx.fillRect(px, py, tileSize, tileSize);
      } else if (tile === "alley") {
        ctx.fillStyle = PALETTE.building;
        ctx.fillRect(px, py, tileSize, tileSize);
      } else if (tile === "sidewalk") {
        ctx.fillStyle = PALETTE.pavement;
        ctx.fillRect(px, py, tileSize, tileSize);
        ctx.strokeStyle = "rgba(16, 38, 58, 0.35)";
        ctx.lineWidth = 1;
        ctx.strokeRect(px, py, tileSize, tileSize);
      } else {
        ctx.fillStyle = PALETTE.building;
        ctx.fillRect(px, py, tileSize, tileSize);
      }
    }
  }

  // Road dashes.
  ctx.fillStyle = "rgba(159, 179, 194, 0.25)";
  for (let tx = 0; tx < map.cols; tx += 2) {
    ctx.fillRect(tx * tileSize + 4, 12.45 * tileSize, tileSize * 0.85, 2.5);
    ctx.fillRect(tx * tileSize + 4, 28.45 * tileSize, tileSize * 0.85, 2.5);
  }
  for (let ty = 0; ty < map.rows; ty += 2) {
    ctx.fillRect(20.95 * tileSize, ty * tileSize + 4, 2.5, tileSize * 0.85);
    ctx.fillRect(38.95 * tileSize, ty * tileSize + 4, 2.5, tileSize * 0.85);
  }

  // Wedding roadblock in Rush Hour.
  if (map.weddingRect) {
    const wr = map.weddingRect;
    const rx = wr.x * tileSize;
    const ry = wr.y * tileSize;
    const rw = wr.w * tileSize;
    const rh = wr.h * tileSize;
    ctx.fillStyle = "rgba(138, 28, 18, 0.45)";
    ctx.fillRect(rx, ry, rw, rh);
    ctx.strokeStyle = PALETTE.window;
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.strokeRect(rx + 2, ry + 2, rw - 4, rh - 4);
    ctx.setLineDash([]);
    ctx.font = `600 15px ${FONTS.ui}`;
    ctx.fillStyle = PALETTE.pale;
    ctx.textAlign = "center";
    ctx.fillText("Road blocked — use the alley", rx + rw / 2, ry + rh / 2 + 5);
  }

  // Non-usable neighborhood buildings: flat blocks, roofline, and a few lit windows.
  for (const b of map.decorBlocks) {
    const bx = b.x * tileSize;
    const by = b.y * tileSize;
    const bw = b.w * tileSize;
    const bh = b.h * tileSize;
    ctx.fillStyle = PALETTE.building;
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = PALETTE.buildingFacade;
    ctx.fillRect(bx, by + bh - 18, bw, 18);
    ctx.strokeStyle = "#1B344D";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.lineTo(bx + bw, by);
    ctx.stroke();

    // Spare warm windows.
    ctx.fillStyle = PALETTE.window;
    for (let wx = bx + 14; wx < bx + bw - 18; wx += 32) {
      if (((wx + by) / 17) % 3 > 1) {
        ctx.fillRect(wx, by + bh - 13, 10, 7);
      }
    }
  }

  // Usable places.
  for (const place of map.places) {
    if (place.id === "bus_stop") {
      const bx = place.tileX * tileSize;
      const by = place.tileY * tileSize;
      ctx.strokeStyle = PALETTE.quiet;
      ctx.lineWidth = 2;
      ctx.strokeRect(bx, by, place.width * tileSize, 12);
      continue;
    }

    const bx = place.tileX * tileSize;
    const by = place.tileY * tileSize;
    const bw = place.width * tileSize;
    const bh = place.height * tileSize;

    // Vegetable cart: no sign, three heaps in different greens and shapes.
    if (place.id === "veg_cart") {
      const cx = bx + bw / 2;
      const cy = by + bh / 2;
      const pool = ctx.createRadialGradient(cx, cy + 16, 4, cx, cy + 16, tileSize * 1.45);
      pool.addColorStop(0, "rgba(242, 183, 5, 0.2)");
      pool.addColorStop(1, "rgba(242, 183, 5, 0)");
      ctx.fillStyle = pool;
      ctx.beginPath();
      ctx.arc(cx, cy + 16, tileSize * 1.45, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#4A3625";
      ctx.fillRect(bx + 6, by + 16, bw - 12, bh - 20);
      ctx.strokeStyle = nearbyPlace?.id === "veg_cart" ? PALETTE.sign : PALETTE.ink;
      ctx.lineWidth = 2;
      ctx.strokeRect(bx + 6, by + 16, bw - 12, bh - 20);

      // Three produce heaps in distinct greens and shapes.
      ctx.fillStyle = "#3E8E5A";
      ctx.beginPath();
      ctx.arc(bx + bw * 0.28, by + bh * 0.56, 13, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#6BB36B";
      ctx.beginPath();
      ctx.moveTo(bx + bw * 0.52, by + bh * 0.34);
      ctx.lineTo(bx + bw * 0.68, by + bh * 0.72);
      ctx.lineTo(bx + bw * 0.38, by + bh * 0.72);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = "#1E6B4A";
      ctx.beginPath();
      ctx.ellipse(bx + bw * 0.76, by + bh * 0.56, 11, 15, 0.2, 0, Math.PI * 2);
      ctx.fill();

      if (nearbyPlace?.id === "veg_cart" && extras.actionLabel) {
        ctx.font = `600 15px ${FONTS.ui}`;
        ctx.fillStyle = PALETTE.pale;
        ctx.textAlign = "center";
        ctx.fillText(extras.actionLabel, cx, by + bh + 22);
      }
      continue;
    }

    const secured = isPlaceSecured(run, place.id);
    const lost = isPlaceLost(run, place.id);
    const isNear = nearbyPlace?.id === place.id;
    const lostSince = extras.lostAt[place.id];

    // 600ms 3-flicker die-out when taken (instant dark with reduced motion).
    let isDark = lost;
    if (lost && !extras.reducedMotion && lostSince !== undefined) {
      const elapsed = nowSec - lostSince;
      if (elapsed >= 0 && elapsed < 0.6) {
        const phase = Math.floor((elapsed / 0.6) * 6);
        isDark = phase % 2 === 1;
      }
    }

    // Soft yellow pavement light pool only when lit.
    if (!isDark) {
      const px = (place.doorX + 0.5) * tileSize;
      const py = by + bh + 12;
      const r = isNear ? tileSize * 1.9 : tileSize * 1.45;
      const pool = ctx.createRadialGradient(px, py, 6, px, py, r);
      pool.addColorStop(0, secured ? "rgba(127, 214, 164, 0.24)" : "rgba(242, 183, 5, 0.25)");
      pool.addColorStop(1, "rgba(242, 183, 5, 0)");
      ctx.fillStyle = pool;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Building mass.
    ctx.fillStyle = PALETTE.building;
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = isDark ? "#0D1A26" : PALETTE.buildingFacade;
    ctx.fillRect(bx, by + bh - 26, bw, 26);

    if (isDark && place.id !== "sim_shop") {
      drawShutter(ctx, bx + 10, by + bh - 24, bw - 20, 22);
    }

    if (secured) {
      ctx.strokeStyle = PALETTE.safe;
      ctx.lineWidth = 3;
      ctx.strokeRect(bx, by, bw, bh);
    } else if (isNear) {
      ctx.strokeStyle = PALETTE.sign;
      ctx.lineWidth = 2.5;
      ctx.strokeRect(bx, by, bw, bh);
    }

    drawPlaceDetails(
      ctx,
      place,
      bx,
      by,
      bw,
      bh,
      run,
      nowSec,
      isDark,
      extras.activeSimCounter,
      extras.reducedMotion,
    );

    // Painted tilted signboard.
    if (place.signLabel) {
      const tilt = ((place.tileX % 3) - 1) * 0.7;
      const signW = Math.min(bw + 16, Math.max(88, place.signLabel.length * 14 + 28));
      drawPaintedSign(
        ctx,
        bx + bw / 2,
        by + 20,
        signW,
        place.signLabel,
        tilt,
        isDark,
        secured,
        isNear,
      );
    }

    // Painted tick when secured (colour-blind friendly shape).
    if (secured) {
      const tx = bx + bw - 14;
      const ty = by + 12;
      ctx.strokeStyle = PALETTE.safe;
      ctx.lineWidth = 3;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(tx - 6, ty);
      ctx.lineTo(tx - 1, ty + 5);
      ctx.lineTo(tx + 7, ty - 5);
      ctx.stroke();
    }

    // On-canvas contextual action label under the sign when near.
    if (isNear && extras.actionLabel) {
      ctx.font = `600 15px ${FONTS.ui}`;
      ctx.textAlign = "center";
      const tw = ctx.measureText(extras.actionLabel).width + 16;
      const lx = bx + bw / 2;
      const ly = by + bh + 28;
      ctx.fillStyle = PALETTE.building;
      ctx.fillRect(lx - tw / 2, ly - 15, tw, 24);
      ctx.fillStyle = PALETTE.pale;
      ctx.fillText(extras.actionLabel, lx, ly + 2);

      if (extras.showQuickCodeHint) {
        const qText = "Hold Q · Quick code (1s)";
        ctx.font = `500 15px ${FONTS.ui}`;
        const qw = ctx.measureText(qText).width + 16;
        ctx.fillStyle = PALETTE.building;
        ctx.fillRect(lx - qw / 2, ly + 13, qw, 24);
        ctx.fillStyle = PALETTE.attackText;
        ctx.fillText(qText, lx, ly + 30);
      }
    }
  }

  // Vehicles (black & yellow autos, maroon city buses).
  for (const v of vehicles) {
    ctx.save();
    ctx.translate(v.x * tileSize, v.y * tileSize);
    const angle = v.axis === "h" ? (v.dir > 0 ? 0 : Math.PI) : v.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
    ctx.rotate(angle);
    const lw = v.length * tileSize;
    const ww = v.width * tileSize;

    ctx.fillStyle = "rgba(0, 0, 0, 0.36)";
    ctx.fillRect(-lw / 2 + 2, -ww / 2 + 4, lw, ww);

    if (v.kind === "auto") {
      // Black canopy, yellow lower frame.
      ctx.fillStyle = "#181A1D";
      ctx.fillRect(-lw / 2, -ww / 2, lw, ww);
      ctx.fillStyle = "#C99A08";
      ctx.fillRect(lw * 0.08, -ww / 2 + 2, lw * 0.4, ww - 4);
    } else {
      ctx.fillStyle = "#7D2C22";
      ctx.fillRect(-lw / 2, -ww / 2, lw, ww);
      ctx.fillStyle = PALETTE.window;
      ctx.fillRect(-lw / 2 + 8, -ww / 2 + 4, lw - 22, 5);
    }

    const beam = ctx.createLinearGradient(lw / 2, 0, lw / 2 + tileSize * 1.15, 0);
    beam.addColorStop(0, "rgba(255, 217, 138, 0.3)");
    beam.addColorStop(1, "rgba(255, 217, 138, 0)");
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(lw / 2, -ww * 0.35);
    ctx.lineTo(lw / 2 + tileSize * 1.15, -ww * 0.85);
    ctx.lineTo(lw / 2 + tileSize * 1.15, ww * 0.85);
    ctx.lineTo(lw / 2, ww * 0.35);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // Alley dog.
  {
    const dx = dog.x * tileSize;
    const dy = dog.y * tileSize;
    ctx.fillStyle = "#8C6846";
    ctx.beginPath();
    ctx.ellipse(dx, dy, 10, 6.5, 0, 0, Math.PI * 2);
    ctx.fill();
    if (dog.active) {
      ctx.strokeStyle = PALETTE.attackText;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(dx, dy, 14, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // Player: dark figure with long yellow scarf trailing behind.
  {
    const px = player.x * tileSize;
    const py = player.y * tileSize;
    const bob = extras.reducedMotion ? 0 : Math.sin(player.walkCycle) * 1.8;

    // Multi-point trailing scarf.
    if (extras.scarfTrail.length > 1) {
      ctx.strokeStyle = PALETTE.sign;
      ctx.lineWidth = 6;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(px, py - 2);
      for (let i = 0; i < extras.scarfTrail.length; i += 1) {
        const pt = extras.scarfTrail[i];
        ctx.lineTo(pt.x * tileSize, pt.y * tileSize - 2);
      }
      ctx.stroke();
    }

    // Shadow.
    ctx.fillStyle = "rgba(0, 0, 0, 0.42)";
    ctx.beginPath();
    ctx.ellipse(px, py + 11, 12, 6, 0, 0, Math.PI * 2);
    ctx.fill();

    // Dark figure.
    ctx.fillStyle = player.stumbleRemaining > 0 ? PALETTE.attack : PALETTE.building;
    ctx.beginPath();
    ctx.arc(px, py + bob, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = PALETTE.quiet;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Head (dark back of head — Amma is the only visible face).
    ctx.fillStyle = "#162A3E";
    ctx.beginPath();
    ctx.arc(px, py - 7 + bob, 6.5, 0, Math.PI * 2);
    ctx.fill();

    // Carried item shown visibly in hand.
    if (run.hasItem) {
      ctx.fillStyle = PALETTE.safe;
      ctx.beginPath();
      ctx.arc(px + 13, py + bob, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // Stamina ring.
    if (player.stamina < 0.99) {
      ctx.strokeStyle = "rgba(159, 179, 194, 0.25)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(px, py, 22, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = player.exhausted ? PALETTE.attack : PALETTE.sign;
      ctx.beginPath();
      ctx.arc(px, py, 22, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * player.stamina);
      ctx.stroke();
    }

    // Action hold ring around player.
    if (holdProgress > 0) {
      ctx.strokeStyle = PALETTE.pale;
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.arc(px, py, 29, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, holdProgress));
      ctx.stroke();
    }

    // First-time Tea Stall hint beside player.
    if (extras.showFirstTeaHint) {
      const hint = "Hold E";
      ctx.font = `600 15px ${FONTS.mono}`;
      const hw = ctx.measureText(hint).width + 14;
      ctx.fillStyle = PALETTE.building;
      ctx.fillRect(px + 18, py - 24, hw, 24);
      ctx.strokeStyle = PALETTE.pale;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(px + 18, py - 24, hw, 24);
      ctx.fillStyle = PALETTE.pale;
      ctx.textAlign = "left";
      ctx.fillText(hint, px + 25, py - 7);
    }
  }

  // Overhead cables and flying quick-code dot.
  drawOverheadCables(
    ctx,
    map,
    tileSize,
    run,
    nowSec,
    packets,
    introHighlightPlace,
    extras.reducedMotion,
  );

  // Prediction eye over expected building (opens over 200ms).
  if (run.ownerPrediction && run.thiefPhase !== "idle") {
    const target = map.places.find((p) => p.id === run.ownerPrediction);
    if (target) {
      drawEye(
        ctx,
        (target.tileX + target.width / 2) * tileSize,
        target.tileY * tileSize - 18,
        extras.eyeOpenProgress,
      );
    }
  }

  // Power cut overlay in Rush Hour.
  if (map.powerCutRect) {
    const pc = map.powerCutRect;
    ctx.fillStyle = "rgba(5, 11, 18, 0.58)";
    ctx.fillRect(
      pc.x * tileSize,
      pc.y * tileSize,
      pc.w * tileSize,
      pc.h * tileSize,
    );
  }

  ctx.restore();
}
