import { describe, expect, it, beforeEach } from "vitest";
import decideHandler, {
  buildDecisionQuestions,
  checkRateLimit,
  resetRateLimitsForTests,
  validateDecisionPayload,
} from "../api/decide";
import writeHandler from "../api/write";

function createMockRes() {
  let code = 200;
  let body: unknown = null;
  const res = {
    status(c: number) {
      code = c;
      return res;
    },
    setHeader() {
      return res;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    },
    get statusCode() {
      return code;
    },
    get payload() {
      return body;
    },
  };
  return res;
}

const basePayload = {
  mode: "seven_nights",
  night: 2,
  thiefSpeed: 1.0,
  battery: 20,
  online: true,
  phoneLocked: false,
  sim: "working",
  email: "yours",
  chat: "yours",
  upi: "yours",
  messagesRead: false,
  codesReadable: true,
  bankFrozen: false,
  familyWarned: false,
  familyAsks: 0,
  money: 48000,
  lastPaymentFailed: false,
  legalMoves: ["read_messages", "shop_card"],
  unvisitedPlaces: ["tea_stall", "sim_shop"],
  pastRoutes: [["tea_stall", "sim_shop"]],
};

describe("API validation and fallbacks", () => {
  beforeEach(() => {
    resetRateLimitsForTests();
    delete process.env.GEMINI_API_KEY;
  });

  it("accepts valid structured payloads and rejects unknown moves or places", () => {
    expect(validateDecisionPayload(basePayload)).not.toBeNull();
    expect(
      validateDecisionPayload({
        ...basePayload,
        legalMoves: ["invented_move"],
      }),
    ).toBeNull();
    expect(
      validateDecisionPayload({
        ...basePayload,
        unvisitedPlaces: ["secret_vault"],
      }),
    ).toBeNull();
  });

  it("omits single-option choice questions so Gemini Decisions never receives < 2 criteria", () => {
    const validated = validateDecisionPayload({
      ...basePayload,
      legalMoves: ["come_online"],
      unvisitedPlaces: ["bank"],
    });
    expect(validated).not.toBeNull();
    const questions = buildDecisionQuestions(validated!);
    expect(Object.keys(questions)).toEqual([]);
  });

  it("resolves single-option requests deterministically and returns local fallback without API key", async () => {
    const singleRes = createMockRes();
    await decideHandler(
      {
        method: "POST",
        headers: { "x-forwarded-for": "10.0.0.1" },
        body: {
          ...basePayload,
          legalMoves: ["come_online"],
          unvisitedPlaces: ["bank"],
        },
      },
      singleRes,
    );
    expect(singleRes.statusCode).toBe(200);
    const singleBody = singleRes.payload as {
      nextMove: string;
      moveProbabilities: Record<string, number>;
      ownerNext: string;
    };
    expect(singleBody.nextMove).toBe("come_online");
    expect(singleBody.moveProbabilities.come_online).toBe(1);
    expect(singleBody.ownerNext).toBe("bank");

    const fallbackRes = createMockRes();
    await decideHandler(
      {
        method: "POST",
        headers: { "x-forwarded-for": "10.0.0.2" },
        body: basePayload,
      },
      fallbackRes,
    );
    expect(fallbackRes.statusCode).toBe(200);
    const fb = fallbackRes.payload as { source: string; nextMove: string };
    expect(fb.source).toBe("local");
    expect(basePayload.legalMoves).toContain(fb.nextMove);
  });

  it("enforces per-IP rate limiting", () => {
    for (let i = 0; i < 60; i += 1) {
      expect(checkRateLimit("127.0.0.9")).toBe(true);
    }
    expect(checkRateLimit("127.0.0.9")).toBe(false);
  });

  it("returns handwritten opening and review when GEMINI_API_KEY is unset", async () => {
    const openRes = createMockRes();
    await writeHandler(
      {
        method: "POST",
        headers: { "x-forwarded-for": "10.0.0.3" },
        body: { kind: "opening", seed: 12 },
      },
      openRes,
    );
    expect(openRes.statusCode).toBe(200);
    expect((openRes.payload as { source: string }).source).toBe("handwritten");

    const revRes = createMockRes();
    await writeHandler(
      {
        method: "POST",
        headers: { "x-forwarded-for": "10.0.0.3" },
        body: {
          kind: "review",
          seed: 5,
          endReason: "locked_out",
          money: 48000,
          startingMoney: 48000,
          familyLoss: 0,
          codesSentToThief: 0,
          phoneLocked: true,
          timesLocked: 0,
          pinGuessed: false,
      email: "yours",
      chat: "yours",
          simBlocked: true,
          bankFrozen: true,
          familyWarned: true,
          item: "curry leaves",
          predictionsCorrect: 1,
          movesCompleted: [],
        },
      },
      revRes,
    );
    expect(revRes.statusCode).toBe(200);
    const rev = revRes.payload as { stars: number; text: string; source: string };
    expect(rev.source).toBe("handwritten");
    expect(rev.stars).toBe(1);
    expect(rev.text.length).toBeGreaterThan(10);
    expect(rev.text.length).toBeLessThanOrEqual(200);
  });
});
