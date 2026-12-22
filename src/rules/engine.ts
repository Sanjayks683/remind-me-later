import { applyMove, codesReadable, getLegalMoves, getMoveDuration } from "./moves";
import { pickRushEvent } from "./places";
import { mulberry32 } from "./rng";
import {
  ACTIONABLE_PLACES,
  CODE_TRAP_SPEEDUP_SECONDS,
  HELPLINE_WINDOW_SECONDS,
  MAX_RUN_SECONDS,
  STARTING_BALANCE,
  STARTING_BATTERY,
  TELEGRAPH_SECONDS,
  getModeSpeed,
  isEyeEnabled,
  type ActionablePlaceId,
  type BusItem,
  type DecisionRequestPayload,
  type ModeId,
  type MoveId,
  type PromptDecision,
  type Run,
  type SettingKey,
  type Setup,
  type ThiefDecision,
} from "./types";

const RECHARGE_POOL = [199, 239, 299, 349, 399, 449, 599];

export type CreateRunOptions = {
  seed: number;
  mode: ModeId;
  night?: number;
  streak?: number;
  rechargeAmount?: number;
  item?: BusItem;
  prompts?: Partial<Record<SettingKey, PromptDecision>>;
  startingMoney?: number;
};

export function buildSimCounters(
  seed: number,
  rechargeAmount: number,
): { counters: [number, number, number]; correctIndex: number } {
  const rng = mulberry32(seed ^ 0x3b4d2e11);
  const decoys = RECHARGE_POOL.filter((amt) => amt !== rechargeAmount);
  for (let i = decoys.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = decoys[i];
    decoys[i] = decoys[j];
    decoys[j] = tmp;
  }
  const triple: [number, number, number] = [rechargeAmount, decoys[0], decoys[1]];
  for (let i = triple.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = triple[i];
    triple[i] = triple[j];
    triple[j] = tmp;
  }
  const correctIndex = triple.indexOf(rechargeAmount);
  return { counters: triple, correctIndex };
}

export function createRun(options: CreateRunOptions): Run {
  const rechargeAmount = options.rechargeAmount ?? 349;
  const startingMoney = options.startingMoney ?? STARTING_BALANCE;
  const { counters, correctIndex } = buildSimCounters(options.seed, rechargeAmount);
  const rushEvent = pickRushEvent(options.mode, options.seed);
  const rng = mulberry32(options.seed ^ 0x7a12f345);
  const lunchStart = 28 + Math.floor(rng() * 18);

  const night =
    options.mode === "seven_nights"
      ? Math.max(1, Math.min(7, Math.floor(options.night ?? 1)))
      : 1;
  const thiefSpeed = getModeSpeed(options.mode, night, options.streak ?? 0);

  return {
    seed: options.seed,
    mode: options.mode,
    night,
    thiefSpeed,
    rushEvent,
    time: 0,
    battery: STARTING_BATTERY,
    online: true,
    phoneLocked: false,
    lockWaiting: false,
    sim: "working",
    email: "yours",
    chat: "yours",
    upi: "yours",
    messagesRead: false,
    darkUsed: false,
    familyAsks: 0,
    bankFrozen: false,
    familyWarned: false,
    hasItem: false,
    money: startingMoney,
    startingMoney,
    familyLoss: 0,
    codesSentToThief: 0,
    predictionsCorrect: 0,
    predictionsWrong: 0,
    lastPaymentFailed: false,
    transfers: [],
    simCounters: counters,
    simRechargeIndex: correctIndex,
    rechargeAmount,
    item: options.item ?? "curry leaves",
    thiefPhase: "idle",
    telegraphRemaining: 0,
    activeMove: null,
    activeMoveRemaining: 0,
    activeMoveTotal: 0,
    moveProbabilities: {},
    ownerPrediction: null,
    ownerProbabilities: {},
    visitedPlaces: [],
    routeTaken: [],
    activePredictionResolved: false,
    ended: false,
    endReason: null,
    log: [],
    prompts: options.prompts ? { ...options.prompts } : {},
    simLunchWindow: rushEvent === "sim_lunch" ? [lunchStart, lunchStart + 10] : null,
  };
}

export function getUnvisitedPlaces(run: Run): ActionablePlaceId[] {
  const visited = new Set(run.visitedPlaces);
  return ACTIONABLE_PLACES.filter((id) => !visited.has(id));
}

export function buildDecisionPayload(
  run: Run,
  setup: Setup,
  pastRoutes: ActionablePlaceId[][] = [],
): DecisionRequestPayload {
  return {
    mode: run.mode,
    night: run.night,
    thiefSpeed: run.thiefSpeed,
    battery: Number(run.battery.toFixed(1)),
    online: run.online,
    phoneLocked: run.phoneLocked,
    sim: run.sim,
    email: run.email,
    chat: run.chat,
    upi: run.upi,
    messagesRead: run.messagesRead,
    codesReadable: codesReadable(run, setup),
    bankFrozen: run.bankFrozen,
    familyWarned: run.familyWarned,
    familyAsks: run.familyAsks,
    money: run.money,
    lastPaymentFailed: run.lastPaymentFailed,
    legalMoves: getLegalMoves(run, setup),
    unvisitedPlaces: getUnvisitedPlaces(run),
    pastRoutes: run.mode === "he_remembers" ? pastRoutes.slice(-5) : [],
  };
}

export function beginTelegraph(run: Run, setup: Setup, decision: ThiefDecision): void {
  if (run.ended) return;
  const legal = getLegalMoves(run, setup);
  if (legal.length === 0) {
    finishRun(run, "locked_out");
    return;
  }

  const chosen =
    decision.nextMove && legal.includes(decision.nextMove) ? decision.nextMove : legal[0];
  const filteredProbs: Partial<Record<MoveId, number>> = {};
  let total = 0;
  for (const move of legal) {
    const val = Math.max(0, decision.moveProbabilities[move] ?? 0);
    filteredProbs[move] = val;
    total += val;
  }
  if (total <= 0) {
    const equal = 1 / legal.length;
    for (const move of legal) {
      filteredProbs[move] = equal;
    }
  } else {
    for (const move of legal) {
      filteredProbs[move] = (filteredProbs[move] ?? 0) / total;
    }
  }

  const unvisited = getUnvisitedPlaces(run);
  const eyeActive = isEyeEnabled(run.mode, run.night);
  const ownerPrediction =
    eyeActive && decision.ownerNext && unvisited.includes(decision.ownerNext)
      ? decision.ownerNext
      : eyeActive
        ? unvisited[0] ?? null
        : null;

  run.thiefPhase = "telegraph";
  run.telegraphRemaining = TELEGRAPH_SECONDS;
  run.activeMove = chosen;
  run.moveProbabilities = filteredProbs;
  run.ownerPrediction = ownerPrediction;
  run.ownerProbabilities = eyeActive ? decision.ownerProbabilities ?? {} : {};
  run.activePredictionResolved = false;
}

export function finishRun(run: Run, reason: "locked_out" | "battery_dead"): void {
  if (run.ended) return;
  run.ended = true;
  run.endReason = reason;
  run.thiefPhase = "idle";
  run.activeMove = null;
  run.activeMoveRemaining = 0;
  run.telegraphRemaining = 0;
  run.log.push({
    time: run.time,
    kind: "run_ended",
    detail:
      reason === "locked_out"
        ? "Locked out. He ran out of moves."
        : "His battery died. The race is over.",
  });
}

export type StepOutcome = {
  completedMove: MoveId | null;
  startedMove: MoveId | null;
  needsDecision: boolean;
  endedNow: boolean;
};

export function stepRun(run: Run, setup: Setup, dt: number): StepOutcome {
  const outcome: StepOutcome = {
    completedMove: null,
    startedMove: null,
    needsDecision: false,
    endedNow: false,
  };
  if (run.ended) return outcome;

  const safeDt = Math.max(0, dt);
  run.time += safeDt;

  const drainRate = run.online ? 0.2 : 0.1;
  run.battery = Math.max(0, run.battery - drainRate * safeDt);

  if (run.battery <= 0 || run.time >= MAX_RUN_SECONDS) {
    finishRun(run, "battery_dead");
    outcome.endedNow = true;
    return outcome;
  }

  if (run.thiefPhase === "idle") {
    const legal = getLegalMoves(run, setup);
    if (legal.length === 0) {
      finishRun(run, "locked_out");
      outcome.endedNow = true;
      return outcome;
    }
    outcome.needsDecision = true;
    return outcome;
  }

  if (run.thiefPhase === "telegraph") {
    run.telegraphRemaining -= safeDt;
    if (run.telegraphRemaining <= 0) {
      const legal = getLegalMoves(run, setup);
      if (legal.length === 0) {
        finishRun(run, "locked_out");
        outcome.endedNow = true;
        return outcome;
      }
      const move = run.activeMove && legal.includes(run.activeMove) ? run.activeMove : legal[0];
      const duration = getMoveDuration(move, run);
      run.thiefPhase = "acting";
      run.activeMove = move;
      run.activeMoveTotal = duration;
      run.activeMoveRemaining = duration;
      outcome.startedMove = move;
      run.log.push({
        time: run.time,
        kind: "thief_move_started",
        move,
        detail: `Starting ${move}`,
      });
    }
    return outcome;
  }

  if (run.thiefPhase === "acting" && run.activeMove) {
    run.activeMoveRemaining -= safeDt;
    if (run.activeMoveRemaining <= 0) {
      const doneMove = run.activeMove;
      applyMove(run, setup, doneMove);
      outcome.completedMove = doneMove;
      run.activeMove = null;
      run.activeMoveRemaining = 0;
      run.activeMoveTotal = 0;
      run.moveProbabilities = {};
      run.thiefPhase = "idle";

      if (run.battery <= 0) {
        finishRun(run, "battery_dead");
        outcome.endedNow = true;
      } else if (getLegalMoves(run, setup).length === 0) {
        finishRun(run, "locked_out");
        outcome.endedNow = true;
      } else {
        outcome.needsDecision = true;
      }
    }
  }

  return outcome;
}

export function resolvePredictionAtPlace(
  run: Run,
  place: ActionablePlaceId,
): "hit" | "miss" | "none" {
  if (!run.ownerPrediction || run.activePredictionResolved || run.thiefPhase === "idle") {
    return "none";
  }

  run.activePredictionResolved = true;
  if (place === run.ownerPrediction) {
    run.predictionsCorrect += 1;
    if (run.thiefPhase === "acting") {
      run.activeMoveRemaining = Math.max(0.2, run.activeMoveRemaining * 0.7);
    } else if (run.thiefPhase === "telegraph") {
      run.telegraphRemaining = Math.max(0.1, run.telegraphRemaining * 0.7);
    }
    run.log.push({
      time: run.time,
      kind: "thief_prediction_hit",
      place,
      detail: `He guessed you'd run to ${place}.`,
    });
    return "hit";
  }

  run.predictionsWrong += 1;
  if (run.thiefPhase === "acting") {
    run.activeMoveRemaining += 2;
  } else if (run.thiefPhase === "telegraph") {
    run.telegraphRemaining += 2;
  }
  run.log.push({
    time: run.time,
    kind: "thief_prediction_miss",
    place,
    detail: `You faked him out by going to ${place}.`,
  });
  return "miss";
}

function recordVisit(run: Run, place: ActionablePlaceId): void {
  if (!run.visitedPlaces.includes(place)) {
    run.visitedPlaces.push(place);
  }
  run.routeTaken.push(place);
}

export function laterMessage(run: Run, key: SettingKey, label: string): string {
  const prompt = run.prompts[key];
  if (prompt && !prompt.enabled && prompt.pressedAt) {
    return `${label} was never turned on. You pressed Later at ${prompt.pressedAt}.`;
  }
  return `${label} is off.`;
}

export type PlaceActionResult = {
  ok: boolean;
  message: string;
  callback?: string;
  prediction?: "hit" | "miss" | "none";
};

export function performPlaceAction(
  run: Run,
  setup: Setup,
  place: ActionablePlaceId,
  option?: { queueIndex?: number },
): PlaceActionResult {
  if (run.ended) {
    return { ok: false, message: "The run has already ended." };
  }

  const prediction = resolvePredictionAtPlace(run, place);
  recordVisit(run, place);

  switch (place) {
    case "tea_stall": {
      if (run.phoneLocked) {
        return { ok: true, message: "Your phone is already locked.", prediction };
      }
      if (run.sim === "blocked") {
        const msg = "SIM is already blocked. Remote Lock needs a working SIM.";
        run.log.push({ time: run.time, kind: "player_lock_failed", place, detail: msg });
        return { ok: false, message: msg, prediction };
      }
      if (!setup.theftProtection) {
        const cb = laterMessage(run, "theftProtection", "Remote Lock");
        run.log.push({ time: run.time, kind: "player_lock_failed", place, detail: cb });
        return { ok: false, message: cb, callback: cb, prediction };
      }
      if (!run.online) {
        run.lockWaiting = true;
        const msg = "Lock request sent. It will lock the instant he reconnects.";
        run.log.push({ time: run.time, kind: "player_lock_waiting", place, detail: msg });
        return { ok: true, message: msg, prediction };
      }
      run.phoneLocked = true;
      run.log.push({
        time: run.time,
        kind: "player_lock",
        place,
        detail: "Phone locked from the tea stall.",
      });
      if (getLegalMoves(run, setup).length === 0) {
        finishRun(run, "locked_out");
      }
      return { ok: true, message: "Phone locked.", prediction };
    }

    case "sim_shop": {
      if (run.sim === "blocked") {
        return { ok: true, message: "Your SIM is already blocked.", prediction };
      }
      if (
        run.simLunchWindow &&
        run.time >= run.simLunchWindow[0] &&
        run.time <= run.simLunchWindow[1]
      ) {
        return {
          ok: false,
          message: "Shutter half-down for lunch. Back in a few seconds.",
          prediction,
        };
      }
      if (
        option?.queueIndex !== undefined &&
        option.queueIndex !== run.simRechargeIndex
      ) {
        const msg = `Wrong counter. Your last recharge was ₹${run.rechargeAmount}.`;
        run.log.push({
          time: run.time,
          kind: "player_sim_wrong_queue",
          place,
          detail: msg,
        });
        return { ok: false, message: msg, prediction };
      }
      run.sim = "blocked";
      run.lockWaiting = false;
      run.log.push({
        time: run.time,
        kind: "player_sim_blocked",
        place,
        detail: "SIM blocked. Codes can no longer reach him.",
      });
      if (getLegalMoves(run, setup).length === 0) {
        finishRun(run, "locked_out");
      }
      return { ok: true, message: "SIM blocked. No more codes.", prediction };
    }

    case "bank": {
      if (run.bankFrozen) {
        return { ok: true, message: "Account is already frozen.", prediction };
      }
      run.bankFrozen = true;
      run.log.push({
        time: run.time,
        kind: "player_bank_frozen",
        place,
        detail: "Bank account frozen.",
      });
      if (getLegalMoves(run, setup).length === 0) {
        finishRun(run, "locked_out");
      }
      return { ok: true, message: "Bank account frozen.", prediction };
    }

    case "cyber_cafe": {
      if (run.email === "safe") {
        return { ok: true, message: "Email is already secured.", prediction };
      }
      if (!setup.paperCodes) {
        const cb = laterMessage(run, "paperCodes", "Backup codes");
        run.log.push({ time: run.time, kind: "player_email_failed", place, detail: cb });
        return { ok: false, message: cb, callback: cb, prediction };
      }
      run.email = "safe";
      run.log.push({
        time: run.time,
        kind: "player_email_safe",
        place,
        detail: "Email reclaimed using your paper backup codes.",
      });
      if (getLegalMoves(run, setup).length === 0) {
        finishRun(run, "locked_out");
      }
      return { ok: true, message: "Email secured with paper codes.", prediction };
    }

    case "veg_cart": {
      run.hasItem = true;
      run.log.push({
        time: run.time,
        kind: "player_item_picked",
        place,
        detail: `Picked up ${run.item}.`,
      });
      return { ok: true, message: `Picked up ${run.item}.`, prediction };
    }

    case "home": {
      if (run.familyWarned) {
        return { ok: true, message: "Amma is already warned.", prediction };
      }
      if (run.chat === "his" && !run.hasItem) {
        const msg = `He already messaged her. Bring ${run.item} so she believes it's you.`;
        run.log.push({ time: run.time, kind: "player_family_refused", place, detail: msg });
        return { ok: false, message: msg, prediction };
      }
      run.familyWarned = true;
      run.log.push({
        time: run.time,
        kind: "player_family_warned",
        place,
        detail: "Amma knows the phone is stolen.",
      });
      if (getLegalMoves(run, setup).length === 0) {
        finishRun(run, "locked_out");
      }
      return { ok: true, message: "Amma is warned.", prediction };
    }

    case "helpline": {
      const candidate = [...run.transfers]
        .reverse()
        .find((t) => !t.held && run.time - t.time <= HELPLINE_WINDOW_SECONDS);
      if (!candidate) {
        const msg = "No transfer from the last 20 seconds to hold.";
        run.log.push({ time: run.time, kind: "player_helpline_miss", place, detail: msg });
        return { ok: false, message: msg, prediction };
      }
      candidate.held = true;
      const before = run.money;
      run.money = Math.min(run.startingMoney, Math.max(0, run.money + candidate.amount));
      const restored = run.money - before;
      run.log.push({
        time: run.time,
        kind: "player_helpline_hold",
        place,
        amount: restored,
        detail: `1930 held ₹${restored.toLocaleString("en-IN")}.`,
      });
      return {
        ok: true,
        message: `1930 placed a hold on ₹${restored.toLocaleString("en-IN")}.`,
        prediction,
      };
    }
  }
}

export function triggerCodeTrap(run: Run, place: ActionablePlaceId): void {
  if (run.ended) return;
  run.codesSentToThief += 1;
  if (run.thiefPhase === "acting") {
    run.activeMoveRemaining = Math.max(0.1, run.activeMoveRemaining - CODE_TRAP_SPEEDUP_SECONDS);
  } else if (run.thiefPhase === "telegraph") {
    run.telegraphRemaining = Math.max(0.1, run.telegraphRemaining - CODE_TRAP_SPEEDUP_SECONDS);
  }
  run.log.push({
    time: run.time,
    kind: "player_code_trap",
    place,
    detail: `Verification code sent to your stolen number from ${place}.`,
  });
}

export function isHelplineReady(run: Run): boolean {
  return run.transfers.some(
    (t) => !t.held && run.time - t.time <= HELPLINE_WINDOW_SECONDS,
  );
}
