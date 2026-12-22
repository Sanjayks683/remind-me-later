import type { SavedProgress } from "../replay/storage";
import { formatDateKey } from "../rules/rng";
import { getNightSpeed, type ModeId } from "../rules/types";

export type MenuCallbacks = {
  onSelectMode: (mode: ModeId) => void;
  onResetSevenNights: () => void;
  onClose: () => void;
};

export function createMenuOverlay(
  progress: SavedProgress,
  activeMode: ModeId,
  callbacks: MenuCallbacks,
): HTMLElement {
  const backdrop = document.createElement("div");
  backdrop.className = "overlay-backdrop";
  backdrop.setAttribute("role", "dialog");
  backdrop.setAttribute("aria-label", "Modes");

  const card = document.createElement("div");
  card.className = "menu-card";

  const head = document.createElement("div");
  head.className = "menu-head";

  const title = document.createElement("h2");
  title.className = "menu-title";
  title.textContent = "Remind Me Later";

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "text-btn";
  closeBtn.textContent = "Close";
  closeBtn.addEventListener("click", callbacks.onClose);

  head.append(title, closeBtn);
  card.appendChild(head);

  const list = document.createElement("div");
  list.className = "mode-list";

  const modes: Array<{
    id: ModeId;
    name: string;
    detail: string;
    meta: string;
  }> = [
    {
      id: "seven_nights",
      name: "Seven Nights",
      detail: "Bus opening on night 1. Settings you turn on stay on as he gets faster.",
      meta: `Night ${progress.sevenNightsNight} of 7 · ${getNightSpeed(progress.sevenNightsNight).toFixed(2)}x speed`,
    },
    {
      id: "he_remembers",
      name: "He Remembers",
      detail: "All three settings on. Endless nights using your last five routes.",
      meta: `Streak ${progress.streak} · ${progress.pastRoutes.length} routes stored`,
    },
    {
      id: "rush_hour",
      name: "Rush Hour",
      detail: "Daily shuffled city, heavier traffic, and one random street disruption.",
      meta: `${formatDateKey()}${progress.bestRushMoney > 0 ? ` · Best ₹${progress.bestRushMoney.toLocaleString("en-IN")}` : ""}`,
    },
  ];

  for (const mode of modes) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `mode-item${activeMode === mode.id ? " is-active" : ""}`;
    btn.addEventListener("click", () => callbacks.onSelectMode(mode.id));

    const name = document.createElement("div");
    name.className = "mode-name";
    name.textContent = mode.name;

    const detail = document.createElement("div");
    detail.className = "mode-detail";
    detail.textContent = mode.detail;

    const meta = document.createElement("div");
    meta.className = "mode-meta";
    meta.textContent = mode.meta;

    btn.append(name, detail, meta);
    list.appendChild(btn);
  }

  card.appendChild(list);

  if (progress.sevenNightsNight > 1 || Object.values(progress.sevenNightsSetup).some(Boolean)) {
    const resetRow = document.createElement("div");
    resetRow.className = "menu-footer-row";
    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "text-btn";
    resetBtn.textContent = "Reset Seven Nights to night 1";
    resetBtn.addEventListener("click", callbacks.onResetSevenNights);
    resetRow.appendChild(resetBtn);
    card.appendChild(resetRow);
  }

  backdrop.appendChild(card);
  return backdrop;
}
