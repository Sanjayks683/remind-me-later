import { getPlaceCenter, type CityMap } from "../city/map";
import type { ActionablePlaceId, MoveId, PlaceId, Run } from "../rules/types";
import { FONTS, PALETTE } from "./palette";

export type FlyingPacket = {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  elapsed: number;
  duration: number;
};

function moveTargetPlaces(move: MoveId): PlaceId[] {
  switch (move) {
    case "read_messages":
      return ["tea_stall"];
    case "take_email":
      return ["cyber_cafe"];
    case "take_chat":
      return ["home"];
    case "ask_family":
      return ["home"];
    case "reset_upi":
      return ["sim_shop", "bank"];
    case "send_money":
      return ["bank"];
    case "shop_card":
      return ["bank"];
    case "go_dark":
      return ["tea_stall"];
    case "come_online":
      return ["tea_stall"];
    case "move_sim":
      return ["sim_shop"];
    case "guess_pin":
      return ["tea_stall"];
  }
}

export function getThiefHub(map: CityMap, tileSize: number): { x: number; y: number } {
  return {
    x: (map.cols * tileSize) / 2,
    y: tileSize * 0.45,
  };
}

export function getPlaceProbabilities(run: Run): Partial<Record<PlaceId, number>> {
  const result: Partial<Record<PlaceId, number>> = {};
  for (const [move, prob] of Object.entries(run.moveProbabilities)) {
    if (!prob) continue;
    const targets = moveTargetPlaces(move as MoveId);
    const share = prob / targets.length;
    for (const target of targets) {
      result[target] = Math.min(1, (result[target] ?? 0) + share);
    }
  }
  return result;
}

function drawCatenary(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  sag: number,
): { mx: number; my: number } {
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2 + sag;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.quadraticCurveTo(mx, my, x2, y2);
  ctx.stroke();
  return { mx, my };
}

function pointOnQuad(
  t: number,
  x1: number,
  y1: number,
  cx: number,
  cy: number,
  x2: number,
  y2: number,
): { x: number; y: number } {
  const inv = 1 - t;
  return {
    x: inv * inv * x1 + 2 * inv * t * cx + t * t * x2,
    y: inv * inv * y1 + 2 * inv * t * cy + t * t * y2,
  };
}

export function drawOverheadCables(
  ctx: CanvasRenderingContext2D,
  map: CityMap,
  tileSize: number,
  run: Run,
  nowSec: number,
  packets: FlyingPacket[],
  introHighlightPlace: ActionablePlaceId | null,
  reducedMotion: boolean,
): void {
  const hub = getThiefHub(map, tileSize);
  const placeProbs = getPlaceProbabilities(run);
  const activeTargets = run.activeMove ? new Set(moveTargetPlaces(run.activeMove)) : new Set<PlaceId>();

  ctx.save();
  ctx.lineCap = "round";

  // Distant cable pole hub on the northern edge.
  ctx.fillStyle = PALETTE.building;
  ctx.beginPath();
  ctx.arc(hub.x, hub.y, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = PALETTE.cable;
  ctx.lineWidth = 2;
  ctx.stroke();

  const telegraphRise =
    run.thiefPhase === "telegraph"
      ? Math.max(0.25, Math.min(1, 1 - run.telegraphRemaining / 2.0))
      : 1;

  for (const place of map.places) {
    if (place.id === "bus_stop" || place.id === "veg_cart") continue;
    const center = getPlaceCenter(map, place.id);
    const px = center.x * tileSize;
    const py = (place.tileY + 0.12) * tileSize;
    const dist = Math.hypot(px - hub.x, py - hub.y);
    const sway = reducedMotion ? 0 : Math.sin(nowSec * 1.4 + place.tileX) * 1.8;
    const sag = Math.min(tileSize * 2.1, Math.max(tileSize * 0.7, dist * 0.11)) + sway;

    const prob = placeProbs[place.id] ?? 0;
    const isCut =
      (place.id === "sim_shop" && run.sim === "blocked") ||
      (place.id === "tea_stall" && run.phoneLocked && run.sim === "blocked") ||
      (place.id === "bank" && run.bankFrozen);
    const isIntro = introHighlightPlace === place.id;
    const isActive = run.thiefPhase === "acting" && activeTargets.has(place.id);
    const isTelegraph = run.thiefPhase === "telegraph" && prob > 0.02;

    // Empty base cable: #5F7F98, 2px (darkened if cut).
    ctx.strokeStyle = isCut ? "#1C2F40" : PALETTE.cable;
    ctx.lineWidth = 2;
    const ctrl = drawCatenary(ctx, hub.x, hub.y, px, py, sag);

    if (isIntro) {
      ctx.strokeStyle = PALETTE.attack;
      ctx.lineWidth = 6;
      ctx.setLineDash([12, 8]);
      ctx.lineDashOffset = reducedMotion ? 0 : -nowSec * 55;
      drawCatenary(ctx, hub.x, hub.y, px, py, sag);
      ctx.setLineDash([]);
    } else if (isTelegraph && !isCut) {
      // Greyscale-readable shape cue: 2px at 0% up to 9px at 100%, rising across 2000ms.
      const width = 2 + prob * 7 * telegraphRise;
      const alpha = (0.35 + prob * 0.65) * telegraphRise;
      ctx.strokeStyle = PALETTE.attack;
      ctx.globalAlpha = alpha * 0.35;
      ctx.lineWidth = width + 5;
      drawCatenary(ctx, hub.x, hub.y, px, py, sag);

      ctx.globalAlpha = Math.max(0.28, alpha);
      ctx.lineWidth = width;
      drawCatenary(ctx, hub.x, hub.y, px, py, sag);
      ctx.globalAlpha = 1;

      if (prob >= 0.1) {
        const mid = pointOnQuad(0.62, hub.x, hub.y, ctrl.mx, ctrl.my, px, py);
        const label = `${Math.round(prob * 100)}%`;
        ctx.font = `500 15px ${FONTS.mono}`;
        const tw = ctx.measureText(label).width + 12;
        ctx.fillStyle = PALETTE.building;
        ctx.fillRect(mid.x - tw / 2, mid.y - 12, tw, 24);
        ctx.fillStyle = PALETTE.pale;
        ctx.textAlign = "center";
        ctx.fillText(label, mid.x, mid.y + 5);
      }
    } else if (isActive && !isCut) {
      // Colour-blind safe active attack: animated dashes along thicker attack cable.
      ctx.strokeStyle = PALETTE.attack;
      ctx.globalAlpha = 0.25;
      ctx.lineWidth = 10;
      drawCatenary(ctx, hub.x, hub.y, px, py, sag);

      ctx.globalAlpha = 1;
      ctx.lineWidth = 5;
      ctx.setLineDash([14, 9]);
      ctx.lineDashOffset = reducedMotion ? 0 : -nowSec * 68;
      drawCatenary(ctx, hub.x, hub.y, px, py, sag);
      ctx.setLineDash([]);

      const progress =
        run.activeMoveTotal > 0 ? 1 - run.activeMoveRemaining / run.activeMoveTotal : 0;
      const head = pointOnQuad(
        Math.max(0, Math.min(1, progress)),
        hub.x,
        hub.y,
        ctrl.mx,
        ctrl.my,
        px,
        py,
      );
      ctx.fillStyle = PALETTE.attack;
      ctx.beginPath();
      ctx.arc(head.x, head.y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = PALETTE.pale;
      ctx.beginPath();
      ctx.arc(head.x, head.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Quick-code bright dot flying back to him over 700ms.
  for (const pkt of packets) {
    const t = Math.max(0, Math.min(1, pkt.elapsed / pkt.duration));
    const ctrlX = (pkt.fromX + pkt.toX) / 2;
    const ctrlY = Math.min(pkt.fromY, pkt.toY) - tileSize * 1.4;
    const pos = pointOnQuad(t, pkt.fromX, pkt.fromY, ctrlX, ctrlY, pkt.toX, pkt.toY);

    ctx.fillStyle = "rgba(242, 183, 5, 0.35)";
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, 13, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = PALETTE.sign;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, 6, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}
