import { pickHandwrittenOpening, pickHandwrittenReview, type ReviewInput } from "../replay/fallbacks";
import { buildDecisionPayload, createRun } from "../rules/engine";
import { applyMove } from "../rules/moves";
import type { ActionablePlaceId, BusScenario, DecisionRequestPayload, ModeId, Run, Setup, ThiefDecision } from "../rules/types";
import { chooseLocalThiefMove } from "./localThief";

export type Source = "gemini" | "handwritten";

export type AiTelemetry = {
  decisionCalls: number;
  geminiDecisions: number;
  localFallbacks: number;
  totalLatencyMs: number;
  lastFallbackReason: string | null;
  openingSource: Source | null;
  reviewSource: Source | null;
};

export function createTelemetry(): AiTelemetry {
  return {
    decisionCalls: 0,
    geminiDecisions: 0,
    localFallbacks: 0,
    totalLatencyMs: 0,
    lastFallbackReason: null,
    openingSource: null,
    reviewSource: null,
  };
}

export type Review = { stars: number; text: string; source: Source };

const DECISION_TIMEOUT = 3800;
const WRITER_TIMEOUT = 8200;

export class ThiefClient {
  public telemetry: AiTelemetry = createTelemetry();
  /** The one request that matters next. Asking twice for the same situation shares it. */
  private pending: { key: string; decision: Promise<ThiefDecision> } | null = null;
  /** Bumped on every new run; answers meant for an older run are dropped. */
  private session = new AbortController();

  public beginRun(): void {
    this.session.abort();
    this.session = new AbortController();
    this.telemetry = createTelemetry();
    this.pending = null;
  }

  /** Same situation, same key. Battery and time are left out because they never stand still. */
  private key(payload: DecisionRequestPayload, run: Run): string {
    const done = run.log.reduce((n, e) => n + (e.kind === "thief_move_done" ? 1 : 0), 0);
    return JSON.stringify({ ...payload, battery: 0, done });
  }

  /** Wakes the server on the bus with the question the first night will really ask. */
  public warm(mode: ModeId, night: number, setup: Setup, pastRoutes: ActionablePlaceId[][]): void {
    this.prefetch(createRun({ seed: 1, mode, night }), setup, pastRoutes);
  }

  public prefetch(run: Run, setup: Setup, pastRoutes: ActionablePlaceId[][]): void {
    const payload = buildDecisionPayload(run, setup, pastRoutes);
    if (payload.legalMoves.length === 0) return;
    const key = this.key(payload, run);
    if (this.pending?.key === key) return;
    this.pending = { key, decision: this.fetchDecision(payload, run) };
  }

  /** While he is busy with one move, ask about the moment after it, so he never stands around thinking. */
  public prefetchAfter(run: Run, setup: Setup, pastRoutes: ActionablePlaceId[][]): void {
    if (!run.activeMove) return;
    const after = structuredClone(run);
    applyMove(after, setup, run.activeMove);
    this.prefetch(after, setup, pastRoutes);
  }

  public async getDecision(run: Run, setup: Setup, pastRoutes: ActionablePlaceId[][]): Promise<ThiefDecision> {
    this.prefetch(run, setup, pastRoutes);
    const telemetry = this.telemetry;
    const decision = this.pending ? await this.pending.decision : chooseLocalThiefMove(buildDecisionPayload(run, setup, pastRoutes), run.seed);
    telemetry.decisionCalls += 1;
    telemetry.totalLatencyMs += decision.latencyMs;
    if (decision.source === "gemini") telemetry.geminiDecisions += 1;
    else {
      telemetry.localFallbacks += 1;
      if (decision.fallbackReason) telemetry.lastFallbackReason = decision.fallbackReason;
    }
    return decision;
  }

  /** The limit covers the whole reply, including a body that stalls after the headers arrive. */
  private async post<T>(path: string, body: unknown, limit: number): Promise<T> {
    const session = this.session.signal;
    const control = new AbortController();
    const stop = () => control.abort();
    const timer = window.setTimeout(stop, limit);
    session.addEventListener("abort", stop);
    try {
      const response = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: control.signal,
      });
      if (!response.ok) throw new Error(`http_${response.status}`);
      return (await response.json()) as T;
    } finally {
      window.clearTimeout(timer);
      session.removeEventListener("abort", stop);
    }
  }

  private async fetchDecision(payload: DecisionRequestPayload, run: Run): Promise<ThiefDecision> {
    const start = performance.now();
    const elapsed = () => Math.round(performance.now() - start);
    const seed = run.seed + Math.floor(run.time * 10);
    try {
      const data = await this.post<ThiefDecision>("/api/decide", payload, DECISION_TIMEOUT);
      if (!data || typeof data !== "object" || !data.moveProbabilities) throw new Error("bad_response");
      return { ...data, latencyMs: elapsed() };
    } catch (err) {
      const reason = err instanceof Error && /^(http_|bad_)/.test(err.message) ? err.message : elapsed() >= DECISION_TIMEOUT - 50 ? "timeout" : "offline";
      return { ...chooseLocalThiefMove(payload, seed, reason), latencyMs: elapsed() };
    }
  }

  public async fetchOpening(seed: number): Promise<BusScenario> {
    try {
      const data = await this.post<{ scenario?: BusScenario }>("/api/write", { kind: "opening", seed }, WRITER_TIMEOUT);
      if (data.scenario) return data.scenario;
    } catch {
      // The handwritten opening below is always ready.
    }
    return pickHandwrittenOpening(seed);
  }

  public async fetchReview(input: ReviewInput, seed: number): Promise<Review> {
    const telemetry = this.telemetry;
    let review: Review = pickHandwrittenReview(input, seed);
    try {
      const data = await this.post<{ stars?: number; text?: string; source?: Source }>("/api/write", { kind: "review", seed, ...input }, WRITER_TIMEOUT);
      if (typeof data.text === "string" && typeof data.stars === "number") {
        review = { stars: data.stars, text: data.text, source: data.source ?? "handwritten" };
      }
    } catch {
      // Keep the handwritten review.
    }
    telemetry.reviewSource = review.source;
    return review;
  }
}
