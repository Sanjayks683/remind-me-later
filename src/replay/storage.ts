import { isWin } from "../rules/outcome";
import { formatDateKey } from "../rules/rng";
import { ACTIONABLE_PLACES, type ActionablePlaceId, type Run, type Setup } from "../rules/types";

export type SavedProgress = {
  completedRuns: number;
  sevenNightsNight: number;
  sevenNightsSetup: Setup;
  nightsWon: number[];
  pastRoutes: ActionablePlaceId[][];
  streak: number;
  bestRushDate: string;
  bestRushMoney: number;
  muted: boolean;
};

const STORAGE_KEY = "remind_me_later_progress_v1";
const PLACES = new Set<string>(ACTIONABLE_PLACES);

const noSettings = (): Setup => ({ theftProtection: false, simPin: false, paperCodes: false });

function fresh(): SavedProgress {
  return {
    completedRuns: 0,
    sevenNightsNight: 1,
    sevenNightsSetup: noSettings(),
    nightsWon: [],
    pastRoutes: [],
    streak: 0,
    bestRushDate: formatDateKey(),
    bestRushMoney: 0,
    muted: false,
  };
}

const whole = (value: unknown, min: number, max: number, otherwise: number): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(min, Math.min(max, Math.floor(value))) : otherwise;

/** Keeps every part of a save that makes sense and drops the rest, so one bad entry can't break the game. */
export function readProgress(raw: string | null): SavedProgress {
  const clean = fresh();
  if (!raw) return clean;
  let saved: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return clean;
    saved = parsed as Record<string, unknown>;
  } catch {
    return clean;
  }
  const setup = saved.sevenNightsSetup as Record<string, unknown> | null | undefined;
  if (setup && typeof setup === "object") {
    clean.sevenNightsSetup = { theftProtection: setup.theftProtection === true, simPin: setup.simPin === true, paperCodes: setup.paperCodes === true };
  }
  if (Array.isArray(saved.pastRoutes)) {
    clean.pastRoutes = saved.pastRoutes
      .filter(Array.isArray)
      .map((route: unknown[]) => route.filter((p): p is ActionablePlaceId => typeof p === "string" && PLACES.has(p)).slice(0, 8))
      .filter((route) => route.length > 0)
      .slice(-5);
  }
  if (Array.isArray(saved.nightsWon)) {
    clean.nightsWon = [...new Set(saved.nightsWon.filter((n): n is number => Number.isInteger(n) && n >= 1 && n <= 7))];
  }
  clean.completedRuns = whole(saved.completedRuns, 0, 1e6, 0);
  clean.sevenNightsNight = whole(saved.sevenNightsNight, 1, 7, 1);
  clean.streak = whole(saved.streak, 0, 1e6, 0);
  clean.muted = saved.muted === true;
  if (saved.bestRushDate === clean.bestRushDate) clean.bestRushMoney = whole(saved.bestRushMoney, 0, 48000, 0);
  return clean;
}

export function loadProgress(): SavedProgress {
  try {
    return readProgress(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return fresh();
  }
}

export function saveProgress(progress: SavedProgress): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // Private browsing: the game carries on with what it has in memory.
  }
}

export function restartStory(progress: SavedProgress): SavedProgress {
  const next = { ...progress, sevenNightsNight: 1, sevenNightsSetup: noSettings(), nightsWon: [] };
  saveProgress(next);
  return next;
}

/** Works from the progress in memory, so nothing is lost when storage is switched off. */
export function recordFinishedRun(progress: SavedProgress, run: Run, setup: Setup): SavedProgress {
  const next = { ...progress, completedRuns: progress.completedRuns + 1 };
  if (run.routeTaken.length > 0) next.pastRoutes = [...progress.pastRoutes, run.routeTaken.slice(0, 8)].slice(-5);
  const won = isWin(run.money, run.familyLoss);
  if (run.mode === "seven_nights") {
    // Settings from the bus only become permanent once the night has been played.
    next.sevenNightsSetup = { ...setup };
    next.nightsWon = won ? [...new Set([...progress.nightsWon, run.night])] : progress.nightsWon.filter((n) => n !== run.night);
  } else if (run.mode === "he_remembers") {
    next.streak = won ? progress.streak + 1 : 0;
  } else {
    const today = formatDateKey();
    const kept = Math.max(0, run.money - run.familyLoss);
    next.bestRushMoney = progress.bestRushDate === today ? Math.max(progress.bestRushMoney, kept) : kept;
    next.bestRushDate = today;
  }
  saveProgress(next);
  return next;
}
