import { describe, expect, it } from "vitest";
import { pickHandwrittenReview } from "../src/replay/fallbacks";
import { measureLaterCostsSync, replayOnce } from "../src/replay/counterfactual";
import { paymentBeingReported, recoverablePayment, secondsToReport } from "../src/rules/advice";
import { beginHold, beginTelegraph, buildDecisionPayload, cancelHold, createRun, performPlaceAction, stepRun, triggerCodeTrap } from "../src/rules/engine";
import { getLegalMoves } from "../src/rules/moves";
import { judgeRun, isWin } from "../src/rules/outcome";
import type { ActionablePlaceId, ModeId, MoveId, Run, Setup, ThiefDecision } from "../src/rules/types";
import { chooseLocalThiefMove } from "../src/thief/localThief";

const NONE: Setup = { theftProtection: false, simPin: false, paperCodes: false };
const ALL: Setup = { theftProtection: true, simPin: true, paperCodes: true };

const decide = (nextMove: MoveId, ownerNext: ActionablePlaceId | null = null): ThiefDecision => ({
  nextMove, moveProbabilities: { [nextMove]: 1 }, ownerNext, ownerProbabilities: {}, confidence: 1, source: "local", latencyMs: 0,
});

/** The thief is finished, and one payment is `age` seconds old. */
function cornered(age: number, extra: Partial<Run> = {}): Run {
  const run = createRun({ seed: 3, mode: "seven_nights", night: 7 });
  Object.assign(run, { bankFrozen: true, money: 40000, upi: "his", email: "his", chat: "his", messagesRead: true, familyAsks: 3, darkUsed: true, time: 60 + age }, extra);
  run.transfers.push({ id: 1, time: 60, amount: 8000, move: "shop_card", held: false });
  return run;
}

/** The scene's own order: rules first, then the hold. Returns true if the hold completed. */
function holdBooth(run: Run, setup: Setup, fps: number, seconds: number, each?: (run: Run) => void): boolean {
  beginHold(run, "helpline");
  let held = 0;
  while (held < seconds) {
    stepRun(run, setup, 1 / fps);
    if (run.ended) return false;
    each?.(run);
    held += 1 / fps;
    if (held >= 3) return performPlaceAction(run, setup, "helpline").ok;
  }
  cancelHold(run, setup);
  return false;
}

describe("a report to 1930", () => {
  it("always completes when it began in time, at any frame rate", () => {
    for (const fps of [10, 20, 60]) {
      for (const age of [10, 16.99, 17, 17.01, 18, 19.99, 20]) {
        const run = cornered(age);
        expect(getLegalMoves(run, NONE)).toHaveLength(0);
        expect(holdBooth(run, NONE, fps, 4), `${age}s at ${fps} fps`).toBe(true);
        expect(run.money).toBe(48000);
        expect(run.transfers.filter((t) => t.held)).toHaveLength(1);
        expect(run.log.filter((e) => e.kind === "player_helpline_hold")).toHaveLength(1);
        expect(run.ended).toBe(true);
        expect(run.endReason).toBe("locked_out");
      }
      const late = cornered(20.01);
      expect(recoverablePayment(late)).toBeNull();
      expect(holdBooth(late, NONE, fps, 4)).toBe(false);
      expect(late.money).toBe(40000);
    }
  });

  it("credits nothing if you let go, and ends at once if the window has passed", () => {
    const run = cornered(18);
    holdBooth(run, NONE, 20, 2.9);
    expect(run.money).toBe(40000);
    expect(run.hold).toBeNull();
    expect(run.ended).toBe(true);
    const early = cornered(5);
    holdBooth(early, NONE, 20, 2.9);
    expect(early.ended).toBe(false);
    expect(holdBooth(early, NONE, 20, 4)).toBe(true);
  });

  it("finishes even if the battery dies meanwhile, and the thief stays stopped", () => {
    for (const bankFrozen of [true, false]) {
      const run = cornered(5, { bankFrozen, battery: 0.2 });
      const before = run.log.length;
      expect(holdBooth(run, NONE, 20, 4)).toBe(true);
      expect(run.log.slice(before).some((e) => e.kind.startsWith("thief_move"))).toBe(false);
      expect(run.money).toBe(48000);
      expect(run.endReason).toBe("battery_dead");
      const dropped = cornered(5, { bankFrozen, battery: 0.2 });
      holdBooth(dropped, NONE, 20, 2.5);
      expect(dropped.ended).toBe(true);
      expect(dropped.money).toBe(40000);
    }
  });

  it("completes while he is in the middle of something else", () => {
    const run = createRun({ seed: 3, mode: "seven_nights", night: 1 });
    Object.assign(run, { money: 40000, time: 78 });
    run.transfers.push({ id: 1, time: 60, amount: 8000, move: "shop_card", held: false });
    beginTelegraph(run, NONE, decide("take_email"));
    expect(holdBooth(run, NONE, 60, 4)).toBe(true);
    expect(run.money).toBe(48000);
    expect(run.ended).toBe(false);
  });

  it("gives him moves again when the refund lands in an open account", () => {
    const run = cornered(18, { bankFrozen: false, money: 0 });
    expect(getLegalMoves(run, NONE)).toHaveLength(0);
    expect(holdBooth(run, NONE, 20, 4)).toBe(true);
    expect(run.ended).toBe(false);
    expect(stepRun(run, NONE, 0.05).needsDecision).toBe(true);
  });

  it("holds the payment you reported, not a newer one", () => {
    for (const amount of [12000, 8000]) {
      const run = cornered(10);
      let added = false;
      holdBooth(run, NONE, 20, 4, (r) => {
        if (!added && r.time > 72) {
          r.transfers.push({ id: 2, time: r.time, amount, move: "send_money", held: false });
          r.money -= amount;
          added = true;
        }
        expect(paymentBeingReported(r)?.id).toBe(1);
      });
      expect(run.transfers.map((t) => t.held)).toEqual([true, false]);
      expect(run.money).toBe(48000 - amount);
      expect(run.ended).toBe(false);
      expect(secondsToReport(run)).toBe(19);
      expect(holdBooth(run, NONE, 20, 4)).toBe(true);
      expect(run.money).toBe(48000);
    }
  });

  it("ignores a payment from the future and counts down on one clock", () => {
    const run = cornered(0);
    for (const [age, left] of [[0, 20], [10, 10], [17, 3], [19, 1], [20, 0]]) {
      run.time = 60 + age;
      expect(secondsToReport(run)).toBe(left);
    }
    run.time = 59;
    expect(recoverablePayment(run)).toBeNull();
  });
});

describe("his guess about where you'll go", () => {
  const start = (guess: ActionablePlaceId) => {
    const run = createRun({ seed: 1, mode: "seven_nights", night: 4 });
    beginTelegraph(run, ALL, decide("read_messages", guess));
    run.thiefPhase = "acting";
    run.activeMoveRemaining = 2;
    return run;
  };
  const next = (run: Run, guess: ActionablePlaceId) => {
    beginTelegraph(run, ALL, decide("shop_card", guess));
    run.thiefPhase = "acting";
    run.activeMoveRemaining = 4;
  };

  it("never touches an attack that began after your hold did", () => {
    for (const guess of ["home", "bank"] as const) {
      const run = start("bank");
      beginHold(run, "bank");
      next(run, guess);
      const out = performPlaceAction(run, ALL, "bank");
      expect(out).toMatchObject({ ok: true, prediction: "none" });
      expect(run.bankFrozen).toBe(true);
      expect(run.activeMoveRemaining).toBe(4);
      expect(run.predictionsCorrect + run.predictionsWrong).toBe(0);
      expect(run.activePredictionResolved).toBe(false);
    }
  });

  it("scores a hit or a miss once, on the attack it belongs to", () => {
    const hit = start("bank");
    beginHold(hit, "bank");
    expect(performPlaceAction(hit, ALL, "bank").prediction).toBe("hit");
    expect(hit.activeMoveRemaining).toBeCloseTo(1.4);
    expect(performPlaceAction(hit, ALL, "home").prediction).toBe("none");
    const miss = start("bank");
    beginHold(miss, "sim_shop");
    expect(performPlaceAction(miss, ALL, "sim_shop", { queueIndex: (miss.simRechargeIndex + 1) % 3 })).toMatchObject({ ok: false, prediction: "miss" });
    expect(miss.activeMoveRemaining).toBe(4);
    expect([hit.predictionsCorrect, hit.predictionsWrong, miss.predictionsCorrect, miss.predictionsWrong]).toEqual([1, 0, 0, 1]);
  });

  it("isn't tested by a cancelled hold or a quick code", () => {
    const run = start("bank");
    beginHold(run, "bank");
    cancelHold(run, ALL);
    triggerCodeTrap(run, ALL, "bank");
    expect(run.activePredictionResolved).toBe(false);
    expect(run.predictionsCorrect + run.predictionsWrong).toBe(0);
  });
});

describe("the verdict", () => {
  const ended = (change: Partial<Run>) => {
    const run = createRun({ seed: 1, mode: "seven_nights" });
    Object.assign(run, { ended: true, endReason: "locked_out" }, change);
    return judgeRun(run);
  };

  it("names what was saved and what was lost", () => {
    expect(ended({ phoneLocked: true })).toMatchObject({ won: true, headline: "He got nothing", printed: "HE'S LOCKED OUT" });
    const email = ended({ email: "his" });
    expect(email).toMatchObject({ won: true, headline: "You saved all ₹48,000", detail: "Amma's money is safe. He still has your email.", printed: "NO MOVES LEFT" });
    expect(email.spoken).toMatch(/still has your email/);
    expect(ended({ email: "safe" }).headline).toBe("He got nothing");
    expect(ended({ money: 0 })).toMatchObject({ won: false, headline: "Your account was emptied" });
    expect(ended({ money: 0 }).detail).toMatch(/Amma's money is safe/);
    expect(ended({ familyLoss: 18000, chat: "his" })).toMatchObject({ won: false, headline: "He got ₹18,000 from Amma", detail: "Your own ₹48,000 is safe. He still has your chat." });
    expect(ended({ money: 40000, familyLoss: 6000 }).detail).toMatch(/Amma lost ₹6,000/);
  });

  it("keeps the published win rule", () => {
    expect([isWin(36000, 0), isWin(35999, 0), isWin(48000, 6000)]).toEqual([true, false, false]);
    expect(ended({ money: 36000 }).won).toBe(true);
    expect(ended({ money: 35999 }).won).toBe(false);
  });

  it("says nothing was taken only when that's true, on every real ending", () => {
    for (let seed = 1; seed <= 210; seed += 1) {
      const mode: ModeId = seed % 3 ? "seven_nights" : "he_remembers";
      const run = playedNight(seed, mode, 1 + (seed % 7));
      const result = judgeRun(run);
      const clean = run.money === 48000 && run.familyLoss === 0 && run.email !== "his" && run.chat === "yours" && run.upi === "yours" && !run.messagesRead;
      expect(result.headline === "He got nothing").toBe(clean);
      expect(result.printed === "HE'S LOCKED OUT").toBe(run.phoneLocked && run.endReason === "locked_out");
      expect(result.detail.includes("email") && result.detail.includes("still has")).toBe(run.email === "his");
    }
  });

  it("is matched by the handwritten review", () => {
    const night = { endReason: "locked_out" as const, money: 48000, startingMoney: 48000, familyLoss: 0, codesSentToThief: 0, phoneLocked: false, timesLocked: 1, pinGuessed: true, chat: "yours" as const, simBlocked: true, bankFrozen: true, familyWarned: false, item: "ginger" as const, predictionsCorrect: 0, movesCompleted: ["take_email" as const] };
    expect(pickHandwrittenReview({ ...night, email: "his" }, 0).text).toMatch(/keep the email/);
    expect(pickHandwrittenReview({ ...night, email: "safe" }, 0).text).toMatch(/nothing/);
  });
});

/** A night with some player actions, held for real through the live update order. */
function playedNight(seed: number, mode: ModeId, night: number, decider = (run: Run, setup: Setup, k: number) => chooseLocalThiefMove(buildDecisionPayload(run, setup), seed + k * 17), setup: Setup = seed % 2 ? ALL : NONE, fps = 50): Run {
  const run = createRun({ seed, mode, night });
  const plan: Array<[number, ActionablePlaceId, number]> = seed % 5 === 0 ? [] : [[5, "tea_stall", 3], [14, "bank", 6], [24, "sim_shop", 5], [33, "helpline", 3], [38, "home", 3], [45, "helpline", 3]];
  let k = 0;
  let i = 0;
  let held = 0;
  for (let n = 0; n < 220 * fps && !run.ended; n += 1) {
    const out = stepRun(run, setup, 1 / fps);
    if (out.needsDecision && !run.ended) beginTelegraph(run, setup, decider(run, setup, k++));
    if (run.ended) break;
    const now = plan[i];
    if (run.hold) {
      held += 1 / fps;
      if (held >= now[2]) {
        performPlaceAction(run, setup, now[1], { queueIndex: run.simRechargeIndex });
        i += 1;
      }
    } else if (now && run.time >= now[0]) {
      beginHold(run, now[1]);
      held = 0;
    }
  }
  return run;
}

describe("replaying an evening", () => {
  it("saves and loses the same things as the live game when he makes the same choices", () => {
    let same = 0;
    let helped = 0;
    const nights = 200;
    for (let seed = 1; seed <= nights; seed += 1) {
      const made: ThiefDecision[] = [];
      const night = 1 + (seed % 7);
      const setup = seed % 2 ? ALL : NONE;
      const live = playedNight(seed, "seven_nights", night, (run, s, k) => (made[k] = chooseLocalThiefMove(buildDecisionPayload(run, s), seed + k * 17)), setup, 60);
      const again = replayOnce({ seed, mode: "seven_nights", night, setup, actions: live.actions }, (_run, _s, k) => made[k] ?? made[made.length - 1]);
      const facts = (r: Run) => [r.money, r.familyLoss, r.email, r.chat, r.endReason, r.transfers.map((t) => t.held)].join();
      if (facts(again) === facts(live)) same += 1;
      if (live.transfers.some((t) => t.held)) helped += 1;
    }
    // A hold that begins within a frame or two of his decision can fall either side of it.
    expect(same / nights).toBeGreaterThan(0.95);
    expect(helped).toBeGreaterThan(10);
  });

  it("meets the same guess when a hold spans two of his decisions", () => {
    const script = [decide("read_messages", "bank"), decide("take_email", "bank"), decide("shop_card", "home")];
    const run = createRun({ seed: 4, mode: "seven_nights", night: 4 });
    let k = 0;
    while (!run.ended && run.actions.length === 0) {
      if (stepRun(run, ALL, 1 / 60).needsDecision) beginTelegraph(run, ALL, script[k++] ?? script[2]);
      if (!run.hold && run.time > 3) beginHold(run, "bank");
      if (run.hold && run.time - run.hold.startedAt >= 6) performPlaceAction(run, ALL, "bank");
    }
    const again = replayOnce({ seed: 4, mode: "seven_nights", night: 4, setup: ALL, actions: run.actions }, (_r, _s, n) => script[n] ?? script[2]);
    expect(k).toBeGreaterThan(1);
    expect(run.predictionsCorrect + run.predictionsWrong).toBe(0);
    expect([again.predictionsCorrect, again.predictionsWrong, again.bankFrozen]).toEqual([0, 0, true]);
  });

  it("completes a late report in the replay too", () => {
    const live = createRun({ seed: 9, mode: "seven_nights", night: 1 });
    const script: ThiefDecision[] = [decide("shop_card"), decide("take_email"), decide("take_chat"), decide("read_messages")];
    let k = 0;
    let paid = -1;
    while (!live.ended && live.actions.length === 0) {
      const out = stepRun(live, NONE, 0.02);
      if (out.needsDecision) beginTelegraph(live, NONE, script[k++] ?? decide("shop_card"));
      if (paid < 0 && live.transfers[0]) paid = live.transfers[0].time;
      if (!live.hold && paid > 0 && live.time - paid >= 19.9) beginHold(live, "helpline");
      if (live.hold && live.time - live.hold.startedAt >= 3) performPlaceAction(live, NONE, "helpline");
    }
    expect(live.transfers[0].held).toBe(true);
    const again = replayOnce({ seed: 9, mode: "seven_nights", night: 1, setup: NONE, actions: live.actions }, (_r, _s, n) => script[n] ?? decide("shop_card"));
    expect(again.transfers[0].held).toBe(true);
  });

  it("still charges an idle evening nothing", () => {
    for (const c of measureLaterCostsSync({ seed: 5, mode: "seven_nights", night: 3, setup: NONE, actions: [] }, 60)) expect(c.moneyDelta).toBe(0);
  });
});
