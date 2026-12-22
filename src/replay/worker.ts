import { measureLaterCostsSync } from "./counterfactual";
import type { ActionablePlaceId, ModeId, Setup } from "../rules/types";

type WorkerInput = {
  seed: number;
  mode: ModeId;
  setup: Setup;
  route: ActionablePlaceId[];
  trials: number;
};

self.onmessage = (event: MessageEvent<WorkerInput>) => {
  const { seed, mode, setup, route, trials } = event.data;
  const results = measureLaterCostsSync(seed, mode, setup, route, trials);
  self.postMessage(results);
};
