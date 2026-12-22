import type { SettingCostResult } from "../replay/counterfactual";
import type { AiTelemetry } from "../thief/client";
import type { Run, SettingKey, Setup } from "../rules/types";
import type { GameAudio } from "../sound/audio";
import { iconMarkup, quietButton, signButton, type IconName } from "../ui/icons";
import { streetTime } from "../ui/storyClock";
import { behindTheScenes } from "./pauseOverlay";

export type ReceiptCallbacks = {
  onNextRun: (chosenFix: SettingKey | null) => void;
  onBackToBus: () => void;
};

type ReceiptLine = {
  left: string;
  right?: string;
  sub?: string;
  tone?: "normal" | "bad" | "good" | "bold" | "divider";
};

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, "0")}`;
}

function buildReceiptLines(
  run: Run,
  setup: Setup,
  costs: SettingCostResult[] | null,
): ReceiptLine[] {
  const now = new Date();
  const stamp = `${String(now.getDate()).padStart(2, "0")}-${String(now.getMonth() + 1).padStart(2, "0")}-${now.getFullYear()}  ${streetTime(run.time)}`;

  const lines: ReceiptLine[] = [
    { left: "REMIND ME LATER", tone: "bold" },
    { left: stamp },
    { left: "--------------------------", tone: "divider" },
  ];

  const skipped: SettingKey[] = (["theftProtection", "simPin", "paperCodes"] as SettingKey[]).filter(
    (k) => !setup[k],
  );
  const labels: Record<SettingKey, string> = {
    theftProtection: "THEFT PROTECTION",
    simPin: "SIM PIN",
    paperCodes: "BACKUP CODES",
  };

  lines.push({ left: skipped.length === 0 ? "EVERYTHING WAS ON" : "WHAT EACH LATER COST YOU" });
  if (skipped.length === 0) {
    lines.push({ left: "ALL SETTINGS", right: "ON", tone: "good" });
  } else {
    for (const key of skipped) {
      const prompt = run.prompts[key];
      const when = prompt?.pressedAt ? `${prompt.pressedAt} ` : "";
      const costRow = costs?.find((c) => c.setting === key);
      const costText = costRow ? costRow.costDisplay.toUpperCase() : "MEASURING";
      lines.push({
        left: `${when}${labels[key]}`,
          right: costText === "0" ? "0" : costText,
        tone: costRow && costRow.moneyDelta > 0 ? "bad" : "normal",
      });
    }
  }

  lines.push({ left: "--------------------------", tone: "divider" });
  lines.push({
    left: "CODES YOU SENT HIM",
    right: `x${run.codesSentToThief}`,
    tone: run.codesSentToThief > 0 ? "bad" : "good",
  });
  const totalPreds = run.predictionsCorrect + run.predictionsWrong;
  if (totalPreds > 0) {
    lines.push({
      left: "HE GUESSED YOUR MOVE",
      right: `${run.predictionsCorrect} OF ${totalPreds}`,
    });
  }
  lines.push({
    left: "AMMA LOST",
    right: `₹${run.familyLoss.toLocaleString("en-IN")}`,
    tone: run.familyLoss > 0 ? "bad" : "normal",
  });
  lines.push({ left: "--------------------------", tone: "divider" });
  lines.push({
    left: "LEFT IN ACCOUNT",
    right: `₹${run.money.toLocaleString("en-IN")}`,
    tone: run.money >= 36000 && run.familyLoss === 0 ? "good" : "bad",
  });
  lines.push({
    left: "YOU LASTED",
    right: formatDuration(run.time),
    tone: "bold",
  });
  lines.push({
    left:
      run.endReason === "locked_out"
        ? "HE'S LOCKED OUT"
        : "HIS BATTERY DIED",
  });

  return lines;
}

// Saved receipt: 720px wide PNG with the live link printed at the bottom (DESIGN.md §10).
function downloadReceiptPng(
  lines: ReceiptLine[],
  review: { stars: number; text: string } | null,
): void {
  const width = 720;
  const lineH = 38;
  const extra = review ? 150 : 40;
  const height = 110 + lines.length * lineH + extra;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = "#1D1A16";
  ctx.lineWidth = 3;
  ctx.strokeRect(20, 20, width - 40, height - 40);

  let y = 74;
  ctx.font = '500 22px "IBM Plex Mono", monospace';
  for (const line of lines) {
    ctx.fillStyle =
      line.tone === "bad"
        ? "#8A1C12"
        : line.tone === "good"
          ? "#1E6B4A"
          : "#1D1A16";
    ctx.textAlign = "left";
    ctx.fillText(line.left, 52, y);
    if (line.right) {
      ctx.textAlign = "right";
      ctx.fillText(line.right, width - 52, y);
    }
    y += lineH;
  }

  if (review) {
    y += 18;
    ctx.textAlign = "left";
    ctx.fillStyle = "#1D1A16";
    ctx.fillText("★".repeat(review.stars) + "☆".repeat(5 - review.stars), 52, y);
    y += 32;
    const words = review.text.split(" ");
    let row = "";
    for (const w of words) {
      const test = row ? `${row} ${w}` : w;
      if (ctx.measureText(test).width > width - 104) {
        ctx.fillText(row, 52, y);
        row = w;
        y += 28;
      } else {
        row = test;
      }
    }
    if (row) ctx.fillText(row, 52, y);
  }

  ctx.textAlign = "center";
  ctx.fillStyle = "#524B42";
  ctx.font = '500 18px "IBM Plex Mono", monospace';
  ctx.fillText(window.location.origin, width / 2, height - 42);

  const link = document.createElement("a");
  link.download = "remind-me-later-receipt.png";
  link.href = canvas.toDataURL("image/png");
  link.click();
}

const SETTINGS: Record<SettingKey, { name: string; does: string; glyph: IconName }> = {
  theftProtection: { name: "Theft protection", does: "Lock it from any other phone", glyph: "shield" },
  simPin: { name: "SIM PIN", does: "Your SIM won't work anywhere else", glyph: "sim" },
  paperCodes: { name: "Backup codes on paper", does: "Take your email back", glyph: "paper" },
};

const STAR = '<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="m12 2.6 2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.2 1.2-6.5L2.5 9.5l6.6-.9Z"/></svg>';

function barcode(seed: number): string {
  let bars = "";
  let x = 0;
  let s = seed + 11;
  while (x < 196) {
    s = (s * 1103515245 + 12345) % 2147483648;
    const w = 1 + (s % 3);
    bars += `<rect x="${x}" y="0" width="${w}" height="38"/>`;
    x += w + 1 + ((s >> 4) % 3);
  }
  return `<svg class="barcode" viewBox="0 0 200 38" aria-hidden="true">${bars}</svg>`;
}

export class ReceiptScene {
  private paper!: HTMLElement;
  private lines!: HTMLElement;
  private reviewBox!: HTMLElement;
  private controls!: HTMLElement;
  private helpLinks!: HTMLElement;
  private behind!: HTMLElement;
  private costs: SettingCostResult[] | null = null;
  private review: { stars: number; text: string; source: "gemini" | "handwritten" } | null = null;
  private chosen: SettingKey | null = null;
  private touched = false;
  private timers: number[] = [];
  private printed = false;
  private destroyed = false;
  private reducedMotion: boolean;

  constructor(
    private root: HTMLElement,
    backdrop: HTMLCanvasElement | null,
    private run: Run,
    private setup: Setup,
    private telemetry: AiTelemetry,
    private audio: GameAudio,
    private callbacks: ReceiptCallbacks,
  ) {
    this.reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    this.build(backdrop);
    this.print();
  }

  public destroy(): void {
    this.destroyed = true;
    for (const id of this.timers) window.clearTimeout(id);
    this.timers = [];
  }

  public setCosts(costs: SettingCostResult[]): void {
    if (this.destroyed) return;
    this.costs = costs;
    const best = [...costs].sort((a, b) => b.moneyDelta - a.moneyDelta || b.emailSavedRateDelta - a.emailSavedRateDelta)[0];
    if (!this.touched && best) this.chosen = best.setting;
    if (this.printed) this.fill(buildReceiptLines(this.run, this.setup, costs));
    this.renderControls();
  }

  public setReview(review: { stars: number; text: string; source: "gemini" | "handwritten" }): void {
    if (this.destroyed) return;
    this.review = review;
    this.reviewBox.innerHTML = `<div class="review-top"><span>The thief's review</span><span class="stars" role="img" aria-label="${review.stars} out of 5 stars">${[1, 2, 3, 4, 5].map((i) => STAR.replace("<svg", `<svg class="${i <= review.stars ? "is-on" : ""}"`)).join("")}</span></div><p></p>`;
    this.reviewBox.querySelector("p")!.textContent = review.text;
    this.refreshBehind();
  }

  private refreshBehind(): void {
    const next = behindTheScenes(this.telemetry);
    next.open = (this.behind as HTMLDetailsElement).open;
    this.behind.replaceWith(next);
    this.behind = next;
  }

  private build(backdrop: HTMLCanvasElement | null): void {
    this.root.innerHTML = "";
    const screen = document.createElement("div");
    screen.className = "receipt";
    if (backdrop) {
      const bg = document.createElement("canvas");
      bg.className = "receipt-city";
      bg.width = backdrop.width;
      bg.height = backdrop.height;
      bg.getContext("2d")?.drawImage(backdrop, 0, 0);
      screen.appendChild(bg);
    }

    const layout = document.createElement("div");
    layout.className = "receipt-layout";

    const printer = document.createElement("div");
    printer.className = "printer";
    printer.innerHTML = '<i class="printer-slot"></i>';
    this.paper = document.createElement("div");
    this.paper.className = "receipt-paper";
    this.lines = document.createElement("div");
    this.paper.appendChild(this.lines);
    printer.appendChild(this.paper);

    const side = document.createElement("div");
    side.className = "receipt-side";
    const kept = this.run.money >= 36000 && this.run.familyLoss === 0;
    const verdict = document.createElement("h2");
    verdict.className = "verdict";
    verdict.textContent = kept ? "You kept your money" : this.run.money > 0 ? "He got away with some of it" : "He took everything";

    this.reviewBox = document.createElement("div");
    this.reviewBox.className = "review";
    this.reviewBox.innerHTML = '<div class="review-top"><span>The thief is writing a review…</span></div><p></p>';

    this.controls = document.createElement("div");
    this.controls.className = "receipt-controls";

    this.helpLinks = document.createElement("div");
    this.helpLinks.className = "help-links";
    this.helpLinks.hidden = true;
    for (const [label, href] of [
      ["Android: Remote Lock", "https://support.google.com/android/answer/15146908"],
      ["iPhone: Stolen Device Protection", "https://support.apple.com/en-us/120340"],
    ]) {
      const link = document.createElement("a");
      link.href = href;
      link.target = "_blank";
      link.rel = "noreferrer";
      link.innerHTML = `${iconMarkup("shield", 20)}<span></span>${iconMarkup("arrow", 18)}`;
      link.querySelector("span")!.textContent = label;
      this.helpLinks.appendChild(link);
    }

    this.behind = behindTheScenes(this.telemetry);
    side.append(verdict, this.reviewBox, this.controls, this.helpLinks, this.behind);
    layout.append(printer, side);
    screen.appendChild(layout);
    this.root.appendChild(screen);
    this.renderControls();
  }

  private node(line: ReceiptLine): HTMLElement {
    const row = document.createElement("div");
    row.className = `receipt-line tone-${line.tone ?? "normal"}`;
    if (line.tone === "divider") return row;
    const main = document.createElement("div");
    main.className = "receipt-row";
    const left = document.createElement("span");
    left.textContent = line.left;
    main.appendChild(left);
    if (line.right !== undefined) {
      const right = document.createElement("span");
      right.textContent = line.right;
      main.appendChild(right);
    }
    row.appendChild(main);
    if (line.sub) {
      const sub = document.createElement("div");
      sub.className = "receipt-sub";
      sub.textContent = line.sub;
      row.appendChild(sub);
    }
    return row;
  }

  private fill(lines: ReceiptLine[]): void {
    this.lines.innerHTML = "";
    for (const line of lines) this.lines.appendChild(this.node(line));
    this.lines.insertAdjacentHTML("beforeend", barcode(this.run.seed));
  }

  private print(): void {
    const lines = buildReceiptLines(this.run, this.setup, this.costs);
    this.fill(lines);
    if (this.reducedMotion) {
      this.printed = true;
      return;
    }
    // The paper is already whole; it feeds out of the slot a line at a time, like a real printer.
    const steps = lines.length + 2;
    const place = (i: number) => {
      this.paper.style.transform = `translateY(${(-100 * (1 - i / steps)).toFixed(2)}%)`;
    };
    place(0);
    for (let i = 1; i <= steps; i += 1) {
      this.timers.push(
        window.setTimeout(() => {
          if (this.destroyed) return;
          place(i);
          this.audio.playReceiptTick();
          if (i === steps) {
            this.printed = true;
            if (this.costs) this.fill(buildReceiptLines(this.run, this.setup, this.costs));
          }
        }, 250 + i * 90),
      );
    }
  }

  private renderControls(): void {
    this.controls.innerHTML = "";
    const open = (Object.keys(SETTINGS) as SettingKey[]).filter((k) => !this.setup[k]);
    const story = this.run.mode === "seven_nights";
    const more = story && this.run.night < 7;

    if (more && open.length > 0) {
      if (!this.chosen || this.setup[this.chosen]) this.chosen = open[0];
      const group = document.createElement("fieldset");
      group.className = "switches";
      group.innerHTML = "<legend>Turn on one before tomorrow</legend>";
      for (const key of open) {
        const s = SETTINGS[key];
        const b = document.createElement("button");
        b.type = "button";
        b.className = `switch${this.chosen === key ? " is-on" : ""}`;
        b.setAttribute("role", "radio");
        b.setAttribute("aria-checked", String(this.chosen === key));
        b.innerHTML = `${iconMarkup(s.glyph, 26)}<span><b></b><small></small></span><svg class="toggle" viewBox="0 0 48 28" width="48" height="28" aria-hidden="true"><rect x="1.5" y="1.5" width="45" height="25" rx="12.5"/><circle cx="14" cy="14" r="9"/></svg>`;
        b.querySelector("b")!.textContent = s.name;
        b.querySelector("small")!.textContent = s.does;
        b.addEventListener("click", () => {
          this.touched = true;
          this.chosen = key;
          this.audio.playTap();
          this.renderControls();
        });
        group.appendChild(b);
      }
      this.controls.appendChild(group);
    }

    const label = story ? (more ? `Start night ${this.run.night + 1}` : "Try night 7 again") : this.run.mode === "he_remembers" ? "Face him again" : "Run Rush Hour again";
    this.controls.appendChild(signButton(label, story && more ? "moon" : "restart", () => this.callbacks.onNextRun(more ? this.chosen : null)));

    const quiet = document.createElement("div");
    quiet.className = "receipt-quiet";
    quiet.append(
      quietButton("Turn it on for real", "shield", () => {
        this.helpLinks.hidden = !this.helpLinks.hidden;
      }),
      quietButton("Save receipt", "save", () => downloadReceiptPng(buildReceiptLines(this.run, this.setup, this.costs), this.review)),
      quietButton("Back to the bus", "bus", () => this.callbacks.onBackToBus()),
    );
    this.controls.appendChild(quiet);
  }
}
