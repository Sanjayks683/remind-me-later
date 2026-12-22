import { GoogleGenAI } from "@google/genai";
import { chooseLocalThiefMove, weightedSample } from "../src/thief/localThief";
import {
  ACTIONABLE_PLACES,
  ALL_MOVES,
  MOVE_DESCRIPTIONS,
  PLACE_DESCRIPTIONS,
  type ActionablePlaceId,
  type DecisionRequestPayload,
  type MoveId,
  type ThiefDecision,
} from "../src/rules/types";

type ApiReq = {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
  socket?: { remoteAddress?: string };
};

type ApiRes = {
  status: (code: number) => ApiRes;
  setHeader: (name: string, value: string) => ApiRes;
  json: (payload: unknown) => ApiRes;
};

const VALID_MOVES = new Set<string>(ALL_MOVES);
const VALID_PLACES = new Set<string>(ACTIONABLE_PLACES);
const VALID_MODES = new Set<string>(["seven_nights", "he_remembers", "rush_hour"]);
const VALID_SIM = new Set<string>(["working", "moved", "blocked"]);
const VALID_EMAIL = new Set<string>(["yours", "his", "safe"]);
const VALID_OWNERSHIP = new Set<string>(["yours", "his"]);

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 60;
const hitsByIp = new Map<string, number[]>();

export function checkRateLimit(ip: string, now = Date.now(), max = RATE_LIMIT_MAX): boolean {
  const recent = (hitsByIp.get(ip) ?? []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  if (recent.length >= max) {
    hitsByIp.set(ip, recent);
    return false;
  }
  recent.push(now);
  hitsByIp.set(ip, recent);
  return true;
}

export function resetRateLimitsForTests(): void {
  hitsByIp.clear();
}

export function validateDecisionPayload(body: unknown): DecisionRequestPayload | null {
  if (!body || typeof body !== "object") return null;
  const raw = body as Record<string, unknown>;

  if (typeof raw.mode !== "string" || !VALID_MODES.has(raw.mode)) return null;
  if (typeof raw.night !== "number" || !Number.isInteger(raw.night)) return null;
  if (typeof raw.thiefSpeed !== "number" || !Number.isFinite(raw.thiefSpeed)) return null;
  if (typeof raw.battery !== "number" || !Number.isFinite(raw.battery)) return null;
  if (typeof raw.online !== "boolean") return null;
  if (typeof raw.phoneLocked !== "boolean") return null;
  if (typeof raw.sim !== "string" || !VALID_SIM.has(raw.sim)) return null;
  if (typeof raw.email !== "string" || !VALID_EMAIL.has(raw.email)) return null;
  if (typeof raw.chat !== "string" || !VALID_OWNERSHIP.has(raw.chat)) return null;
  if (typeof raw.upi !== "string" || !VALID_OWNERSHIP.has(raw.upi)) return null;
  if (typeof raw.messagesRead !== "boolean") return null;
  if (typeof raw.codesReadable !== "boolean") return null;
  if (typeof raw.bankFrozen !== "boolean") return null;
  if (typeof raw.familyWarned !== "boolean") return null;
  if (typeof raw.familyAsks !== "number" || !Number.isInteger(raw.familyAsks)) return null;
  if (typeof raw.money !== "number" || !Number.isFinite(raw.money)) return null;
  if (typeof raw.lastPaymentFailed !== "boolean") return null;

  if (!Array.isArray(raw.legalMoves) || raw.legalMoves.length > ALL_MOVES.length) return null;
  const legalMoves: MoveId[] = [];
  for (const m of raw.legalMoves) {
    if (typeof m !== "string" || !VALID_MOVES.has(m)) return null;
    if (!legalMoves.includes(m as MoveId)) legalMoves.push(m as MoveId);
  }

  if (!Array.isArray(raw.unvisitedPlaces) || raw.unvisitedPlaces.length > ACTIONABLE_PLACES.length) {
    return null;
  }
  const unvisitedPlaces: ActionablePlaceId[] = [];
  for (const p of raw.unvisitedPlaces) {
    if (typeof p !== "string" || !VALID_PLACES.has(p)) return null;
    if (!unvisitedPlaces.includes(p as ActionablePlaceId)) {
      unvisitedPlaces.push(p as ActionablePlaceId);
    }
  }

  const pastRoutes: ActionablePlaceId[][] = [];
  if (raw.pastRoutes !== undefined) {
    if (!Array.isArray(raw.pastRoutes) || raw.pastRoutes.length > 5) return null;
    for (const route of raw.pastRoutes) {
      if (!Array.isArray(route) || route.length > 10) return null;
      const cleanRoute: ActionablePlaceId[] = [];
      for (const place of route) {
        if (typeof place !== "string" || !VALID_PLACES.has(place)) return null;
        cleanRoute.push(place as ActionablePlaceId);
      }
      pastRoutes.push(cleanRoute);
    }
  }

  const stopsTonight: ActionablePlaceId[] = [];
  if (raw.stopsTonight !== undefined) {
    if (!Array.isArray(raw.stopsTonight) || raw.stopsTonight.length > ACTIONABLE_PLACES.length) return null;
    for (const place of raw.stopsTonight) {
      if (typeof place !== "string" || !VALID_PLACES.has(place)) return null;
      stopsTonight.push(place as ActionablePlaceId);
    }
  }

  return {
    mode: raw.mode as DecisionRequestPayload["mode"],
    night: Math.max(1, Math.min(7, raw.night)),
    thiefSpeed: Math.max(0.5, Math.min(4.0, raw.thiefSpeed)),
    battery: Math.max(0, Math.min(100, raw.battery)),
    online: raw.online,
    phoneLocked: raw.phoneLocked,
    sim: raw.sim as DecisionRequestPayload["sim"],
    email: raw.email as DecisionRequestPayload["email"],
    chat: raw.chat as DecisionRequestPayload["chat"],
    upi: raw.upi as DecisionRequestPayload["upi"],
    messagesRead: raw.messagesRead,
    codesReadable: raw.codesReadable,
    bankFrozen: raw.bankFrozen,
    familyWarned: raw.familyWarned,
    familyAsks: Math.max(0, Math.min(3, raw.familyAsks)),
    money: Math.max(0, Math.min(100000, Math.round(raw.money))),
    lastPaymentFailed: raw.lastPaymentFailed,
    legalMoves,
    unvisitedPlaces,
    pastRoutes,
    stopsTonight,
  };
}

export function buildDecisionInput(payload: DecisionRequestPayload): string {
  const parts = [
    `Mode: ${payload.mode} (night ${payload.night}, speed ${payload.thiefSpeed}x)`,
    `Battery: ${payload.battery}%`,
    `Online: ${payload.online ? "yes" : "no"}`,
    `Phone locked: ${payload.phoneLocked ? "yes" : "no"}`,
    `SIM: ${payload.sim}`,
    `SMS codes readable: ${payload.codesReadable ? "yes" : "no"}`,
    `Messages read: ${payload.messagesRead ? "yes" : "no"}`,
    `Email: ${payload.email}`,
    `Chat: ${payload.chat}`,
    `UPI: ${payload.upi}`,
    `Bank frozen (observed via failed payment): ${payload.lastPaymentFailed ? "likely yes" : "unknown"}`,
    `Family asks completed: ${payload.familyAsks}/3`,
    `Remaining target balance visible: INR ${payload.money}`,
  ];
  if (payload.pastRoutes.length > 0) {
    parts.push(
      `Owner's routes on previous nights, in order: ${payload.pastRoutes
        .map((r) => r.slice(0, 5).join(" -> "))
        .join(" | ")}`,
    );
  }
  if (payload.stopsTonight && payload.stopsTonight.length > 0) {
    parts.push(`Owner's stops so far tonight, in order: ${payload.stopsTonight.join(" -> ")}`);
  } else {
    parts.push("Owner hasn't stopped anywhere yet tonight");
  }
  return parts.join("\n");
}

export function buildDecisionQuestions(payload: DecisionRequestPayload): Record<
  string,
  { type: "choice"; instructions: string; criteria: Record<string, string> }
> {
  const questions: Record<
    string,
    { type: "choice"; instructions: string; criteria: Record<string, string> }
  > = {};

  // ChoiceQuestion requires 2..255 options; single-option questions are resolved deterministically.
  if (payload.legalMoves.length >= 2) {
    const criteria: Record<string, string> = {};
    for (const move of payload.legalMoves) {
      criteria[move] = MOVE_DESCRIPTIONS[move];
    }
    questions.next_move = {
      type: "choice",
      instructions:
        "You are holding a stolen phone in a game. Which legal move gets you the most money before the owner stops you?",
      criteria,
    };
  }

  if (payload.unvisitedPlaces.length >= 2) {
    const criteria: Record<string, string> = {};
    for (const place of payload.unvisitedPlaces) {
      criteria[place] = PLACE_DESCRIPTIONS[place];
    }
    questions.owner_next = {
      type: "choice",
      instructions:
        "Where will the owner run next? People repeat their routes from previous nights, and otherwise head for whatever you are about to take.",
      criteria,
    };
  }

  return questions;
}

function getClientIp(req: ApiReq): string {
  const fwd = req.headers?.["x-forwarded-for"];
  if (typeof fwd === "string" && fwd.length > 0) return fwd.split(",")[0].trim();
  if (Array.isArray(fwd) && fwd.length > 0) return fwd[0].trim();
  return req.socket?.remoteAddress ?? "unknown";
}

export default async function handler(req: ApiReq, res: ApiRes): Promise<void> {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  const ip = getClientIp(req);
  if (!checkRateLimit(ip)) {
    res.status(429).json({ error: "Rate limit exceeded" });
    return;
  }

  const payload = validateDecisionPayload(req.body);
  if (!payload) {
    res.status(400).json({ error: "Invalid decision request payload" });
    return;
  }

  if (payload.legalMoves.length === 0) {
    res.status(200).json({
      nextMove: null,
      moveProbabilities: {},
      ownerNext: null,
      ownerProbabilities: {},
      confidence: 1,
      source: "local",
      latencyMs: 0,
    } satisfies ThiefDecision);
    return;
  }

  const questions = buildDecisionQuestions(payload);
  const needsModel = Object.keys(questions).length > 0;

  // Resolve trivial single-option decisions without an API round-trip.
  if (!needsModel) {
    const nextMove = payload.legalMoves[0];
    const ownerNext = payload.unvisitedPlaces[0] ?? null;
    res.status(200).json({
      nextMove,
      moveProbabilities: { [nextMove]: 1 },
      ownerNext,
      ownerProbabilities: ownerNext ? { [ownerNext]: 1 } : {},
      confidence: 1,
      source: "local",
      latencyMs: 0,
      fallbackReason: "single_option",
    } satisfies ThiefDecision);
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    res.status(200).json(chooseLocalThiefMove(payload, undefined, "missing_api_key"));
    return;
  }

  const start = Date.now();
  try {
    const ai = new GoogleGenAI({
      apiKey,
      // No retries: the game asks the local thief instead of waiting.
      httpOptions: { apiVersion: "v1beta", timeout: 3500, retryOptions: { attempts: 1 } },
    });

    const result = await ai.decisions.create({
      model: "gemini-decision-2",
      input: buildDecisionInput(payload),
      questions,
    });

    let nextMove: MoveId = payload.legalMoves[0];
    let moveProbabilities: Partial<Record<MoveId, number>> = { [nextMove]: 1 };
    let confidence = 1;

    if (questions.next_move) {
      const answer = result.answers?.next_move;
      if (answer?.type === "choice" && payload.legalMoves.includes(answer.choice as MoveId)) {
        confidence = answer.confidence;
        const probs: Partial<Record<MoveId, number>> = {};
        for (const m of payload.legalMoves) {
          probs[m] = answer.probabilities[m] ?? 0;
        }
        moveProbabilities = probs;
        // The player sees these odds, so they have to be real: draw from them instead of always taking the top one.
        nextMove = weightedSample(payload.legalMoves, probs, Math.random);
      } else {
        throw new Error("Invalid next_move answer from Gemini Decision 2");
      }
    }

    let ownerNext: ActionablePlaceId | null = payload.unvisitedPlaces[0] ?? null;
    let ownerProbabilities: Partial<Record<ActionablePlaceId, number>> = ownerNext
      ? { [ownerNext]: 1 }
      : {};

    if (questions.owner_next) {
      const ownerAnswer = result.answers?.owner_next;
      if (
        ownerAnswer?.type === "choice" &&
        payload.unvisitedPlaces.includes(ownerAnswer.choice as ActionablePlaceId)
      ) {
        ownerNext = ownerAnswer.choice as ActionablePlaceId;
        const probs: Partial<Record<ActionablePlaceId, number>> = {};
        for (const p of payload.unvisitedPlaces) {
          probs[p] = ownerAnswer.probabilities[p] ?? 0;
        }
        ownerProbabilities = probs;
      }
    }

    res.status(200).json({
      nextMove,
      moveProbabilities,
      ownerNext,
      ownerProbabilities,
      confidence,
      source: "gemini",
      latencyMs: Date.now() - start,
    } satisfies ThiefDecision);
  } catch {
    res.status(200).json(chooseLocalThiefMove(payload, undefined, "decision_api_unavailable"));
  }
}
