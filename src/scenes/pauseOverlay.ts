import type { AiTelemetry } from "../thief/client";
import { quietButton, setQuiet, signButton } from "../ui/icons";

export type PauseCallbacks = {
  onResume: () => void;
  onRestartNight: () => void;
  onToggleMute: () => boolean;
  onBackToBus: () => void;
};

export function behindTheScenes(telemetry: AiTelemetry): HTMLDetailsElement {
  const details = document.createElement("details");
  details.className = "behind";
  const summary = document.createElement("summary");
  summary.textContent = "Behind the scenes";
  const body = document.createElement("div");
  const average = telemetry.decisionCalls > 0 ? Math.round(telemetry.totalLatencyMs / telemetry.decisionCalls) : 0;
  const rows = [
    `Thief decisions: ${telemetry.decisionCalls} (${telemetry.geminiDecisions} live AI, ${telemetry.localFallbacks} local)`,
    `Average reply: ${average} ms`,
  ];
  const named = { gemini: "live AI", handwritten: "handwritten" } as const;
  if (telemetry.openingSource) rows.push(`Messages on the bus: ${named[telemetry.openingSource]}`);
  if (telemetry.reviewSource) rows.push(`The review: ${named[telemetry.reviewSource]}`);
  if (telemetry.lastFallbackReason) rows.push(`Last fallback: ${telemetry.lastFallbackReason}`);
  for (const row of rows) {
    const line = document.createElement("p");
    line.textContent = row;
    body.appendChild(line);
  }
  details.append(summary, body);
  return details;
}

export function createPauseOverlay(isMuted: boolean, telemetry: AiTelemetry, callbacks: PauseCallbacks): HTMLElement {
  const backdrop = document.createElement("div");
  backdrop.className = "pause";
  backdrop.setAttribute("role", "dialog");
  backdrop.setAttribute("aria-modal", "true");
  backdrop.setAttribute("aria-label", "Paused");

  const panel = document.createElement("div");
  panel.className = "pause-panel";
  const title = document.createElement("h2");
  title.textContent = "Paused";
  const list = document.createElement("div");
  list.className = "pause-list";
  list.append(
    quietButton("Start this night again", "restart", callbacks.onRestartNight),
    quietButton(isMuted ? "Sound off" : "Sound on", isMuted ? "mute" : "sound", (b) => {
      const muted = callbacks.onToggleMute();
      setQuiet(b, muted ? "Sound off" : "Sound on", muted ? "mute" : "sound");
    }),
    quietButton("Back to the bus", "bus", callbacks.onBackToBus),
  );
  panel.append(title, signButton("Keep running", "run", callbacks.onResume), list, behindTheScenes(telemetry));
  backdrop.appendChild(panel);
  // Keep Tab inside the panel until the player leaves it.
  backdrop.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const stops = [...backdrop.querySelectorAll<HTMLElement>("button, summary")];
    const first = stops[0];
    const last = stops[stops.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });
  return backdrop;
}
