import type { SettingCostResult } from "../replay/counterfactual";
import type { AiTelemetry } from "../thief/client";
import type { Run, SettingKey, Setup } from "../rules/types";
import type { GameAudio } from "../sound/audio";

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
  const stamp = `${String(now.getDate()).padStart(2, "0")}-${String(now.getMonth() + 1).padStart(2, "0")}-${now.getFullYear()}  ${now.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true }).toUpperCase()}`;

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
        sub: "REMIND ME LATER",
        right: costText === "0" ? "0" : costText,
        tone: costRow && costRow.moneyDelta > 0 ? "bad" : "normal",
      });
    }
  }

  lines.push({ left: "--------------------------", tone: "divider" });
  lines.push({
    left: "CODE SENT TO THIEF",
    right: `x${run.codesSentToThief}`,
    tone: run.codesSentToThief > 0 ? "bad" : "good",
  });
  const totalPreds = run.predictionsCorrect + run.predictionsWrong;
  if (totalPreds > 0) {
    lines.push({
      left: "GUESSED YOU RIGHT",
      right: `${run.predictionsCorrect} OF ${totalPreds}`,
    });
  }
  lines.push({
    left: "FAMILY LOST",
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
        ? "LOCKED OUT. TORCH & CALC."
        : "HIS BATTERY DIED.",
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

function openWalletCardPrint(): void {
  const win = window.open("", "_blank", "width=520,height=420");
  if (!win) return;
  win.document.write(`<!doctype html><html><head><title>Wallet Card</title>
  <style>
    body{font-family:"IBM Plex Mono",monospace;padding:24px;color:#1D1A16;background:#fff}
    .card{border:2px dashed #1D1A16;padding:18px;max-width:360px;margin:0 auto}
    h1{font-size:18px;margin:0 0 12px}
    .row{margin:14px 0;font-size:15px}
    .line{border-bottom:1px solid #1D1A16;height:18px;margin-top:4px}
    p{font-size:14px;color:#524B42;margin-top:16px}
  </style></head><body>
  <div class="card">
    <h1>IF MY PHONE IS GONE</h1>
    <div class="row">Family contact<div class="line"></div></div>
    <div class="row">SIM provider block line<div class="line"></div></div>
    <div class="row">Bank fraud number<div class="line"></div></div>
    <div class="row">National fraud helpline: <strong>1930</strong></div>
    <p>Fill with a pen and keep in your wallet. Do not type private numbers online.</p>
  </div>
  <script>window.print();</script></body></html>`);
  win.document.close();
}

export class ReceiptScene {
  private root: HTMLElement;
  private run: Run;
  private setup: Setup;
  private telemetry: AiTelemetry;
  private audio: GameAudio;
  private callbacks: ReceiptCallbacks;
  private reducedMotion: boolean;
  private paperEl!: HTMLElement;
  private reviewEl!: HTMLElement;
  private controlsEl!: HTMLElement;
  private helpLinksEl!: HTMLElement;
  private telemetryEl!: HTMLElement;
  private costs: SettingCostResult[] | null = null;
  private review: { stars: number; text: string; source: "gemini" | "handwritten" } | null = null;
  private selectedFix: SettingKey | null = null;
  private showHelpLinks = false;
  private timers: number[] = [];
  private destroyed = false;

  constructor(
    container: HTMLElement,
    backdropCanvas: HTMLCanvasElement | null,
    run: Run,
    setup: Setup,
    telemetry: AiTelemetry,
    audio: GameAudio,
    callbacks: ReceiptCallbacks,
  ) {
    this.root = container;
    this.run = run;
    this.setup = setup;
    this.telemetry = telemetry;
    this.audio = audio;
    this.callbacks = callbacks;
    this.reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    this.renderShell(backdropCanvas);
    const lines = buildReceiptLines(run, setup, null);
    if (this.reducedMotion) {
      this.renderStaticReceipt(lines);
    } else {
      this.animatePrint(lines);
    }
  }

  public destroy(): void {
    this.destroyed = true;
    for (const id of this.timers) window.clearTimeout(id);
    this.timers = [];
  }

  public setCosts(costs: SettingCostResult[]): void {
    if (this.destroyed) return;
    this.costs = costs;
    const ranked = [...costs].sort(
      (a, b) => b.moneyDelta - a.moneyDelta || b.emailSavedRateDelta - a.emailSavedRateDelta,
    );
    if (!this.selectedFix && ranked.length > 0) {
      this.selectedFix = ranked[0].setting;
    }
    this.renderStaticReceipt(buildReceiptLines(this.run, this.setup, costs));
    this.renderControls();
  }

  public setReview(review: { stars: number; text: string; source: "gemini" | "handwritten" }): void {
    if (this.destroyed) return;
    this.review = review;
    this.reviewEl.innerHTML = "";

    const stars = document.createElement("div");
    stars.className = "review-stars";
    stars.textContent = "★".repeat(review.stars) + "☆".repeat(5 - review.stars);

    const text = document.createElement("p");
    text.className = "review-text";
    text.textContent = `“${review.text}”`;

    this.reviewEl.append(stars, text);
    this.updateTelemetry();
  }

  private renderShell(backdropCanvas: HTMLCanvasElement | null): void {
    this.root.innerHTML = "";
    const screen = document.createElement("div");
    screen.className = "receipt-screen";

    if (backdropCanvas) {
      const bgWrap = document.createElement("div");
      bgWrap.className = "receipt-city-bg";
      bgWrap.style.backgroundImage = `url(${backdropCanvas.toDataURL("image/png")})`;
      screen.appendChild(bgWrap);
    }

    const layout = document.createElement("div");
    layout.className = "receipt-layout";

    const paper = document.createElement("div");
    paper.className = "receipt-paper";
    this.paperEl = paper;

    const side = document.createElement("div");
    side.className = "receipt-side";

    const review = document.createElement("div");
    review.className = "thief-review";
    const loading = document.createElement("p");
    loading.className = "review-text";
    loading.textContent = "His review is arriving…";
    review.appendChild(loading);
    this.reviewEl = review;

    const controls = document.createElement("div");
    controls.className = "receipt-controls";
    this.controlsEl = controls;

    const helpLinks = document.createElement("div");
    helpLinks.className = "real-help-links hidden";
    const androidLink = document.createElement("a");
    androidLink.className = "quiet-link";
    androidLink.href = "https://support.google.com/android/answer/15146908";
    androidLink.target = "_blank";
    androidLink.rel = "noreferrer";
    androidLink.textContent = "Android: Remote Lock ↗";
    const iphoneLink = document.createElement("a");
    iphoneLink.className = "quiet-link";
    iphoneLink.href = "https://support.apple.com/en-us/120340";
    iphoneLink.target = "_blank";
    iphoneLink.rel = "noreferrer";
    iphoneLink.textContent = "iPhone: Stolen Device Protection ↗";
    helpLinks.append(androidLink, iphoneLink);
    this.helpLinksEl = helpLinks;

    const details = document.createElement("details");
    details.className = "behind-scenes";
    const summary = document.createElement("summary");
    summary.textContent = "Behind the scenes";
    const body = document.createElement("div");
    body.className = "behind-scenes-body";
    this.telemetryEl = body;
    details.append(summary, body);

    side.append(review, controls, helpLinks, details);
    layout.append(paper, side);
    screen.appendChild(layout);
    this.root.appendChild(screen);

    this.renderControls();
    this.updateTelemetry();
  }

  private lineNode(line: ReceiptLine): HTMLElement {
    const row = document.createElement("div");
    row.className = `receipt-line tone-${line.tone ?? "normal"}`;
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

  private animatePrint(lines: ReceiptLine[]): void {
    this.paperEl.innerHTML = "";
    lines.forEach((line, idx) => {
      const id = window.setTimeout(() => {
        if (this.destroyed) return;
        this.paperEl.appendChild(this.lineNode(line));
        if (line.tone !== "divider") {
          this.audio.playReceiptTick();
        }
      }, idx * 90);
      this.timers.push(id);
    });
  }

  private renderStaticReceipt(lines: ReceiptLine[]): void {
    for (const id of this.timers) window.clearTimeout(id);
    this.timers = [];
    this.paperEl.innerHTML = "";
    for (const line of lines) {
      this.paperEl.appendChild(this.lineNode(line));
    }
  }

  private renderControls(): void {
    this.controlsEl.innerHTML = "";
    const skipped: SettingKey[] = (["theftProtection", "simPin", "paperCodes"] as SettingKey[]).filter(
      (k) => !this.setup[k],
    );
    const labels: Record<SettingKey, string> = {
      theftProtection: "Theft protection",
      simPin: "SIM PIN",
      paperCodes: "Backup codes",
    };

    if (this.run.mode === "seven_nights" && this.run.night < 7 && skipped.length > 0) {
      if (!this.selectedFix || this.setup[this.selectedFix]) {
        this.selectedFix = skipped[0];
      }
      const pickerLabel = document.createElement("div");
      pickerLabel.className = "picker-label";
      pickerLabel.textContent = "Turn on one setting:";
      this.controlsEl.appendChild(pickerLabel);

      const picker = document.createElement("div");
      picker.className = "fix-picker";
      for (const key of skipped) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = `fix-chip${this.selectedFix === key ? " is-selected" : ""}`;
        chip.textContent = labels[key];
        chip.addEventListener("click", () => {
          this.selectedFix = key;
          this.renderControls();
        });
        picker.appendChild(chip);
      }
      this.controlsEl.appendChild(picker);
    }

    const cta = document.createElement("button");
    cta.type = "button";
    cta.className = "btn-primary receipt-cta";
    if (this.run.mode === "seven_nights") {
      cta.textContent = this.run.night < 7 ? `Start night ${this.run.night + 1}` : "Replay night 7";
    } else if (this.run.mode === "he_remembers") {
      cta.textContent = "Survive next night";
    } else {
      cta.textContent = "Run Rush Hour again";
    }
    cta.addEventListener("click", () => this.callbacks.onNextRun(this.selectedFix));
    this.controlsEl.appendChild(cta);

    const quietRow = document.createElement("div");
    quietRow.className = "receipt-quiet-row";

    const realBtn = document.createElement("button");
    realBtn.type = "button";
    realBtn.className = "quiet-link";
    realBtn.textContent = "Turn it on for real";
    realBtn.addEventListener("click", () => {
      this.showHelpLinks = !this.showHelpLinks;
      this.helpLinksEl.classList.toggle("hidden", !this.showHelpLinks);
    });

    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "quiet-link";
    saveBtn.textContent = "Save receipt";
    saveBtn.addEventListener("click", () => {
      downloadReceiptPng(buildReceiptLines(this.run, this.setup, this.costs), this.review);
    });

    const walletBtn = document.createElement("button");
    walletBtn.type = "button";
    walletBtn.className = "quiet-link";
    walletBtn.textContent = "Wallet card";
    walletBtn.addEventListener("click", openWalletCardPrint);

    const busBtn = document.createElement("button");
    busBtn.type = "button";
    busBtn.className = "quiet-link";
    busBtn.textContent = "Back to the bus";
    busBtn.addEventListener("click", this.callbacks.onBackToBus);

    quietRow.append(realBtn, saveBtn, walletBtn, busBtn);
    this.controlsEl.appendChild(quietRow);
  }

  private updateTelemetry(): void {
    const avgMs =
      this.telemetry.decisionCalls > 0
        ? Math.round(this.telemetry.totalLatencyMs / this.telemetry.decisionCalls)
        : 0;
    this.telemetryEl.innerHTML = "";
    const rows = [
      `Decision calls: ${this.telemetry.decisionCalls} (${this.telemetry.geminiDecisions} live, ${this.telemetry.localFallbacks} local)`,
      `Average latency: ${avgMs} ms`,
      `Opening: ${this.telemetry.openingSource} · Review: ${this.telemetry.reviewSource}`,
    ];
    if (this.telemetry.lastFallbackReason) {
      rows.push(`Last fallback: ${this.telemetry.lastFallbackReason}`);
    }
    for (const row of rows) {
      const div = document.createElement("div");
      div.textContent = row;
      this.telemetryEl.appendChild(div);
    }
  }
}
