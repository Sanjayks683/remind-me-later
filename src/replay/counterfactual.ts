import { beginTelegraph, buildDecisionPayload, createRun, performPlaceAction, stepRun, triggerCodeTrap } from "../rules/engine";
import type { ModeId, PlayerAction, SettingKey, Setup } from "../rules/types";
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
const MAX_STEPS = 860;

/**
 * Plays the same evening many times: the player does exactly what they did, at the moment they
 * did it, while the thief makes fresh choices each time.
 */
export function replayEvening(input: ReplayInput, trials: number): { kept: number; emailSafeRate: number } {
  let kept = 0;
  let emailSafe = 0;
  for (let i = 0; i < trials; i += 1) {
    const run = createRun({ seed: input.seed, mode: input.mode, night: input.night });
    let next = 0;
    for (let step = 0; step < MAX_STEPS && !run.ended; step += 1) {
      const out = stepRun(run, input.setup, STEP);
      if (out.needsDecision && !run.ended) {
        beginTelegraph(run, input.setup, chooseLocalThiefMove(buildDecisionPayload(run, input.setup), input.seed + i * 7919 + step * 17));
      }
      while (!run.ended && next < input.actions.length && input.actions[next].time <= run.time) {
        const a = input.actions[next];
        next += 1;
        if (a.kind === "code") triggerCodeTrap(run, input.setup, a.place);
        else performPlaceAction(run, input.setup, a.place, { queueIndex: a.rightCounter === false ? (run.simRechargeIndex + 1) % 3 : run.simRechargeIndex });
      }
    }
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
