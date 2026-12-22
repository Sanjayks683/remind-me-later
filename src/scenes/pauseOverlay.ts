import type { AiTelemetry } from "../thief/client";

export type PauseCallbacks = {
  onResume: () => void;
  onRestartNight: () => void;
  onToggleMute: () => boolean;
  onBackToBus: () => void;
};

export function createPauseOverlay(
  isMuted: boolean,
  telemetry: AiTelemetry,
  callbacks: PauseCallbacks,
): HTMLElement {
  const backdrop = document.createElement("div");
  backdrop.className = "pause-backdrop";
  backdrop.setAttribute("role", "dialog");
  backdrop.setAttribute("aria-label", "Paused");

  const card = document.createElement("div");
  card.className = "pause-card";

  const title = document.createElement("h2");
  title.className = "pause-title";
  title.textContent = "Paused";
  card.appendChild(title);

  const actions = document.createElement("div");
  actions.className = "pause-actions";

  const resumeBtn = document.createElement("button");
  resumeBtn.type = "button";
  resumeBtn.className = "btn-primary";
  resumeBtn.textContent = "Keep running";
  resumeBtn.addEventListener("click", callbacks.onResume);

  const restartBtn = document.createElement("button");
  restartBtn.type = "button";
  restartBtn.className = "quiet-link";
  restartBtn.textContent = "Start this night again";
  restartBtn.addEventListener("click", callbacks.onRestartNight);

  const soundBtn = document.createElement("button");
  soundBtn.type = "button";
  soundBtn.className = "quiet-link";
  soundBtn.textContent = isMuted ? "Sound: off" : "Sound: on";
  soundBtn.addEventListener("click", () => {
    const muted = callbacks.onToggleMute();
    soundBtn.textContent = muted ? "Sound: off" : "Sound: on";
  });

  const busBtn = document.createElement("button");
  busBtn.type = "button";
  busBtn.className = "quiet-link";
  busBtn.textContent = "Back to the bus";
  busBtn.addEventListener("click", callbacks.onBackToBus);

  actions.append(resumeBtn, restartBtn, soundBtn, busBtn);
  card.appendChild(actions);

  const details = document.createElement("details");
  details.className = "behind-scenes";
  const summary = document.createElement("summary");
  summary.textContent = "Behind the scenes";
  const body = document.createElement("div");
  body.className = "behind-scenes-body";

  const avgMs =
    telemetry.decisionCalls > 0
      ? Math.round(telemetry.totalLatencyMs / telemetry.decisionCalls)
      : 0;
  const rows = [
    `Decision calls: ${telemetry.decisionCalls} (${telemetry.geminiDecisions} live, ${telemetry.localFallbacks} local)`,
    `Average latency: ${avgMs} ms`,
    `Opening: ${telemetry.openingSource} · Review: ${telemetry.reviewSource}`,
  ];
  if (telemetry.lastFallbackReason) {
    rows.push(`Last fallback: ${telemetry.lastFallbackReason}`);
  }
  for (const row of rows) {
    const line = document.createElement("div");
    line.textContent = row;
    body.appendChild(line);
  }
  details.append(summary, body);
  card.appendChild(details);

  backdrop.appendChild(card);
  return backdrop;
}
