import type { SettingCostResult } from "../replay/counterfactual";
import type { AiTelemetry } from "../thief/client";
import { judgeRun } from "../rules/outcome";
import { MOVE_LABELS, type Run, type SettingKey, type Setup } from "../rules/types";
import type { GameAudio } from "../sound/audio";
import { iconMarkup, quietButton, signButton, type IconName } from "../ui/icons";
import { streetTime } from "../ui/storyClock";
import { behindTheScenes } from "./pauseOverlay";

export type ReceiptCallbacks = {
  onNextRun: (chosenFix: SettingKey | null) => void;
  onBackToBus: () => void;
  onStartOver: () => void;
};

export type Standing = { nightsWon: number[]; streak: number; bestToday: number };

type ReceiptLine = {
  left: string;
  right?: string;
  tone?: "normal" | "bad" | "good" | "bold" | "divider";
};

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, "0")}`;
}

const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const RULE: ReceiptLine = { left: "", tone: "divider" };

const PRINTED: Record<SettingKey, string> = {
  theftProtection: "THEFT PROTECTION",
  simPin: "SIM PIN",
  paperCodes: "BACKUP CODES",
};

/** What the bus really recorded about a setting. Only a pressed "Later" is printed as one. */
function settingLines(run: Run, setup: Setup, costs: SettingCostResult[] | null): ReceiptLine[] {
  const off = (Object.keys(PRINTED) as SettingKey[]).filter((k) => !setup[k]);
  if (off.length === 0) return [{ left: "ALL THREE SETTINGS", right: "ON", tone: "good" }];
  const lines: ReceiptLine[] = [];
  for (const key of off) {
    const prompt = run.prompts[key];
    const status = prompt?.status === "later" ? "LATER" : prompt?.status === "unanswered" ? "NO ANSWER" : "OFF";
    lines.push({ left: `${prompt && status !== "OFF" ? `${prompt.at} ` : ""}${PRINTED[key]}`, right: status });
  }
  // Estimates get their own heading, so they can't be read as something that happened tonight.
  if (!costs) lines.push(RULE, { left: "WORKING OUT WHAT WOULD HELP" });
  const useful = costs?.filter((c) => c.moneyDelta > 0 || (run.email === "his" && c.emailSavedRateDelta > 0.05)) ?? [];
  if (useful.length > 0) lines.push(RULE, { left: "YOU MIGHT HAVE KEPT, WITH:" });
  for (const c of useful) {
    lines.push({ left: PRINTED[c.setting], right: c.moneyDelta > 0 ? `~${rupees(c.moneyDelta)} MORE` : "YOUR EMAIL" });
  }
  return lines;
}

function buildReceiptLines(run: Run, setup: Setup, costs: SettingCostResult[] | null, standing: Standing): ReceiptLine[] {
  const now = new Date();
  const result = judgeRun(run);
  const date = `${String(now.getDate()).padStart(2, "0")}-${String(now.getMonth() + 1).padStart(2, "0")}-${now.getFullYear()}`;
  const lines: ReceiptLine[] = [{ left: "REMIND ME LATER", tone: "bold" }, { left: `${date}  ${streetTime(run.time)}` }, RULE];

  for (const [move, label] of [["shop_card", "SPENT ON YOUR CARD"], ["send_money", "SENT TO HIMSELF"]] as const) {
    const total = run.transfers.filter((t) => t.move === move && !t.held).reduce((sum, t) => sum + t.amount, 0);
    if (total > 0) lines.push({ left: label, right: rupees(total), tone: "bad" });
  }
  if (run.familyLoss > 0) lines.push({ left: "SENT BY AMMA", right: rupees(run.familyLoss), tone: "bad" });
  if (result.stolen === 0) lines.push({ left: "TAKEN", right: "NOTHING", tone: "good" });
  const held = run.transfers.filter((t) => t.held).reduce((sum, t) => sum + t.amount, 0);
  if (held > 0) lines.push({ left: "HELD BY 1930", right: rupees(held), tone: "good" });
  lines.push({ left: "LEFT IN ACCOUNT", right: rupees(run.money), tone: run.money >= 36000 ? "good" : "bad" });
  lines.push({ left: "EMAIL", right: run.email === "his" ? "HIS" : "YOURS", tone: run.email === "his" ? "bad" : "good" });
  if (run.chat === "his") lines.push({ left: "CHAT", right: "HIS", tone: "bad" });
  if (run.upi === "his") lines.push({ left: "PAYMENT PIN", right: "HIS", tone: "bad" });

  if (run.mode === "seven_nights") lines.push(RULE, ...settingLines(run, setup, costs));
  lines.push(RULE);
  if (run.codesSentToThief > 0) lines.push({ left: "CODES YOU SENT HIM", right: `x${run.codesSentToThief}`, tone: "bad" });
  const guesses = run.predictionsCorrect + run.predictionsWrong;
  if (guesses > 0) lines.push({ left: "HE GUESSED YOUR MOVE", right: `${run.predictionsCorrect} OF ${guesses}` });
  const last = [...run.log].reverse().find((e) => e.kind === "thief_move_done" && e.move)?.move;
  if (last) lines.push({ left: "LAST THING HE DID", right: MOVE_LABELS[last].toUpperCase() });
  lines.push({ left: "YOU LASTED", right: formatDuration(run.time) });
  if (run.mode === "he_remembers") lines.push({ left: "NIGHTS IN A ROW", right: String(standing.streak) });
  if (run.mode === "rush_hour") lines.push({ left: "MOST KEPT TODAY", right: rupees(standing.bestToday) });
  if (run.mode === "seven_nights") lines.push({ left: "NIGHTS WON SO FAR", right: `${standing.nightsWon.length} OF 7` });
  lines.push({ left: result.printed, tone: "bold" });
  return lines;
}

/** A 720px picture of the receipt. Height is worked out after wrapping, so nothing can overlap. */
function downloadReceiptPng(lines: ReceiptLine[], review: { stars: number; text: string } | null): void {
  const width = 720;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const mono = '500 22px "IBM Plex Mono", monospace';
  ctx.font = mono;
  const wrapped: string[] = [];
  if (review) {
    let row = "";
    for (const word of review.text.split(/\s+/)) {
      const longer = row ? `${row} ${word}` : word;
      if (ctx.measureText(longer).width > width - 104 && row) {
        wrapped.push(row);
        row = word;
      } else row = longer;
    }
    if (row) wrapped.push(row);
  }
  const height = 92 + lines.reduce((h, l) => h + (l.tone === "divider" ? 26 : 38), 0) + (review ? 62 + wrapped.length * 30 : 0) + 84;
  canvas.width = width;
  canvas.height = height;
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = "#1D1A16";
  ctx.lineWidth = 3;
  ctx.strokeRect(20, 20, width - 40, height - 40);

  let y = 78;
  lines.forEach((line, i) => {
    if (line.tone === "divider") {
      ctx.setLineDash([8, 7]);
      ctx.strokeStyle = "#A49E93";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(52, y - 16);
      ctx.lineTo(width - 52, y - 16);
      ctx.stroke();
      ctx.setLineDash([]);
      y += 26;
      return;
    }
    ctx.fillStyle = line.tone === "bad" ? "#8A1C12" : line.tone === "good" ? "#1E6B4A" : "#1D1A16";
    ctx.font = i === 0 ? '400 34px "Yatra One", Georgia, serif' : mono;
    ctx.textAlign = i < 2 ? "center" : "left";
    ctx.fillText(line.left, i < 2 ? width / 2 : 52, y);
    if (line.right) {
      ctx.textAlign = "right";
      ctx.fillText(line.right, width - 52, y);
    }
    y += 38;
  });
  ctx.fillStyle = "#1D1A16";
  ctx.font = mono;
  ctx.textAlign = "left";
  if (review) {
    y += 14;
    ctx.fillText(`HIS REVIEW  ${"★".repeat(review.stars)}${"☆".repeat(5 - review.stars)}`, 52, y);
    y += 36;
    for (const row of wrapped) {
      ctx.fillText(row, 52, y);
      y += 30;
    }
  }
  ctx.textAlign = "center";
  ctx.fillStyle = "#5E5A52";
  ctx.font = '500 18px "IBM Plex Mono", monospace';
  ctx.fillText(window.location.host, width / 2, height - 44);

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
  private saveButton: HTMLButtonElement | null = null;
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
    private standing: Standing,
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
    if (this.printed) this.fill(buildReceiptLines(this.run, this.setup, costs, this.standing));
    if (this.touched) this.allowSaving();
    else this.renderControls();
  }

  public setReview(review: { stars: number; text: string; source: "gemini" | "handwritten" }): void {
    if (this.destroyed) return;
    this.review = review;
    this.reviewBox.innerHTML = `<div class="review-top"><span>The thief's review</span><span class="stars" role="img" aria-label="${review.stars} out of 5 stars">${[1, 2, 3, 4, 5].map((i) => STAR.replace("<svg", `<svg class="${i <= review.stars ? "is-on" : ""}"`)).join("")}</span></div><p></p>`;
    this.reviewBox.querySelector("p")!.textContent = review.text;
    this.refreshBehind();
    this.allowSaving();
  }

  private refreshBehind(): void {
    const next = behindTheScenes(this.telemetry);
    next.open = (this.behind as HTMLDetailsElement).open;
    this.behind.replaceWith(next);
    this.behind = next;
  }

  private build(backdrop: HTMLCanvasElement | null): void {
    this.root.innerHTML = "";
    const screen = document.createElement("main");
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
    const verdict = document.createElement("h1");
    verdict.className = "verdict";
    const result = judgeRun(this.run);
    verdict.textContent = result.headline;
    const detail = document.createElement("p");
    detail.className = "verdict-detail";
    detail.textContent = result.detail;
    const summary = document.createElement("p");
    summary.className = "verdict-note";
    summary.textContent = this.summary();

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
    side.append(verdict, detail, summary, this.reviewBox, this.controls, this.helpLinks, this.behind);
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
    return row;
  }

  private fill(lines: ReceiptLine[]): void {
    this.lines.innerHTML = "";
    for (const line of lines) this.lines.appendChild(this.node(line));
    this.lines.insertAdjacentHTML("beforeend", barcode(this.run.seed));
  }

  private print(): void {
    const lines = buildReceiptLines(this.run, this.setup, this.costs, this.standing);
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
            if (this.costs) this.fill(buildReceiptLines(this.run, this.setup, this.costs, this.standing));
          }
        }, 250 + i * 90),
      );
    }
  }

  /** One sentence on what this result means for what comes next. */
  private summary(): string {
    const { won } = judgeRun(this.run);
    const { nightsWon, streak, bestToday } = this.standing;
    if (this.run.mode === "he_remembers") return won ? `${streak} in a row. He'll be faster next time.` : "Your run of good nights starts again.";
    if (this.run.mode === "rush_hour") return `The most you've kept in today's city is ${rupees(bestToday)}, after Amma's losses.`;
    if (this.run.night === 7) {
      return nightsWon.length === 7 ? "Seven nights, all of them yours." : `That's the last night. You won ${nightsWon.length} of 7.`;
    }
    return won ? "A good night. He'll be faster tomorrow." : `Keep at least ${rupees(36000)}, and Amma's money, to win a night.`;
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
        const early = key === "simPin" && this.run.night + 1 < 4;
        const b = document.createElement("button");
        b.type = "button";
        b.dataset.key = key;
        b.setAttribute("role", "radio");
        b.innerHTML = `${iconMarkup(s.glyph, 26)}<span><b></b><small></small></span><svg class="toggle" viewBox="0 0 48 28" width="48" height="28" aria-hidden="true"><rect x="1.5" y="1.5" width="45" height="25" rx="12.5"/><circle cx="14" cy="14" r="9"/></svg>`;
        b.querySelector("b")!.textContent = s.name;
        b.querySelector("small")!.textContent = early ? "Matters from night 4" : s.does;
        b.addEventListener("click", () => {
          this.touched = true;
          this.chosen = key;
          this.audio.playTap();
          this.markChosen();
        });
        group.appendChild(b);
      }
      group.setAttribute("role", "radiogroup");
      this.controls.appendChild(group);
      this.markChosen();
    }

    const label = story ? (more ? `Start night ${this.run.night + 1}` : "Try night 7 again") : this.run.mode === "he_remembers" ? "Face him again" : "Run Rush Hour again";
    this.controls.appendChild(signButton(label, story && more ? "moon" : "restart", () => this.callbacks.onNextRun(more ? this.chosen : null)));

    const quiet = document.createElement("div");
    quiet.className = "receipt-quiet";
    quiet.append(
      quietButton("Turn it on for real", "shield", () => {
        this.helpLinks.hidden = !this.helpLinks.hidden;
      }),
      quietButton("Save receipt", "save", () => downloadReceiptPng(buildReceiptLines(this.run, this.setup, this.costs, this.standing), this.review)),
      quietButton("Back to the bus", "bus", () => this.callbacks.onBackToBus()),
    );
    if (story && !more) quiet.prepend(quietButton("Start again from night 1", "moon", this.callbacks.onStartOver));
    this.controls.appendChild(quiet);
    this.saveButton = [...quiet.querySelectorAll("button")].find((b) => b.textContent === "Save receipt") ?? null;
    this.allowSaving();
  }

  /** Changes the switches in place, so keyboard focus stays where it is. */
  private markChosen(): void {
    for (const b of this.controls.querySelectorAll<HTMLElement>(".switch, [data-key]")) {
      const on = b.dataset.key === this.chosen;
      b.className = `switch${on ? " is-on" : ""}`;
      b.setAttribute("aria-checked", String(on));
    }
  }

  /** A receipt can be saved once it's complete, so nobody shares one that says "counting". */
  private allowSaving(): void {
    if (this.saveButton) this.saveButton.disabled = !this.review || (this.run.mode === "seven_nights" && !this.costs);
  }
}
