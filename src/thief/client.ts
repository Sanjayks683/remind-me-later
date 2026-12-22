import { buildDecisionPayload, createRun } from "../rules/engine";
import { chooseLocalThiefMove } from "./localThief";
import type {
  ActionablePlaceId,
  BusScenario,
  Run,
  Setup,
  ThiefDecision,
} from "../rules/types";
import { pickHandwrittenOpening, pickHandwrittenReview, type ReviewInput } from "../replay/fallbacks";

export type AiTelemetry = {
  decisionCalls: number;
  geminiDecisions: number;
  localFallbacks: number;
  totalLatencyMs: number;
  lastFallbackReason: string | null;
  writerModelUsed: string;
  openingSource: "gemini" | "handwritten";
  reviewSource: "gemini" | "handwritten";
};

export function createTelemetry(): AiTelemetry {
  return {
    decisionCalls: 0,
    geminiDecisions: 0,
    localFallbacks: 0,
    totalLatencyMs: 0,
    lastFallbackReason: null,
    writerModelUsed: "local",
    openingSource: "handwritten",
    reviewSource: "handwritten",
  };
}

export class ThiefClient {
  private pendingPromise: Promise<ThiefDecision> | null = null;
  private pendingKey: string | null = null;
  public telemetry: AiTelemetry = createTelemetry();

  public resetTelemetry(): void {
    this.telemetry = createTelemetry();
    this.pendingPromise = null;
    this.pendingKey = null;
  }

  /** Wakes the server early, because the first call after a quiet spell is the slow one. */
  public warm(): void {
    const run = createRun({ seed: 1, mode: "seven_nights" });
    const nothing: Setup = { theftProtection: false, simPin: false, paperCodes: false };
    void this.fetchDecision(run, nothing, []);
  }

  private stateKey(run: Run): string {
    return [
      run.phoneLocked ? 1 : 0,
      run.online ? 1 : 0,
      run.sim,
      run.email,
      run.chat,
      run.upi,
      run.messagesRead ? 1 : 0,
      run.bankFrozen ? 1 : 0,
      run.familyWarned ? 1 : 0,
      run.familyAsks,
      run.visitedPlaces.length,
    ].join("|");
  }

  public prefetchDecision(
    run: Run,
    setup: Setup,
    pastRoutes: ActionablePlaceId[][],
  ): void {
    const key = this.stateKey(run);
    if (this.pendingKey === key && this.pendingPromise) return;
    this.pendingKey = key;
    this.pendingPromise = this.fetchDecision(run, setup, pastRoutes);
  }

  public async getDecision(
    run: Run,
    setup: Setup,
    pastRoutes: ActionablePlaceId[][],
  ): Promise<ThiefDecision> {
    const key = this.stateKey(run);
    let decision: ThiefDecision;
    if (this.pendingPromise && this.pendingKey === key) {
      decision = await this.pendingPromise;
      this.pendingPromise = null;
      this.pendingKey = null;
    } else {
      decision = await this.fetchDecision(run, setup, pastRoutes);
    }

    this.telemetry.decisionCalls += 1;
    this.telemetry.totalLatencyMs += decision.latencyMs;
    if (decision.source === "gemini") {
      this.telemetry.geminiDecisions += 1;
    } else {
      this.telemetry.localFallbacks += 1;
      if (decision.fallbackReason) {
        this.telemetry.lastFallbackReason = decision.fallbackReason;
      }
    }
    return decision;
  }

  private async fetchDecision(
    run: Run,
    setup: Setup,
    pastRoutes: ActionablePlaceId[][],
  ): Promise<ThiefDecision> {
    const payload = buildDecisionPayload(run, setup, pastRoutes);
    if (payload.legalMoves.length === 0) {
      return chooseLocalThiefMove(payload, run.seed);
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3800);
    const start = performance.now();

    try {
      const response = await fetch("/api/decide", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      window.clearTimeout(timer);
      if (!response.ok) {
        return chooseLocalThiefMove(payload, run.seed + Math.floor(run.time * 10), `http_${response.status}`);
      }
      const data = (await response.json()) as ThiefDecision;
      if (!data || typeof data !== "object" || !data.moveProbabilities) {
        return chooseLocalThiefMove(payload, run.seed, "bad_response");
      }
      return {
        ...data,
        latencyMs: Math.round(performance.now() - start),
      };
    } catch {
      window.clearTimeout(timer);
      return chooseLocalThiefMove(payload, run.seed + Math.floor(run.time * 10), "timeout_or_offline");
    }
  }

  public async fetchOpening(seed: number): Promise<BusScenario> {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetch("/api/write", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "opening", seed }),
        signal: controller.signal,
      });
      window.clearTimeout(timer);
      if (!response.ok) throw new Error("write_http");
      const data = (await response.json()) as {
        scenario?: BusScenario;
        source?: "gemini" | "handwritten";
        model?: string;
      };
      if (!data.scenario) throw new Error("write_empty");
      this.telemetry.openingSource = data.source ?? "handwritten";
      if (data.model && data.model !== "local") {
        this.telemetry.writerModelUsed = data.model;
      }
      return data.scenario;
    } catch {
      window.clearTimeout(timer);
      this.telemetry.openingSource = "handwritten";
      return pickHandwrittenOpening(seed);
    }
  }

  public async fetchReview(
    input: ReviewInput,
    seed: number,
  ): Promise<{ stars: number; text: string; source: "gemini" | "handwritten" }> {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetch("/api/write", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "review", seed, ...input }),
        signal: controller.signal,
      });
      window.clearTimeout(timer);
      if (!response.ok) throw new Error("review_http");
      const data = (await response.json()) as {
        stars?: number;
        text?: string;
        source?: "gemini" | "handwritten";
        model?: string;
      };
      if (typeof data.text !== "string" || typeof data.stars !== "number") {
        throw new Error("review_empty");
      }
      this.telemetry.reviewSource = data.source ?? "handwritten";
      if (data.model && data.model !== "local") {
        this.telemetry.writerModelUsed = data.model;
      }
      return {
        stars: data.stars,
        text: data.text,
        source: data.source ?? "handwritten",
      };
    } catch {
      window.clearTimeout(timer);
      const fb = pickHandwrittenReview(input, seed);
      this.telemetry.reviewSource = "handwritten";
      return fb;
    }
  }
}
