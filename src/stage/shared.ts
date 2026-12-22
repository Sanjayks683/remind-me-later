/// <reference types="vite/client" />
import type { CityMap } from "../city/map";
import { buildCityMap } from "../city/map";
import { createProps, type PropBody } from "../city/physics";
import { createPlayer } from "../city/movement";
import { createAlleyDog, createVehicles, getSignal, type Vehicle } from "../city/traffic";
import { createRun } from "../rules/engine";
import { Stage, webglAvailable } from "./stage";

let stage: Stage | null = null;
let failed = false;

/** One renderer for the whole session; browsers limit how many a page may create. */
export function getStage(): Stage | null {
  if (stage || failed) return stage;
  if (!webglAvailable()) {
    failed = true;
    return null;
  }
  try {
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    stage = new Stage(reduced);
    if (import.meta.env.DEV) (window as unknown as { stage: Stage }).stage = stage;
  } catch {
    failed = true;
  }
  return stage;
}

let preparing: Promise<void> | null = null;

/** Builds the story city and its shaders once, in the background, and shares the result. */
export function prepareCity(): Promise<void> {
  preparing ??= (async () => {
    const s = getStage();
    if (!s) return;
    const map: CityMap = buildCityMap("seven_nights", 1, "none");
    const vehicles: Vehicle[] = createVehicles(map, 1, false);
    const props: PropBody[] = createProps(map, 1);
    s.load("story", map, 1, vehicles, props);
    s.resize(window.innerWidth, window.innerHeight);
    const player = createPlayer(15.5, 16.5);
    s.begin(player);
    // One complete unseen frame, because some shaders only appear once the game is really running.
    await s.warm({
      run: createRun({ seed: 1, mode: "seven_nights" }),
      player,
      vehicles,
      dog: createAlleyDog(),
      props,
      signal: getSignal(0),
      packets: [],
      counterFocus: null,
      holding: false,
      introPlace: null,
      introProgress: 1,
      lost: () => false,
      time: 0,
      dt: 0.016,
    });
  })().catch(() => undefined);
  return preparing;
}
