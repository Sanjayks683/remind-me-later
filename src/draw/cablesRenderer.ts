import { TILE_SIZE, getPlaceCenter, type CityMap } from "../city/map";
import type { ActionablePlaceId, MoveId, PlaceId, Run } from "../rules/types";
import { PALETTE } from "./palette";

export type FlyingPacket = {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  progress: number;
  kind: "code" | "alert";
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
  }
}

export function getThiefHub(map: CityMap): { x: number; y: number } {
  return {
    x: (map.cols * TILE_SIZE) / 2,
    y: 12,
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

function drawCatenaryCable(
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
  run: Run,
  nowSec: number,
  packets: FlyingPacket[],
  introHighlightPlace: ActionablePlaceId | null,
): void {
  const hub = getThiefHub(map);
  const placeProbs = getPlaceProbabilities(run);
  const activeTargets = run.activeMove ? new Set(moveTargetPlaces(run.activeMove)) : new Set<PlaceId>();

  ctx.save();
  ctx.lineCap = "round";

  // Anchor tower dot near the northern edge of the city.
  const hubGlow = 0.45 + 0.15 * Math.sin(nowSec * 3.5);
  ctx.fillStyle = `rgba(255, 154, 133, ${hubGlow})`;
  ctx.beginPath();
  ctx.arc(hub.x, hub.y + 8, 9, 0, Math.PI * 2);
  ctx.fill();

  for (const place of map.places) {
    if (place.id === "bus_stop" || place.id === "veg_cart") continue;
    const center = getPlaceCenter(map, place.id);
    const px = center.x * TILE_SIZE;
    const py = (place.tileY + 0.2) * TILE_SIZE;
    const dist = Math.hypot(px - hub.x, py - hub.y);
    const sag = Math.min(82, Math.max(26, dist * 0.11));

    const prob = placeProbs[place.id] ?? 0;
    const isIntro = introHighlightPlace === place.id;
    const isActive = run.thiefPhase === "acting" && activeTargets.has(place.id);
    const isTelegraph = run.thiefPhase === "telegraph" && prob > 0.02;

    // Base dark overhead wire.
    ctx.strokeStyle = "rgba(11, 27, 41, 0.72)";
    ctx.lineWidth = 2.4;
    const ctrl = drawCatenaryCable(ctx, hub.x, hub.y + 8, px, py, sag);

    if (isIntro) {
      ctx.strokeStyle = PALETTE.oxideStreet;
      ctx.lineWidth = 4.2;
      ctx.globalAlpha = 0.85;
      drawCatenaryCable(ctx, hub.x, hub.y + 8, px, py, sag);
      ctx.globalAlpha = 1;
    } else if (isTelegraph) {
      // Cable glow intensity is directly proportional to Gemini Decision 2 probability.
      const intensity = Math.max(0.14, Math.min(1, prob * 1.45));
      ctx.strokeStyle = `rgba(255, 154, 133, ${intensity * 0.35})`;
      ctx.lineWidth = 4 + prob * 9;
      drawCatenaryCable(ctx, hub.x, hub.y + 8, px, py, sag);

      ctx.strokeStyle = `rgba(255, 154, 133, ${intensity})`;
      ctx.lineWidth = 1.6 + prob * 3.8;
      drawCatenaryCable(ctx, hub.x, hub.y + 8, px, py, sag);

      // Subtle percentage readout on the cable during telegraph.
      if (prob >= 0.08) {
        const mid = pointOnQuad(0.62, hub.x, hub.y + 8, ctrl.mx, ctrl.my, px, py);
        ctx.font = '600 11px "IBM Plex Mono", monospace';
        ctx.textAlign = "center";
        ctx.fillStyle = PALETTE.streetDeep;
        ctx.fillRect(mid.x - 18, mid.y - 9, 36, 17);
        ctx.fillStyle = PALETTE.oxideStreet;
        ctx.fillText(`${Math.round(prob * 100)}%`, mid.x, mid.y + 3);
      }
    } else if (isActive) {
      ctx.strokeStyle = "rgba(255, 154, 133, 0.28)";
      ctx.lineWidth = 9;
      drawCatenaryCable(ctx, hub.x, hub.y + 8, px, py, sag);

      ctx.strokeStyle = PALETTE.oxideStreet;
      ctx.lineWidth = 3.2;
      drawCatenaryCable(ctx, hub.x, hub.y + 8, px, py, sag);

      // Travelling red current pulse down the active cable.
      const progress =
        run.activeMoveTotal > 0 ? 1 - run.activeMoveRemaining / run.activeMoveTotal : 0;
      const head = pointOnQuad(
        Math.max(0, Math.min(1, progress)),
        hub.x,
        hub.y + 8,
        ctrl.mx,
        ctrl.my,
        px,
        py,
      );
      ctx.fillStyle = PALETTE.oxideStreet;
      ctx.beginPath();
      ctx.arc(head.x, head.y, 6 + Math.sin(nowSec * 14) * 1.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = PALETTE.white;
      ctx.beginPath();
      ctx.arc(head.x, head.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Flying code packets travelling from the player's shop counter back to the thief.
  for (const pkt of packets) {
    const t = Math.max(0, Math.min(1, pkt.progress));
    const ctrlX = (pkt.fromX + pkt.toX) / 2;
    const ctrlY = Math.min(pkt.fromY, pkt.toY) - 60;
    const pos = pointOnQuad(t, pkt.fromX, pkt.fromY, ctrlX, ctrlY, pkt.toX, pkt.toY);

    ctx.fillStyle = PALETTE.signYellow;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = '700 10px "IBM Plex Mono", monospace';
    ctx.textAlign = "center";
    ctx.fillStyle = PALETTE.ink;
    ctx.fillText("OTP", pos.x, pos.y - 11);
  }

  ctx.restore();
}
