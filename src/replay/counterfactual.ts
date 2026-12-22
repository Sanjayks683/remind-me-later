import { beginTelegraph, buildDecisionPayload, createRun, performPlaceAction, stepRun } from "../rules/engine";
import { distanceBetweenPlaces, getPlaceById, getPlacesForMode } from "../rules/places";
import { chooseLocalThiefMove } from "../thief/localThief";
import {
  PLAYER_SPEED_TILES,
  type ActionablePlaceId,
  type ModeId,
  type SettingKey,
  type Setup,
} from "../rules/types";

export type SettingCostResult = {
  setting: SettingKey;
  moneyDelta: number;
  emailSavedRateDelta: number;
  label: string;
  costDisplay: string;
};

export function runBatchSimulation(
  baseSeed: number,
  mode: ModeId,
  setup: Setup,
  route: ActionablePlaceId[],
  trials: number,
): { avgMoney: number; emailSafeRate: number; familySafeRate: number } {
  const places = getPlacesForMode(mode, baseSeed);
  const effectiveRoute: ActionablePlaceId[] =
    route.length > 0 ? route : ["tea_stall", "sim_shop", "bank", "cyber_cafe", "home"];

  let totalMoney = 0;
  let emailSafeCount = 0;
  let familySafeCount = 0;

  for (let i = 0; i < trials; i += 1) {
    const seed = baseSeed + i * 31;
    const run = createRun({ seed, mode });
    let currentPlace: ActionablePlaceId | "bus_stop" = "bus_stop";
    let idx = 0;
    let travel = distanceBetweenPlaces(currentPlace, effectiveRoute[0], places) / PLAYER_SPEED_TILES + 0.6;
    let hold = 0;
    let acting = false;
    let step = 0;

    while (!run.ended && step < 700) {
      step += 1;
      const out = stepRun(run, setup, 0.3);
      if (out.needsDecision && !run.ended) {
        const decision = chooseLocalThiefMove(buildDecisionPayload(run, setup), seed + step * 17);
        beginTelegraph(run, setup, decision);
      }
      if (run.ended) break;

      if (!acting && idx < effectiveRoute.length) {
        travel -= 0.3;
        if (travel <= 0) {
          currentPlace = effectiveRoute[idx];
          hold = getPlaceById(currentPlace, places).holdSeconds;
          acting = true;
        }
      } else if (acting && idx < effectiveRoute.length) {
        hold -= 0.3;
        if (hold <= 0) {
          performPlaceAction(run, setup, effectiveRoute[idx]);
          acting = false;
          idx += 1;
          if (idx < effectiveRoute.length) {
            travel =
              distanceBetweenPlaces(currentPlace, effectiveRoute[idx], places) / PLAYER_SPEED_TILES + 0.6;
          }
        }
      }
    }

    totalMoney += run.money;
    if (run.email !== "his") emailSafeCount += 1;
    if (run.familyLoss === 0) familySafeCount += 1;
  }

  return {
    avgMoney: totalMoney / trials,
    emailSafeRate: emailSafeCount / trials,
    familySafeRate: familySafeCount / trials,
  };
}

const SETTING_LABELS: Record<SettingKey, string> = {
  theftProtection: "Theft protection",
  simPin: "SIM PIN",
  paperCodes: "Backup codes",
};

export function measureLaterCostsSync(
  seed: number,
  mode: ModeId,
  setup: Setup,
  route: ActionablePlaceId[],
  trials = 300,
): SettingCostResult[] {
  const skipped: SettingKey[] = (["theftProtection", "simPin", "paperCodes"] as SettingKey[]).filter(
    (key) => !setup[key],
  );
  if (skipped.length === 0) return [];

  const baseline = runBatchSimulation(seed, mode, setup, route, trials);
  return skipped.map((setting) => {
    const withFix: Setup = { ...setup, [setting]: true };
    const improved = runBatchSimulation(seed, mode, withFix, route, trials);
    const moneyDelta = Math.max(0, Math.round((improved.avgMoney - baseline.avgMoney) / 500) * 500);
    const emailSavedRateDelta = Math.max(0, improved.emailSafeRate - baseline.emailSafeRate);

    let costDisplay = "0";
    if (moneyDelta > 0) {
      costDisplay = `₹${moneyDelta.toLocaleString("en-IN")}`;
    } else if (setting === "paperCodes" && emailSavedRateDelta > 0.05) {
      costDisplay = "your email";
    } else if (setting === "simPin") {
      costDisplay = "SIM lock";
    } else if (setting === "paperCodes") {
      costDisplay = "your email";
    }

    return {
      setting,
      moneyDelta,
      emailSavedRateDelta,
      label: SETTING_LABELS[setting],
      costDisplay,
    };
  });
}

export async function measureLaterCosts(
  seed: number,
  mode: ModeId,
  setup: Setup,
  route: ActionablePlaceId[],
  trials = 300,
): Promise<SettingCostResult[]> {
  if (typeof Worker === "undefined") {
    return measureLaterCostsSync(seed, mode, setup, route, trials);
  }

  return new Promise((resolve) => {
    let settled = false;
    try {
      const worker = new Worker(new URL("./worker.ts", import.meta.url), {
        type: "module",
      });
      const timeout = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          worker.terminate();
          resolve(measureLaterCostsSync(seed, mode, setup, route, 180));
        }
      }, 4000);

      worker.onmessage = (event: MessageEvent<SettingCostResult[]>) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        worker.terminate();
        resolve(event.data);
      };
      worker.onerror = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        worker.terminate();
        resolve(measureLaterCostsSync(seed, mode, setup, route, 180));
      };
      worker.postMessage({ seed, mode, setup, route, trials });
    } catch {
      resolve(measureLaterCostsSync(seed, mode, setup, route, trials));
    }
  });
}
