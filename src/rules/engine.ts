import { applyMove, canContinueMove, codesReadable, getLegalMoves, getMoveDuration } from "./moves";
import { codeRoute, openJobs, paymentBeingReported, recoverablePayment, shopShut, type CodeRoute } from "./advice";
import { judgeRun } from "./outcome";
import { pickRushEvent } from "./places";
import { mulberry32 } from "./rng";
import {
  CODE_TRAP_SPEEDUP_SECONDS,
  MAX_REMOTE_LOCKS,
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
    locksUsed: 0,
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
    simWrongCooldownUntil: 0,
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
    actions: [],
    hold: null,
    decisionId: 0,
    activePredictionResolved: false,
    ended: false,
    endReason: null,
    log: [],
    prompts: options.prompts ? { ...options.prompts } : {},
    simLunchWindow: rushEvent === "sim_lunch" ? [lunchStart, lunchStart + 10] : null,
  };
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
    // He only guesses among places the player can see a reason to go.
    unvisitedPlaces: openJobs(run, setup),
    // He starts learning your habits on the night the eye first opens.
    pastRoutes: run.mode !== "rush_hour" && isEyeEnabled(run.mode, run.night) ? pastRoutes.slice(-5) : [],
    stopsTonight: [...run.visitedPlaces],
  };
}

export function beginTelegraph(run: Run, setup: Setup, decision: ThiefDecision): void {
  if (run.ended || outOfTime(run)) return;
  const legal = getLegalMoves(run, setup);
  if (legal.length === 0) {
    settle(run, setup);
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

  const unvisited = openJobs(run, setup);
  const eyeActive = isEyeEnabled(run.mode, run.night);
  const ownerPrediction =
    eyeActive && decision.ownerNext && unvisited.includes(decision.ownerNext)
      ? decision.ownerNext
      : eyeActive
        ? unvisited[0] ?? null
        : null;

  run.decisionId += 1;
  run.thiefPhase = "telegraph";
  // The very first warning on the first night is longer, because the player is still finding their feet.
  const firstEver = run.mode === "seven_nights" && run.night === 1 && !run.log.some((e) => e.kind === "thief_move_started");
  run.telegraphRemaining = TELEGRAPH_SECONDS + (firstEver ? 2 : 0);
  run.activeMove = chosen;
  run.moveProbabilities = filteredProbs;
  run.ownerPrediction = ownerPrediction;
  run.ownerProbabilities = eyeActive ? decision.ownerProbabilities ?? {} : {};
  run.activePredictionResolved = false;
}

function outOfTime(run: Run): boolean {
  return run.battery <= 0 || run.time >= MAX_RUN_SECONDS;
}

function standDown(run: Run): void {
  run.thiefPhase = "idle";
  run.activeMove = null;
  run.activeMoveRemaining = 0;
  run.telegraphRemaining = 0;
  run.ownerPrediction = null;
}

/**
 * Nothing left for him to do. The run ends unless a payment can still be held, in which case
 * the player keeps playing until that chance is used or gone. A report already under way is
 * always allowed to finish, even after the battery dies.
 */
function settle(run: Run, setup: Setup): boolean {
  const dead = outOfTime(run);
  if (!dead && getLegalMoves(run, setup).length > 0) return false;
  if (paymentBeingReported(run) || (!dead && recoverablePayment(run))) {
    standDown(run);
    return true;
  }
  finishRun(run, dead ? "battery_dead" : "locked_out");
  return true;
}

/** The player starts holding at a place. Nothing is credited until performPlaceAction completes it. */
export function beginHold(run: Run, place: ActionablePlaceId): void {
  if (run.ended) return;
  run.hold = {
    place,
    startedAt: run.time,
    decisionId: run.thiefPhase === "idle" ? 0 : run.decisionId,
    paymentId: place === "helpline" ? recoverablePayment(run)?.id ?? null : null,
  };
}

/** The player let go, moved off or was knocked down. If only that report kept the run open, it ends now. */
export function cancelHold(run: Run, setup: Setup): void {
  const wasReporting = run.hold !== null && run.hold.paymentId !== null;
  run.hold = null;
  if (wasReporting && !run.ended && (outOfTime(run) || run.thiefPhase === "idle")) settle(run, setup);
}

export function finishRun(run: Run, reason: "locked_out" | "battery_dead"): void {
  if (run.ended) return;
  run.ended = true;
  run.endReason = reason;
  run.hold = null;
  run.thiefPhase = "idle";
  run.activeMove = null;
  run.activeMoveRemaining = 0;
  run.telegraphRemaining = 0;
  run.log.push({
    time: run.time,
    kind: "run_ended",
    detail: judgeRun(run).spoken,
  });
}

export type StepOutcome = {
  completedMove: MoveId | null;
  brokenMove: MoveId | null;
  startedMove: MoveId | null;
  needsDecision: boolean;
  endedNow: boolean;
};

export function stepRun(run: Run, setup: Setup, dt: number): StepOutcome {
  const outcome: StepOutcome = {
    completedMove: null,
    brokenMove: null,
    startedMove: null,
    needsDecision: false,
    endedNow: false,
  };
  if (run.ended) return outcome;

  const safeDt = Math.max(0, dt);
  run.time += safeDt;

  const drainRate = run.online ? 0.2 : 0.1;
  run.battery = Math.max(0, run.battery - drainRate * safeDt);

  if (outOfTime(run)) {
    settle(run, setup);
    outcome.endedNow = run.ended;
    return outcome;
  }

  if (run.thiefPhase === "idle") {
    if (settle(run, setup)) {
      outcome.endedNow = run.ended;
      return outcome;
    }
    outcome.needsDecision = true;
    return outcome;
  }

  if (run.thiefPhase === "telegraph" && run.activeMove && !getLegalMoves(run, setup).includes(run.activeMove)) {
    // What he had settled on is no longer possible, so he has to think again.
    run.thiefPhase = "idle";
    run.activeMove = null;
    run.telegraphRemaining = 0;
    run.moveProbabilities = {};
    outcome.needsDecision = true;
    return outcome;
  }

  if (run.thiefPhase === "telegraph") {
    run.telegraphRemaining -= safeDt;
    if (run.telegraphRemaining <= 0) {
      const legal = getLegalMoves(run, setup);
      if (settle(run, setup)) {
        outcome.endedNow = run.ended;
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

  if (run.thiefPhase === "acting" && run.activeMove && !canContinueMove(run.activeMove, run, setup)) {
    // The player closed this route while he was using it, so the attempt dies on the spot.
    outcome.brokenMove = run.activeMove;
    run.activeMove = null;
    run.activeMoveRemaining = 0;
    run.activeMoveTotal = 0;
    run.moveProbabilities = {};
    run.thiefPhase = "idle";
    outcome.needsDecision = true;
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

      if (settle(run, setup)) {
        outcome.endedNow = run.ended;
      } else {
        outcome.needsDecision = true;
      }
    }
  }

  return outcome;
}

/** Tests his guess, but only against the attack it was made for, and only once. */
export function resolvePredictionAtPlace(
  run: Run,
  place: ActionablePlaceId,
  decisionId: number = run.decisionId,
): "hit" | "miss" | "none" {
  const guess = run.ownerPrediction;
  if (!guess || decisionId !== run.decisionId || run.activePredictionResolved || run.thiefPhase === "idle") {
    return "none";
  }

  run.activePredictionResolved = true;
  if (place === guess) {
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
  const plural = key === "paperCodes";
  const fact = `${label} ${plural ? "were never written down" : "was never turned on"}.`;
  if (prompt?.status === "later") return `${fact} You pressed Later at ${prompt.at}.`;
  if (prompt?.status === "unanswered") return `${fact} Your phone asked at ${prompt.at}.`;
  return fact;
}

export type PlaceActionResult = {
  ok: boolean;
  message: string;
  callback?: string;
  prediction?: "hit" | "miss" | "none";
};

/** Completes an action. It uses the hold in progress, or counts as an instant one if there is none. */
export function performPlaceAction(
  run: Run,
  setup: Setup,
  place: ActionablePlaceId,
  option?: { queueIndex?: number },
): PlaceActionResult {
  if (run.ended) {
    return { ok: false, message: "The run has already ended." };
  }

  if (run.hold?.place !== place) beginHold(run, place);
  const hold = run.hold!;
  const reported = paymentBeingReported(run);
  run.hold = null;

  const prediction = resolvePredictionAtPlace(run, place, hold.decisionId);
  run.actions.push({
    startedAt: hold.startedAt,
    time: run.time,
    kind: "use",
    place,
    rightCounter: place === "sim_shop" ? option?.queueIndex === undefined || option.queueIndex === run.simRechargeIndex : undefined,
  });
  recordVisit(run, place);

  switch (place) {
    case "tea_stall": {
      if (run.phoneLocked) {
        return { ok: true, message: "Your phone is already locked.", prediction };
      }
      if (run.sim === "blocked") {
        const msg = "Remote Lock needs a working SIM. You've blocked yours.";
        run.log.push({ time: run.time, kind: "player_lock_failed", place, detail: msg });
        return { ok: false, message: msg, prediction };
      }
      if (run.sim === "moved") {
        const msg = "Remote Lock needs your SIM in the phone. He's taken it out.";
        run.log.push({ time: run.time, kind: "player_lock_failed", place, detail: msg });
        return { ok: false, message: msg, prediction };
      }
      if (!setup.theftProtection) {
        const cb = laterMessage(run, "theftProtection", "Remote Lock");
        run.log.push({ time: run.time, kind: "player_lock_failed", place, detail: cb });
        return { ok: false, message: cb, callback: cb, prediction };
      }
      if (run.locksUsed >= MAX_REMOTE_LOCKS) {
        const msg = "A phone can only be locked twice in a day. You've used both.";
        run.log.push({ time: run.time, kind: "player_lock_failed", place, detail: msg });
        return { ok: false, message: msg, prediction };
      }
      if (!run.online) {
        run.lockWaiting = true;
        const msg = "He's gone offline. It will lock when he comes back.";
        run.log.push({ time: run.time, kind: "player_lock_waiting", place, detail: msg });
        return { ok: true, message: msg, prediction };
      }
      run.phoneLocked = true;
      run.locksUsed += 1;
      const locked = "Locked. That buys you time while he guesses the PIN.";
      run.log.push({ time: run.time, kind: "player_lock", place, detail: locked });
      settle(run, setup);
      return { ok: true, message: locked, prediction };
    }

    case "sim_shop": {
      if (run.sim === "blocked") {
        return { ok: true, message: "Your SIM is already blocked.", prediction };
      }
      const wait = shopShut(run);
      if (wait > 0) {
        return { ok: false, message: `The shutter's down for ${Math.ceil(wait)} more seconds.`, prediction };
      }
      if (
        option?.queueIndex !== undefined &&
        option.queueIndex !== run.simRechargeIndex
      ) {
        run.simWrongCooldownUntil = run.time + 6;
        const msg = "That's not your last recharge. Back of the queue.";
        run.log.push({
          time: run.time,
          kind: "player_sim_wrong_queue",
          place,
          detail: msg,
        });
        return { ok: false, message: msg, prediction };
      }
      const cancelled = run.lockWaiting;
      const blocked = cancelled ? "SIM blocked. Codes stop, but your waiting lock is cancelled too." : "SIM blocked. Codes stop here.";
      run.sim = "blocked";
      run.lockWaiting = false;
      run.log.push({
        time: run.time,
        kind: "player_sim_blocked",
        place,
        detail: blocked,
      });
      settle(run, setup);
      return { ok: true, message: blocked, prediction };
    }

    case "bank": {
      if (run.bankFrozen) {
        return { ok: true, message: "Account frozen. Nothing leaves tonight.", prediction };
      }
      run.bankFrozen = true;
      run.log.push({
        time: run.time,
        kind: "player_bank_frozen",
        place,
        detail: "Account frozen. Nothing leaves tonight.",
      });
      settle(run, setup);
      return { ok: true, message: "Account frozen. Nothing leaves tonight.", prediction };
    }

    case "cyber_cafe": {
      if (run.email === "safe") {
        return { ok: true, message: "Email is already yours.", prediction };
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
        detail: "Email back in your hands.",
      });
      settle(run, setup);
      return { ok: true, message: "Email back in your hands.", prediction };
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
        return { ok: true, message: "Amma already knows.", prediction };
      }
      if (run.chat === "his" && !run.hasItem) {
        const msg = "You just messaged me. What did I ask you to bring?";
        run.log.push({ time: run.time, kind: "player_family_refused", place, detail: msg });
        return { ok: false, message: msg, prediction };
      }
      run.familyWarned = true;
      const msg =
        run.chat === "his"
          ? "It's you. Come in."
          : "Lost your phone? Come in. I won't send anyone money.";
      run.log.push({
        time: run.time,
        kind: "player_family_warned",
        place,
        detail: msg,
      });
      settle(run, setup);
      return { ok: true, message: msg, prediction };
    }

    case "helpline": {
      if (!reported) {
        const msg = "No transfer from the last 20 seconds to hold.";
        run.log.push({ time: run.time, kind: "player_helpline_miss", place, detail: msg });
        return { ok: false, message: msg, prediction };
      }
      reported.held = true;
      const before = run.money;
      run.money = Math.min(run.startingMoney, Math.max(0, run.money + reported.amount));
      const restored = run.money - before;
      run.log.push({
        time: run.time,
        kind: "player_helpline_hold",
        place,
        amount: restored,
        detail: `1930 held ₹${restored.toLocaleString("en-IN")}.`,
      });
      // The money is back within his reach, so he may have moves again. If not, this can end it.
      settle(run, setup);
      return {
        ok: true,
        message: `1930 placed a hold on ₹${restored.toLocaleString("en-IN")}.`,
        prediction,
      };
    }
  }
}

const CODE_LINES: Record<CodeRoute, string> = {
  delivered: "Code sent to your number. He has your number.",
  locked: "The code went to your locked phone. Nobody can read it.",
  offline: "The code is waiting. He's offline, so he can't see it.",
  blocked: "Your SIM is blocked, so no code was sent.",
};

/** Asks for a code. It only helps him if it really reaches a screen he can read. */
export function triggerCodeTrap(run: Run, setup: Setup, place: ActionablePlaceId): { delivered: boolean; message: string } {
  const route = codeRoute(run, setup);
  const delivered = route === "delivered";
  if (run.ended) return { delivered: false, message: "" };
  run.actions.push({ startedAt: run.time, time: run.time, kind: "code", place });
  if (delivered) {
    run.codesSentToThief += 1;
    if (run.thiefPhase === "acting") {
      run.activeMoveRemaining = Math.max(0.1, run.activeMoveRemaining - CODE_TRAP_SPEEDUP_SECONDS);
    } else if (run.thiefPhase === "telegraph") {
      run.telegraphRemaining = Math.max(0.1, run.telegraphRemaining - CODE_TRAP_SPEEDUP_SECONDS);
    }
  }
  run.log.push({ time: run.time, kind: "player_code_trap", place, detail: CODE_LINES[route] });
  return { delivered, message: CODE_LINES[route] };
}
