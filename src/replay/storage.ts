import { formatDateKey } from "../rules/rng";
import type { ActionablePlaceId, ModeId, Setup } from "../rules/types";

export type SavedProgress = {
  completedRuns: number;
  sevenNightsNight: number;
  sevenNightsSetup: Setup;
  pastRoutes: ActionablePlaceId[][];
  streak: number;
  bestRushDate: string;
  bestRushMoney: number;
  muted: boolean;
};

const STORAGE_KEY = "remind_me_later_progress_v1";

function defaultSetup(): Setup {
  return {
    theftProtection: false,
    simPin: false,
    paperCodes: false,
  };
}

function defaultProgress(): SavedProgress {
  return {
    completedRuns: 0,
    sevenNightsNight: 1,
    sevenNightsSetup: defaultSetup(),
    pastRoutes: [],
    streak: 0,
    bestRushDate: formatDateKey(),
    bestRushMoney: 0,
    muted: false,
  };
}

export function loadProgress(): SavedProgress {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultProgress();
    const parsed = JSON.parse(raw) as Partial<SavedProgress>;
    const today = formatDateKey();
    const s = parsed.sevenNightsSetup;
    return {
      completedRuns: typeof parsed.completedRuns === "number" ? parsed.completedRuns : 0,
      sevenNightsNight:
        typeof parsed.sevenNightsNight === "number"
          ? Math.max(1, Math.min(7, Math.floor(parsed.sevenNightsNight)))
          : 1,
      sevenNightsSetup:
        s && typeof s === "object"
          ? {
              theftProtection: Boolean(s.theftProtection),
              simPin: Boolean(s.simPin),
              paperCodes: Boolean(s.paperCodes),
            }
          : defaultSetup(),
      pastRoutes: Array.isArray(parsed.pastRoutes) ? parsed.pastRoutes.slice(-5) : [],
      streak: typeof parsed.streak === "number" ? parsed.streak : 0,
      bestRushDate: typeof parsed.bestRushDate === "string" ? parsed.bestRushDate : today,
      bestRushMoney:
        parsed.bestRushDate === today && typeof parsed.bestRushMoney === "number"
          ? parsed.bestRushMoney
          : 0,
      muted: Boolean(parsed.muted),
    };
  } catch {
    return defaultProgress();
  }
}

export function saveProgress(progress: SavedProgress): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // Ignore storage quota or private-mode failures.
  }
}

export function resetSevenNights(): SavedProgress {
  const progress = loadProgress();
  progress.sevenNightsNight = 1;
  progress.sevenNightsSetup = defaultSetup();
  saveProgress(progress);
  return progress;
}

export function recordFinishedRun(
  mode: ModeId,
  route: ActionablePlaceId[],
  moneyLeft: number,
  familyLoss: number,
): SavedProgress {
  const progress = loadProgress();
  progress.completedRuns += 1;
  if (route.length > 0) {
    progress.pastRoutes = [...progress.pastRoutes, route.slice(0, 8)].slice(-5);
  }
  const survived = moneyLeft >= 36000 && familyLoss === 0;
  if (mode === "he_remembers") {
    progress.streak = survived ? progress.streak + 1 : 0;
  }
  if (mode === "rush_hour") {
    const today = formatDateKey();
    if (progress.bestRushDate !== today || moneyLeft > progress.bestRushMoney) {
      progress.bestRushDate = today;
      progress.bestRushMoney = moneyLeft;
    }
  }
  saveProgress(progress);
  return progress;
}
