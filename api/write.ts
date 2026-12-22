import { GoogleGenAI } from "@google/genai";
import {
  pickHandwrittenOpening,
  pickHandwrittenReview,
  type ReviewInput,
} from "../src/replay/fallbacks";
import { ALL_MOVES, type BusItem, type BusScenario, type MoveId } from "../src/rules/types";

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

const VALID_ITEMS = new Set<BusItem>([
  "curry leaves",
  "coriander",
  "green chillies",
  "ginger",
]);
const VALID_RECHARGES = new Set<number>([199, 239, 299, 349, 399, 449, 599]);
const VALID_MOVES = new Set<string>(ALL_MOVES);

const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 30;
const hits = new Map<string, number[]>();

function withinLimit(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (recent.length >= RATE_MAX) {
    hits.set(ip, recent);
    return false;
  }
  recent.push(now);
  hits.set(ip, recent);
  return true;
}

function getClientIp(req: ApiReq): string {
  const fwd = req.headers?.["x-forwarded-for"];
  if (typeof fwd === "string" && fwd.length > 0) return fwd.split(",")[0].trim();
  if (Array.isArray(fwd) && fwd.length > 0) return fwd[0].trim();
  return req.socket?.remoteAddress ?? "unknown";
}

function parseJsonObject(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function generateWithFallback(apiKey: string, prompt: string): Promise<{ text: string; model: string }> {
  const primary = process.env.GEMINI_WRITER_MODEL || "gemini-4-hydrogen";
  const models = [primary, "gemini-3.5-flash-lite"].filter(
    (m, i, arr) => arr.indexOf(m) === i,
  );
  const ai = new GoogleGenAI({ apiKey, httpOptions: { timeout: 3500 } });

  let lastErr: unknown;
  for (const model of models) {
    try {
      const interaction = await ai.interactions.create({
        model,
        input: prompt,
        store: false,
      });
      if (interaction.output_text) {
        return { text: interaction.output_text, model };
      }
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr ?? new Error("Writer model returned no output");
}

function validateReviewInput(raw: Record<string, unknown>): ReviewInput | null {
  if (raw.endReason !== "locked_out" && raw.endReason !== "battery_dead") return null;
  if (typeof raw.money !== "number" || !Number.isFinite(raw.money)) return null;
  if (typeof raw.startingMoney !== "number" || !Number.isFinite(raw.startingMoney)) return null;
  if (typeof raw.familyLoss !== "number" || !Number.isFinite(raw.familyLoss)) return null;
  if (typeof raw.codesSentToThief !== "number" || !Number.isFinite(raw.codesSentToThief)) return null;
  if (typeof raw.phoneLocked !== "boolean") return null;
  if (typeof raw.simBlocked !== "boolean") return null;
  if (typeof raw.bankFrozen !== "boolean") return null;
  if (typeof raw.familyWarned !== "boolean") return null;
  if (typeof raw.item !== "string" || !VALID_ITEMS.has(raw.item as BusItem)) return null;
  if (typeof raw.predictionsCorrect !== "number" || !Number.isFinite(raw.predictionsCorrect)) {
    return null;
  }
  const movesCompleted: MoveId[] = [];
  if (Array.isArray(raw.movesCompleted)) {
    for (const m of raw.movesCompleted.slice(0, 20)) {
      if (typeof m === "string" && VALID_MOVES.has(m)) movesCompleted.push(m as MoveId);
    }
  }
  return {
    endReason: raw.endReason,
    money: Math.max(0, Math.min(48000, Math.round(raw.money))),
    startingMoney: 48000,
    familyLoss: Math.max(0, Math.min(18000, Math.round(raw.familyLoss))),
    codesSentToThief: Math.max(0, Math.min(20, Math.round(raw.codesSentToThief))),
    phoneLocked: raw.phoneLocked,
    simBlocked: raw.simBlocked,
    bankFrozen: raw.bankFrozen,
    familyWarned: raw.familyWarned,
    item: raw.item as BusItem,
    predictionsCorrect: Math.max(0, Math.min(50, Math.round(raw.predictionsCorrect))),
    movesCompleted,
  };
}

export default async function handler(req: ApiReq, res: ApiRes): Promise<void> {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  if (!withinLimit(getClientIp(req))) {
    res.status(429).json({ error: "Rate limit exceeded" });
    return;
  }

  const body = req.body as Record<string, unknown> | undefined;
  if (!body || (body.kind !== "opening" && body.kind !== "review")) {
    res.status(400).json({ error: "Expected kind 'opening' or 'review'" });
    return;
  }

  const seed = typeof body.seed === "number" && Number.isFinite(body.seed) ? Math.floor(body.seed) : Date.now();
  const apiKey = process.env.GEMINI_API_KEY;

  if (body.kind === "opening") {
    const fallback = pickHandwrittenOpening(seed);
    if (!apiKey) {
      res.status(200).json({ scenario: fallback, source: "handwritten", model: "local" });
      return;
    }

    const prompt = [
      "Return ONLY a JSON object for an Indian night-bus phone screen in a game. No markdown.",
      `Allowed item values: "curry leaves", "coriander", "green chillies", "ginger".`,
      `Allowed rechargeAmount values: 199, 239, 299, 349, 399, 449, 599.`,
      "Fields: ammaMessage (<=55 chars asking to buy the item), item, rechargeAmount, bankMessage (<=55 chars mentioning Balance ₹48,000), friendMessage (<=40 chars).",
    ].join(" ");

    try {
      const { text, model } = await generateWithFallback(apiKey, prompt);
      const parsed = parseJsonObject(text);
      if (
        !parsed ||
        typeof parsed.ammaMessage !== "string" ||
        typeof parsed.bankMessage !== "string" ||
        typeof parsed.friendMessage !== "string" ||
        typeof parsed.item !== "string" ||
        !VALID_ITEMS.has(parsed.item as BusItem) ||
        typeof parsed.rechargeAmount !== "number" ||
        !VALID_RECHARGES.has(parsed.rechargeAmount)
      ) {
        throw new Error("Invalid opening JSON");
      }

      const pool = [199, 239, 299, 349, 399, 449, 599].filter(
        (n) => n !== parsed.rechargeAmount,
      );
      const scenario: BusScenario = {
        ammaMessage: parsed.ammaMessage.slice(0, 72),
        item: parsed.item as BusItem,
        rechargeAmount: parsed.rechargeAmount,
        otherAmounts: [pool[Math.abs(seed) % pool.length], pool[(Math.abs(seed) + 2) % pool.length]],
        balance: 48000,
        bankMessage: parsed.bankMessage.slice(0, 72),
        friendMessage: parsed.friendMessage.slice(0, 56),
        source: "gemini",
      };
      res.status(200).json({ scenario, source: "gemini", model });
    } catch {
      res.status(200).json({ scenario: fallback, source: "handwritten", model: "local" });
    }
    return;
  }

  const reviewInput = validateReviewInput(body);
  if (!reviewInput) {
    res.status(400).json({ error: "Invalid review summary payload" });
    return;
  }

  const fallback = pickHandwrittenReview(reviewInput, seed);
  if (!apiKey) {
    res.status(200).json({ ...fallback, model: "local" });
    return;
  }

  const prompt = [
    "Write a dry, funny 1-star-to-5-star thief review (max 190 chars) of stealing a phone in a game.",
    `Return ONLY JSON: {"stars": 1-5, "text": "..."}. No markdown. Never mention hacking methods.`,
    `Facts: end=${reviewInput.endReason}, left=INR ${reviewInput.money}/${reviewInput.startingMoney},`,
    `familyLoss=INR ${reviewInput.familyLoss}, codesSentToThief=${reviewInput.codesSentToThief},`,
    `locked=${reviewInput.phoneLocked}, simBlocked=${reviewInput.simBlocked}, bankFrozen=${reviewInput.bankFrozen},`,
    `ammaWarned=${reviewInput.familyWarned}, proofItem=${reviewInput.item}.`,
    `1 star if the owner stopped you cleanly; 5 stars if they made it easy.`,
  ].join(" ");

  try {
    const { text, model } = await generateWithFallback(apiKey, prompt);
    const parsed = parseJsonObject(text);
    if (
      !parsed ||
      typeof parsed.text !== "string" ||
      typeof parsed.stars !== "number" ||
      !Number.isFinite(parsed.stars)
    ) {
      throw new Error("Invalid review JSON");
    }
    res.status(200).json({
      stars: Math.max(1, Math.min(5, Math.round(parsed.stars))),
      text: parsed.text.trim().slice(0, 200),
      source: "gemini",
      model,
    });
  } catch {
    res.status(200).json({ ...fallback, model: "local" });
  }
}
