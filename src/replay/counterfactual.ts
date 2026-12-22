import { beginHold, beginTelegraph, buildDecisionPayload, createRun, performPlaceAction, stepRun, triggerCodeTrap } from "../rules/engine";
import type { ModeId, PlayerAction, Run, SettingKey, Setup, ThiefDecision } from "../rules/types";
import { chooseLocalThiefMove } from "../thief/localThief";

export type SettingCostResult = {
  setting: SettingKey;
  moneyDelta: number;
  emailSavedRateDelta: number;
};

export type ReplayInput = {
  seed: number;
  mode: ModeId;
  night: number;
  setup: Setup;
  actions: PlayerAction[];
};

const STEP = 0.25;
/** While he makes up his mind the live game spends about one frame. */
const FRAME = 1 / 60;
const MAX_STEPS = 6000;

function untilHisNextMoment(run: Run): number {
  if (run.thiefPhase === "telegraph") return run.telegraphRemaining;
  return run.thiefPhase === "acting" ? run.activeMoveRemaining : FRAME;
}

type Decide = (run: Run, setup: Setup, count: number) => ThiefDecision;

/**
 * Plays one evening again. Every hold begins and completes at the moments it really did, through
 * the same rules as the live game. What it reports, and which guess it meets, are whatever is true
 * in this version of the evening.
 */
export function replayOnce(input: ReplayInput, decide: Decide): Run {
  const run = createRun({ seed: input.seed, mode: input.mode, night: input.night });
  const cues = input.actions
    .flatMap((action, i) => (action.kind === "use" ? [{ at: action.startedAt, i, begin: true, action }] : []).concat({ at: action.time, i, begin: false, action }))
    .sort((a, b) => a.at - b.at || a.i - b.i || Number(b.begin) - Number(a.begin));
  let next = 0;
  let decisions = 0;
  for (let step = 0; step < MAX_STEPS && !run.ended; step += 1) {
    // Land exactly on each cue and each of his moments, so nothing drifts from the evening as played.
    const wait = next < cues.length ? cues[next].at - run.time : STEP;
    const out = stepRun(run, input.setup, Math.max(0, Math.min(STEP, wait, untilHisNextMoment(run))));
    if (out.needsDecision && !run.ended) beginTelegraph(run, input.setup, decide(run, input.setup, decisions++));
    while (!run.ended && next < cues.length && cues[next].at <= run.time + 1e-9) {
      const { action, begin } = cues[next];
      next += 1;
      if (begin) beginHold(run, action.place);
      else if (action.kind === "code") triggerCodeTrap(run, input.setup, action.place);
      else performPlaceAction(run, input.setup, action.place, { queueIndex: action.rightCounter === false ? (run.simRechargeIndex + 1) % 3 : run.simRechargeIndex });
    }
  }
  return run;
}

/** The same evening many times over, with the thief making fresh choices each time. */
export function replayEvening(input: ReplayInput, trials: number): { kept: number; emailSafeRate: number } {
  let kept = 0;
  let emailSafe = 0;
  for (let i = 0; i < trials; i += 1) {
    const run = replayOnce(input, (now, setup, count) => chooseLocalThiefMove(buildDecisionPayload(now, setup), input.seed + i * 7919 + count * 17));
    kept += run.money - run.familyLoss;
    if (run.email !== "his") emailSafe += 1;
  }
  return { kept: kept / trials, emailSafeRate: emailSafe / trials };
}

export function measureLaterCostsSync(input: ReplayInput, trials = 300): SettingCostResult[] {
  const off = (["theftProtection", "simPin", "paperCodes"] as SettingKey[]).filter((key) => !input.setup[key]);
  if (off.length === 0) return [];
  const asPlayed = replayEvening(input, trials);
  return off.map((setting) => {
    const better = replayEvening({ ...input, setup: { ...input.setup, [setting]: true } }, trials);
    return {
      setting,
      moneyDelta: Math.max(0, Math.round((better.kept - asPlayed.kept) / 500) * 500),
      emailSavedRateDelta: Math.max(0, better.emailSafeRate - asPlayed.emailSafeRate),
    };
  });
}

export function measureLaterCosts(input: ReplayInput, trials = 300): Promise<SettingCostResult[]> {
  if (typeof Worker === "undefined") return Promise.resolve(measureLaterCostsSync(input, trials));
  return new Promise((resolve) => {
    let worker: Worker | null = null;
    let timer = 0;
    const finish = (results: SettingCostResult[]) => {
      window.clearTimeout(timer);
      worker?.terminate();
      resolve(results);
    };
    try {
      worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
      timer = window.setTimeout(() => finish(measureLaterCostsSync(input, 120)), 4000);
      worker.onmessage = (event: MessageEvent<SettingCostResult[]>) => finish(event.data);
      worker.onerror = () => finish(measureLaterCostsSync(input, 120));
      worker.postMessage({ input, trials });
    } catch {
      finish(measureLaterCostsSync(input, 120));
    }
  });
}
