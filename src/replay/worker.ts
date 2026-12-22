import { measureLaterCostsSync, type ReplayInput } from "./counterfactual";

self.onmessage = (event: MessageEvent<{ input: ReplayInput; trials: number }>) => {
  self.postMessage(measureLaterCostsSync(event.data.input, event.data.trials));
};
