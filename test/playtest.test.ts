import { describe, expect, it } from "vitest";
import { buildCityMap } from "../src/city/map";
import { createPlayer, stepPlayer } from "../src/city/movement";
import { measureLaterCostsSync, replayEvening } from "../src/replay/counterfactual";
import { pickHandwrittenReview } from "../src/replay/fallbacks";
import { readProgress, recordFinishedRun } from "../src/replay/storage";
import { adviceFor, canLock, codeRoute, openJobs } from "../src/rules/advice";
import { beginTelegraph, buildDecisionPayload, createRun, laterMessage, performPlaceAction, stepRun, triggerCodeTrap } from "../src/rules/engine";
import { getLegalMoves } from "../src/rules/moves";
import { isWin, judgeRun } from "../src/rules/outcome";
import type { ModeId, Run, Setup } from "../src/rules/types";
import { chooseLocalThiefMove } from "../src/thief/localThief";

const NONE: Setup = { theftProtection: false, simPin: false, paperCodes: false };
const ALL: Setup = { theftProtection: true, simPin: true, paperCodes: true };

function idle(seed: number, night: number, setup: Setup, mode: ModeId = "seven_nights"): Run {
  const run = createRun({ seed, mode, night });
  for (let i = 0; i < 1000 && !run.ended; i += 1) {
    const out = stepRun(run, setup, 0.25);
    if (out.needsDecision && !run.ended) beginTelegraph(run, setup, chooseLocalThiefMove(buildDecisionPayload(run, setup), seed + i * 31));
  }
  return run;
}

describe("how a night ends", () => {
  it("never calls a total loss a win, in words or in the streak", () => {
    let emptied = 0;
    for (let seed = 1; seed <= 150; seed += 1) {
      const run = idle(seed, 1 + (seed % 7), NONE);
      expect(run.ended).toBe(true);
      const result = judgeRun(run);
      if (run.money === 0) {
        emptied += 1;
        expect(result.won).toBe(false);
        expect(`${result.spoken} ${result.printed}`).not.toMatch(/locked out/i);
      }
      const saved = recordFinishedRun({ ...readProgress(null), streak: 4 }, { ...run, mode: "he_remembers" }, NONE);
      expect(saved.streak).toBe(isWin(run.money, run.familyLoss) ? 5 : 0);
    }
    expect(emptied).toBeGreaterThan(20);
  });

  it("keeps going while the last payment can still be held", () => {
    const run = createRun({ seed: 3, mode: "seven_nights", night: 5 });
    Object.assign(run, { money: 0, upi: "his", email: "his", chat: "his", messagesRead: true, familyAsks: 3, darkUsed: true, time: 60 });
    run.transfers.push({ time: 59, amount: 12000, move: "send_money", held: false });
    expect(getLegalMoves(run, NONE)).toHaveLength(0);
    stepRun(run, NONE, 0.1);
    expect(run.ended).toBe(false);
    expect(performPlaceAction(run, NONE, "helpline").ok).toBe(true);
    expect(run.money).toBe(12000);
  });

  it("honours a report that was started in time", () => {
    const run = createRun({ seed: 3, mode: "seven_nights", night: 1 });
    run.money = 40000;
    run.time = 32.5;
    run.transfers.push({ time: 10, amount: 8000, move: "shop_card", held: false });
    expect(performPlaceAction(run, NONE, "helpline", { startedAt: 29.5 }).ok).toBe(true);
    run.transfers.push({ time: 10, amount: 8000, move: "shop_card", held: false });
    expect(performPlaceAction(run, NONE, "helpline", { startedAt: 31 }).ok).toBe(false);
  });
});

describe("SIM and lock", () => {
  it("only helps him when a code reaches a screen he can read", () => {
    const at = (change: Partial<Run>, setup: Setup) => {
      const run = createRun({ seed: 1, mode: "he_remembers" });
      Object.assign(run, { thiefPhase: "acting", activeMove: "shop_card", activeMoveRemaining: 5.9, activeMoveTotal: 6 }, change);
      const out = triggerCodeTrap(run, setup, "bank");
      return { ...out, left: run.activeMoveRemaining, counted: run.codesSentToThief };
    };
    expect(at({}, ALL)).toMatchObject({ delivered: true, counted: 1 });
    expect(at({}, ALL).left).toBeCloseTo(1.9);
    for (const change of [{ sim: "blocked" }, { online: false }, { phoneLocked: true }] as Array<Partial<Run>>) {
      expect(at(change, ALL)).toMatchObject({ delivered: false, counted: 0, left: 5.9 });
    }
    expect(at({ phoneLocked: true, sim: "moved" }, ALL).delivered).toBe(true);
  });

  it("needs your own SIM in the phone for a direct lock as well as a waiting one", () => {
    for (const sim of ["moved", "blocked"] as const) {
      const run = createRun({ seed: 1, mode: "seven_nights", night: 4 });
      run.sim = sim;
      expect(canLock(run, ALL)).toBe(false);
      expect(performPlaceAction(run, ALL, "tea_stall").ok).toBe(false);
      expect(run.phoneLocked).toBe(false);
    }
  });

  it("says so when blocking the SIM cancels a waiting lock", () => {
    const run = createRun({ seed: 1, mode: "seven_nights", night: 3 });
    run.online = false;
    performPlaceAction(run, ALL, "tea_stall");
    expect(run.lockWaiting).toBe(true);
    expect(performPlaceAction(run, ALL, "sim_shop").message).toMatch(/waiting lock is cancelled/);
  });

  it("takes nothing while the phone is offline", () => {
    const run = createRun({ seed: 1, mode: "seven_nights", night: 5 });
    Object.assign(run, { online: false, upi: "his", chat: "his", email: "his" });
    expect(getLegalMoves(run, NONE)).toEqual(expect.not.arrayContaining(["send_money", "shop_card", "ask_family", "take_email"]));
  });
});

describe("guidance", () => {
  it("never suggests something the rules would refuse", () => {
    const run = createRun({ seed: 1, mode: "seven_nights", night: 1 });
    performPlaceAction(run, NONE, "tea_stall");
    run.activeMove = "take_email";
    expect(adviceFor("take_email", run, NONE, 5)).not.toMatch(/lock the phone/i);
    expect(adviceFor("take_email", run, { ...NONE, paperCodes: true }, 5)).toMatch(/backup codes/);
    run.activeMoveRemaining = 3;
    expect(adviceFor("shop_card", run, NONE, 9)).toMatch(/too late for this one/i);
    expect(adviceFor("shop_card", run, NONE, 2)).toBe("Freeze the bank to stop it");
    expect(openJobs(run, NONE)).not.toContain("tea_stall");
  });

  it("only predicts places the player can see a reason to visit", () => {
    for (let seed = 0; seed < 400; seed += 1) {
      const run = createRun({ seed, mode: "seven_nights", night: 4 });
      beginTelegraph(run, NONE, chooseLocalThiefMove(buildDecisionPayload(run, NONE), seed));
      expect(["veg_cart", "helpline"]).not.toContain(run.ownerPrediction);
      expect(openJobs(run, NONE)).toContain(run.ownerPrediction);
    }
  });
});

describe("the receipt's claims", () => {
  it("only quotes a Later that was really pressed", () => {
    const run = createRun({ seed: 1, mode: "seven_nights", prompts: { theftProtection: { setting: "theftProtection", status: "later", at: "8:45 PM" }, simPin: { setting: "simPin", status: "unanswered", at: "8:46 PM" } } });
    expect(laterMessage(run, "theftProtection", "Remote Lock")).toContain("You pressed Later at 8:45 PM");
    expect(laterMessage(run, "simPin", "SIM PIN")).not.toContain("Later");
    expect(laterMessage(run, "paperCodes", "Backup codes")).not.toMatch(/Later|PM/);
  });

  it("replays the player's own evening and invents nothing for an idle one", () => {
    const seed = 123;
    const costs = measureLaterCostsSync({ seed, mode: "seven_nights", night: 1, setup: NONE, actions: [] }, 60);
    for (const c of costs) expect(c).toMatchObject({ moneyDelta: 0 });
    const locked = measureLaterCostsSync({ seed, mode: "seven_nights", night: 1, setup: NONE, actions: [{ time: 6, kind: "use", place: "tea_stall" }, { time: 16, kind: "use", place: "sim_shop", rightCounter: true }, { time: 27, kind: "use", place: "bank" }] }, 60);
    expect(locked.find((c) => c.setting === "theftProtection")!.moneyDelta).toBeGreaterThan(0);
    expect(codeRoute(createRun({ seed, mode: "seven_nights" }), NONE)).toBe("delivered");
    expect(replayEvening({ seed, mode: "seven_nights", night: 1, setup: NONE, actions: [] }, 20).kept).toBeLessThan(20000);
  });

  it("remembers in the review that the phone was locked before he guessed the PIN", () => {
    const text = pickHandwrittenReview({ endReason: "locked_out", money: 8000, startingMoney: 48000, familyLoss: 0, codesSentToThief: 0, phoneLocked: false, timesLocked: 1, pinGuessed: true, simBlocked: false, bankFrozen: false, familyWarned: false, item: "ginger", predictionsCorrect: 0, movesCompleted: ["guess_pin"] }, 0).text;
    expect(text).toMatch(/guess the PIN/);
    expect(text).not.toMatch(/left unlocked/i);
  });
});

describe("saves", () => {
  it("drops bad entries and keeps the rest", () => {
    const saved = readProgress(JSON.stringify({ sevenNightsNight: 4, streak: 2, pastRoutes: [null, ["bank", "nowhere", 7], [], ["home"]], nightsWon: [1, "x", 9], sevenNightsSetup: null }));
    expect(saved).toMatchObject({ sevenNightsNight: 4, streak: 2, pastRoutes: [["bank"], ["home"]], nightsWon: [1] });
    for (const broken of ["{", "null", "[]", '"text"', '{"pastRoutes":{"a":1}}']) expect(readProgress(broken).sevenNightsNight).toBe(1);
  });
});

describe("sprinting", () => {
  it("tires and recovers cleanly at every frame rate", () => {
    const map = buildCityMap("seven_nights", 1, "none");
    for (const fps of [20, 30, 60, 120]) {
      const player = createPlayer(15.5, 28.5);
      let flips = 0;
      let was = false;
      let tired = false;
      for (let i = 0; i < 12 * fps; i += 1) {
        const t = i / fps;
        stepPlayer(player, map, { dx: Math.cos(t * 2) >= 0 ? 1 : -1, dy: 0, sprint: true }, 1 / fps);
        if (player.sprinting !== was) flips += 1;
        was = player.sprinting;
        tired ||= player.exhausted;
      }
      expect(tired).toBe(true);
      expect(flips).toBeLessThan(14);
    }
  });
});
