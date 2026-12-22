import { mulberry32 } from "../rules/rng";
import type {
  ActionablePlaceId,
  DecisionRequestPayload,
  MoveId,
  ThiefDecision,
} from "../rules/types";

function scoreMove(move: MoveId, payload: DecisionRequestPayload): number {
  switch (move) {
    case "send_money":
      return payload.bankFrozen ? 0.2 : 22.0;
    case "shop_card":
      // An unlocked phone lets him drain ₹8,000 straight away with no codes.
      if (payload.bankFrozen) return 0.2;
      return payload.phoneLocked ? 14.0 : 18.0;
    case "ask_family":
      return payload.familyWarned ? 0.1 : 9.0;
    case "reset_upi":
      return payload.codesReadable && payload.messagesRead ? 11.0 : 1.0;
    case "read_messages":
      return payload.upi === "yours" ? 6.5 : 1.0;
    case "take_email":
      return payload.battery > 10 ? 4.2 : 1.8;
    case "take_chat":
      return payload.familyWarned ? 0.6 : 3.2;
    case "move_sim":
      return payload.phoneLocked && payload.sim === "working" ? 18.0 : 1.0;
    case "guess_pin":
      return payload.sim === "working" ? 9.0 : 16.0;
    case "go_dark":
      return payload.lastPaymentFailed || payload.battery < 9 ? 4.0 : 0.9;
    case "come_online":
      return payload.battery < 8 ? 4.5 : 2.5;
  }
}

function scorePlace(
  place: ActionablePlaceId,
  payload: DecisionRequestPayload,
): number {
  let weight = 1;
  if (place === "tea_stall" && !payload.phoneLocked) weight += 4;
  if (place === "sim_shop" && payload.sim === "working") weight += 3.5;
  if (place === "bank" && !payload.bankFrozen) weight += 3;
  if (place === "cyber_cafe" && payload.email === "his") weight += 2.2;
  if (place === "home" && payload.chat === "his" && !payload.familyWarned) weight += 2.5;
  if (place === "helpline" && payload.money < 48000) weight += 1.6;
  if (place === "veg_cart" && payload.chat === "his") weight += 1.4;

  // In He Remembers, bias toward the places this player historically visits early.
  if (payload.pastRoutes.length > 0) {
    let earlyHits = 0;
    for (const route of payload.pastRoutes) {
      const idx = route.indexOf(place);
      if (idx === 0) earlyHits += 3;
      else if (idx === 1) earlyHits += 1.8;
      else if (idx > 1) earlyHits += 0.6;
    }
    weight += earlyHits;
  }
  return weight;
}

function normalizeWeights<T extends string>(
  items: T[],
  weightFn: (item: T) => number,
): Partial<Record<T, number>> {
  const raw = items.map((item) => Math.max(0.05, weightFn(item)));
  const sum = raw.reduce((acc, v) => acc + v, 0);
  const probs: Partial<Record<T, number>> = {};
  items.forEach((item, idx) => {
    probs[item] = raw[idx] / sum;
  });
  return probs;
}

export function weightedSample<T extends string>(
  items: T[],
  probs: Partial<Record<T, number>>,
  rng: () => number,
): T {
  const r = rng();
  let acc = 0;
  for (const item of items) {
    acc += probs[item] ?? 0;
    if (r <= acc) return item;
  }
  return items[items.length - 1];
}

export function chooseLocalThiefMove(
  payload: DecisionRequestPayload,
  seed?: number,
  fallbackReason?: string,
): ThiefDecision {
  const start = Date.now();
  const rng = seed !== undefined ? mulberry32(seed) : Math.random;

  if (payload.legalMoves.length === 0) {
    return {
      nextMove: null,
      moveProbabilities: {},
      ownerNext: null,
      ownerProbabilities: {},
      confidence: 1,
      source: "local",
      latencyMs: Date.now() - start,
      fallbackReason,
    };
  }

  const moveProbabilities = normalizeWeights(payload.legalMoves, (m) =>
    scoreMove(m, payload),
  );
  const nextMove = weightedSample(payload.legalMoves, moveProbabilities, rng);

  let ownerNext: ActionablePlaceId | null = null;
  let ownerProbabilities: Partial<Record<ActionablePlaceId, number>> = {};
  if (payload.unvisitedPlaces.length > 0) {
    ownerProbabilities = normalizeWeights(payload.unvisitedPlaces, (p) =>
      scorePlace(p, payload),
    );
    ownerNext = weightedSample(payload.unvisitedPlaces, ownerProbabilities, rng);
  }

  return {
    nextMove,
    moveProbabilities,
    ownerNext,
    ownerProbabilities,
    confidence: moveProbabilities[nextMove] ?? 0,
    source: "local",
    latencyMs: Date.now() - start,
    fallbackReason,
  };
}
