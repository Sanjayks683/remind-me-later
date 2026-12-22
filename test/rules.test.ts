import { describe, expect, it } from "vitest";
import {
  beginTelegraph,
  buildDecisionPayload,
  createRun,
  performPlaceAction,
  stepRun,
  triggerCodeTrap,
} from "../src/rules/engine";
import { applyMove, getLegalMoves } from "../src/rules/moves";
import { BASE_PLACES, distanceBetweenPlaces, getPlaceById } from "../src/rules/places";
import { mulberry32 } from "../src/rules/rng";
import {
  MAX_RUN_SECONDS,
  PLAYER_SPEED_TILES,
  STARTING_BALANCE,
  STARTING_MONEY_WIN_THRESHOLD,
  type ActionablePlaceId,
  type Setup,
} from "../src/rules/types";
import { chooseLocalThiefMove } from "../src/thief/localThief";

function simulateBotRun(
  seed: number,
  setup: Setup,
  order: ActionablePlaceId[],
  firstTimer: boolean,
  night = 4,
) {
  const rng = mulberry32(seed);
  const run = createRun({ seed, mode: "seven_nights", night });
  let currentPlace: ActionablePlaceId | "bus_stop" = "bus_stop";
  let targetIdx = 0;
  let travelRemaining = 0;
  let actionRemaining = 0;
  let acting = false;
  let hesitateRemaining = firstTimer ? 4.5 + rng() * 2.5 : 0;

  const scheduleNextTarget = () => {
    while (targetIdx < order.length) {
      const next = order[targetIdx];
      const dist = distanceBetweenPlaces(currentPlace, next, BASE_PLACES);
      travelRemaining = dist / PLAYER_SPEED_TILES + (firstTimer ? 2.8 + rng() * 2.5 : 0.35);
      acting = false;
      return;
    }
    travelRemaining = Infinity;
  };
  scheduleNextTarget();

  const dt = 0.25;
  let steps = 0;
  while (!run.ended && steps < 1000) {
    steps += 1;
    const outcome = stepRun(run, setup, dt);
    if (outcome.needsDecision && !run.ended) {
      const payload = buildDecisionPayload(run, setup);
      const decision = chooseLocalThiefMove(payload, seed + steps * 97);
      if (decision.nextMove) {
        expect(payload.legalMoves).toContain(decision.nextMove);
      }
      beginTelegraph(run, setup, decision);
    }

    if (run.ended) break;

    if (hesitateRemaining > 0) {
      hesitateRemaining -= dt;
      continue;
    }

    if (!acting && targetIdx < order.length) {
      travelRemaining -= dt;
      if (travelRemaining <= 0) {
        const place = order[targetIdx];
        const def = getPlaceById(place, BASE_PLACES);
        currentPlace = place;
        actionRemaining = def.holdSeconds + (firstTimer ? 2.2 : 0);
        if (firstTimer && place === "sim_shop" && rng() < 0.45) {
          actionRemaining += 6;
        }
        acting = true;
      }
    } else if (acting && targetIdx < order.length) {
      actionRemaining -= dt;
      if (actionRemaining <= 0) {
        const place = order[targetIdx];
        if (firstTimer && (place === "sim_shop" || place === "bank") && rng() < 0.55) {
          triggerCodeTrap(run, setup, place);
        }
        performPlaceAction(run, setup, place);
        acting = false;
        targetIdx += 1;
        scheduleNextTarget();
      }
    }
  }

  return run;
}

describe("game rules invariants", () => {
  it("never offers an illegal move and keeps money within bounds across runs", () => {
    for (let i = 1; i <= 40; i += 1) {
      const setup: Setup = {
        theftProtection: i % 2 === 0,
        simPin: i % 3 === 0,
        paperCodes: i % 5 === 0,
      };
      const run = simulateBotRun(
        1000 + i,
        setup,
        ["tea_stall", "sim_shop", "bank", "cyber_cafe", "veg_cart", "home"],
        i % 4 === 0,
      );
      expect(run.money).toBeGreaterThanOrEqual(0);
      expect(run.money).toBeLessThanOrEqual(STARTING_BALANCE);
      expect(run.ended).toBe(true);
      expect(run.time).toBeLessThanOrEqual(MAX_RUN_SECONDS + 0.5);
    }
  });

  it("never lets a lock request succeed after the SIM is blocked", () => {
    const setup: Setup = { theftProtection: true, simPin: false, paperCodes: true };
    const run = createRun({ seed: 42, mode: "seven_nights", night: 4 });
    const simResult = performPlaceAction(run, setup, "sim_shop");
    expect(simResult.ok).toBe(true);
    expect(run.sim).toBe("blocked");

    const lockResult = performPlaceAction(run, setup, "tea_stall");
    expect(lockResult.ok).toBe(false);
    expect(run.phoneLocked).toBe(false);
  });

  it("applies a waiting lock the moment the thief comes back online", () => {
    const setup: Setup = { theftProtection: true, simPin: true, paperCodes: true };
    const run = createRun({ seed: 99, mode: "seven_nights", night: 3 });
    applyMove(run, setup, "go_dark");
    expect(run.online).toBe(false);

    const waitRes = performPlaceAction(run, setup, "tea_stall");
    expect(waitRes.ok).toBe(true);
    expect(run.lockWaiting).toBe(true);
    expect(run.phoneLocked).toBe(false);

    expect(getLegalMoves(run, setup)).toContain("come_online");
    applyMove(run, setup, "come_online");
    expect(run.online).toBe(true);
    expect(run.lockWaiting).toBe(false);
    expect(run.phoneLocked).toBe(true);
  });

  it("produces the identical receipt for the same seed and inputs", () => {
    const setup: Setup = { theftProtection: false, simPin: false, paperCodes: false };
    const order: ActionablePlaceId[] = ["sim_shop", "tea_stall", "bank"];
    const a = simulateBotRun(777, setup, order, false);
    const b = simulateBotRun(777, setup, order, false);

    expect(a.money).toBe(b.money);
    expect(a.familyLoss).toBe(b.familyLoss);
    expect(a.time).toBe(b.time);
    expect(a.endReason).toBe(b.endReason);
    expect(a.log.length).toBe(b.log.length);
  });

  it("satisfies the 500-game bot balance targets", () => {
    const games = 500;
    const winRate = (setup: Setup, order: ActionablePlaceId[], firstTimer: boolean) => {
      let wins = 0;
      for (let i = 0; i < games; i += 1) {
        const run = simulateBotRun(20000 + i, setup, order, firstTimer);
        if (run.money >= STARTING_MONEY_WIN_THRESHOLD) wins += 1;
      }
      return wins / games;
    };

    const nothing: Setup = { theftProtection: false, simPin: false, paperCodes: false };
    const protectedPhone: Setup = { theftProtection: true, simPin: false, paperCodes: false };

    const panicFirstTimer = winRate(nothing, ["sim_shop", "tea_stall", "bank"], true);
    const lockFirstProtected = winRate(protectedPhone, ["tea_stall", "sim_shop", "bank"], false);
    const simFirstProtected = winRate(protectedPhone, ["sim_shop", "tea_stall", "bank"], false);

    expect(panicFirstTimer).toBeLessThan(0.2);
    expect(lockFirstProtected - simFirstProtected).toBeGreaterThanOrEqual(0.4);
  });

  it("gates mechanics by night and scales thief speed across Seven Nights", () => {
    const setup: Setup = { theftProtection: true, simPin: false, paperCodes: true };

    const n1 = createRun({ seed: 10, mode: "seven_nights", night: 1 });
    expect(getLegalMoves(n1, setup)).not.toContain("go_dark");
    beginTelegraph(n1, setup, {
      nextMove: "read_messages",
      moveProbabilities: { read_messages: 1 },
      ownerNext: "tea_stall",
      ownerProbabilities: { tea_stall: 1 },
      confidence: 1,
      source: "local",
      latencyMs: 0,
    });
    expect(n1.ownerPrediction).toBeNull();
    n1.phoneLocked = true;
    expect(getLegalMoves(n1, setup)).not.toContain("move_sim");

    const n2 = createRun({ seed: 10, mode: "seven_nights", night: 2 });
    beginTelegraph(n2, setup, {
      nextMove: "read_messages",
      moveProbabilities: { read_messages: 1 },
      ownerNext: "tea_stall",
      ownerProbabilities: { tea_stall: 1 },
      confidence: 1,
      source: "local",
      latencyMs: 0,
    });
    expect(n2.ownerPrediction).toBe("tea_stall");
    expect(getLegalMoves(n2, setup)).not.toContain("go_dark");

    const n3 = createRun({ seed: 10, mode: "seven_nights", night: 3 });
    expect(getLegalMoves(n3, setup)).toContain("go_dark");
    n3.phoneLocked = true;
    expect(getLegalMoves(n3, setup)).not.toContain("move_sim");

    const n4 = createRun({ seed: 10, mode: "seven_nights", night: 4 });
    n4.phoneLocked = true;
    expect(getLegalMoves(n4, setup)).toContain("move_sim");

    // A route with a detour, because the best route can win every night when played perfectly.
    const nightWinRate = (night: number) => {
      let wins = 0;
      for (let i = 0; i < 200; i += 1) {
        const run = simulateBotRun(30000 + i, setup, ["home", "sim_shop", "tea_stall", "bank"], false, night);
        if (run.money >= STARTING_MONEY_WIN_THRESHOLD) wins += 1;
      }
      return wins / 200;
    };

    expect(nightWinRate(2)).toBeGreaterThan(nightWinRate(7));
  });

  it("finishes a full run completely offline with local thief fallback", () => {
    const setup: Setup = { theftProtection: true, simPin: true, paperCodes: true };
    const run = simulateBotRun(
      5001,
      setup,
      ["tea_stall", "sim_shop", "bank", "cyber_cafe", "home"],
      false,
    );
    expect(run.ended).toBe(true);
    expect(run.endReason).not.toBeNull();
  });
});
