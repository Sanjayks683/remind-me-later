import type { GameAudio } from "../sound/audio";
import type { BusScenario, PromptDecision, SettingKey, Setup } from "../rules/types";

export type BusOutcome = {
  setup: Setup;
  prompts: Partial<Record<SettingKey, PromptDecision>>;
  scenario: BusScenario;
};

type PromptDef = {
  key: SettingKey;
  title: string;
  body: string;
  setupLabel: string;
};

const PROMPTS: PromptDef[] = [
  {
    key: "theftProtection",
    title: "Turn on theft protection?",
    body: "Enables Remote Lock and hides message previews on your lock screen.",
    setupLabel: "Set up (3s)",
  },
  {
    key: "simPin",
    title: "Set a SIM PIN?",
    body: "Stops anyone from moving your SIM into another phone.",
    setupLabel: "Set up (3s)",
  },
  {
    key: "paperCodes",
    title: "Save backup codes on paper?",
    body: "Lets you recover your email if you lose this phone.",
    setupLabel: "Set up (3s)",
  },
];

function formatClockTime(date: Date): string {
  return date.toLocaleTimeString("en-IN", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).toUpperCase();
}

export class BusScene {
  private root: HTMLElement;
  private audio: GameAudio;
  private scenario: BusScenario;
  private onComplete: (outcome: BusOutcome) => void;
  private onOpenModes: () => void;
  private onToggleMute: () => boolean;
  private setup: Setup = { theftProtection: false, simPin: false, paperCodes: false };
  private prompts: Partial<Record<SettingKey, PromptDecision>> = {};
  private started = false;
  private snatched = false;
  private destroyed = false;
  private timers: number[] = [];
  private setupDoneCount = 0;
  private activeSetupTimer: number | null = null;
  private feedEl: HTMLElement | null = null;
  private promptSlotEl: HTMLElement | null = null;
  private replySlotEl: HTMLElement | null = null;
  private phoneEl: HTMLElement | null = null;
  private muteBtn: HTMLButtonElement | null = null;
  private promptIndex = 0;
  private snatchDelayMs = 20000;

  constructor(
    container: HTMLElement,
    scenario: BusScenario,
    audio: GameAudio,
    initialSetup: Setup,
    seed: number,
    onComplete: (outcome: BusOutcome) => void,
    onOpenModes: () => void,
    onToggleMute: () => boolean,
  ) {
    this.root = container;
    this.scenario = scenario;
    this.audio = audio;
    this.setup = { ...initialSetup };
    this.onComplete = onComplete;
    this.onOpenModes = onOpenModes;
    this.onToggleMute = onToggleMute;
    this.snatchDelayMs = 18000 + (Math.abs(seed) % 6000);
    this.renderInitial();
  }

  public destroy(): void {
    this.destroyed = true;
    this.clearTimers();
    this.audio.stopBusAmbience();
  }

  public updateScenario(scenario: BusScenario): void {
    if (this.started) return;
    this.scenario = scenario;
  }

  private clearTimers(): void {
    for (const id of this.timers) {
      window.clearTimeout(id);
    }
    this.timers = [];
    if (this.activeSetupTimer !== null) {
      window.clearInterval(this.activeSetupTimer);
      this.activeSetupTimer = null;
    }
  }

  private schedule(fn: () => void, ms: number): void {
    const id = window.setTimeout(() => {
      if (!this.destroyed && !this.snatched) fn();
    }, ms);
    this.timers.push(id);
  }

  private renderInitial(): void {
    this.root.innerHTML = "";
    const screen = document.createElement("div");
    screen.className = "bus-screen";

    const lights = document.createElement("div");
    lights.className = "bus-lights";
    for (let i = 0; i < 6; i += 1) {
      const lamp = document.createElement("span");
      lamp.className = "passing-lamp";
      lamp.style.animationDelay = `${-i * 0.9}s`;
      lights.appendChild(lamp);
    }
    screen.appendChild(lights);

    const topBar = document.createElement("div");
    topBar.className = "bus-topbar";

    const brand = document.createElement("div");
    brand.className = "bus-brand";
    brand.textContent = "Remind Me Later";

    const rightControls = document.createElement("div");
    rightControls.className = "bus-topbar-actions";

    const muteBtn = document.createElement("button");
    muteBtn.type = "button";
    muteBtn.className = "text-btn light-text";
    muteBtn.textContent = this.audio.isMuted() ? "Sound off" : "Sound on";
    muteBtn.addEventListener("click", () => {
      const muted = this.onToggleMute();
      muteBtn.textContent = muted ? "Sound off" : "Sound on";
    });
    this.muteBtn = muteBtn;

    const modesBtn = document.createElement("button");
    modesBtn.type = "button";
    modesBtn.className = "text-btn light-text";
    modesBtn.textContent = "Modes";
    modesBtn.addEventListener("click", this.onOpenModes);

    rightControls.append(muteBtn, modesBtn);
    topBar.append(brand, rightControls);
    screen.appendChild(topBar);

    const center = document.createElement("div");
    center.className = "bus-center";

    const phone = document.createElement("div");
    phone.className = "bus-phone";
    this.phoneEl = phone;

    const notch = document.createElement("div");
    notch.className = "phone-notch";
    const statusTime = document.createElement("span");
    statusTime.textContent = formatClockTime(new Date());
    const statusBat = document.createElement("span");
    statusBat.textContent = "24%";
    notch.append(statusTime, statusBat);
    phone.appendChild(notch);

    const body = document.createElement("div");
    body.className = "phone-body";

    const intro = document.createElement("div");
    intro.className = "phone-intro";

    const headline = document.createElement("h1");
    headline.className = "phone-headline";
    headline.textContent = "Night bus home";

    const copy = document.createElement("p");
    copy.className = "phone-copy";
    copy.textContent = "Messages are arriving while your phone sits unlocked in your hand.";

    const pickBtn = document.createElement("button");
    pickBtn.type = "button";
    pickBtn.className = "btn-primary phone-start-btn";
    pickBtn.textContent = "Pick up your phone";
    pickBtn.addEventListener("click", () => this.startBusRide(intro, body));

    intro.append(headline, copy, pickBtn);
    body.appendChild(intro);
    phone.appendChild(body);
    center.appendChild(phone);
    screen.appendChild(center);

    this.root.appendChild(screen);
  }

  private startBusRide(intro: HTMLElement, body: HTMLElement): void {
    if (this.started) return;
    this.started = true;
    this.audio.unlock();
    this.audio.startBusAmbience();
    if (this.muteBtn) {
      this.muteBtn.textContent = this.audio.isMuted() ? "Sound off" : "Sound on";
    }

    intro.remove();

    const feed = document.createElement("div");
    feed.className = "phone-feed";
    this.feedEl = feed;

    const replySlot = document.createElement("div");
    replySlot.className = "phone-replies";
    this.replySlotEl = replySlot;

    const promptSlot = document.createElement("div");
    promptSlot.className = "phone-prompt-slot";
    this.promptSlotEl = promptSlot;

    body.append(feed, replySlot, promptSlot);

    this.addMessage("Amma", this.scenario.ammaMessage, "incoming");
    this.showReplyChips(["On the way", "Will grab it"]);

    this.schedule(() => {
      this.addMessage(
        "SMS",
        `Recharge of ₹${this.scenario.rechargeAmount} successful.`,
        "sms",
      );
    }, 2400);

    this.schedule(() => {
      this.addMessage("Deccan Bank", this.scenario.bankMessage, "bank");
    }, 5200);

    this.schedule(() => {
      this.addMessage("Kiran", this.scenario.friendMessage, "incoming");
    }, 9500);

    this.schedule(() => this.showNextPrompt(), 3600);
    this.schedule(() => this.triggerSnatch(), this.snatchDelayMs);
  }

  private addMessage(sender: string, text: string, kind: "incoming" | "outgoing" | "sms" | "bank"): void {
    if (!this.feedEl) return;
    const msg = document.createElement("div");
    msg.className = `msg msg-${kind}`;

    const label = document.createElement("span");
    label.className = "msg-sender";
    label.textContent = sender;

    const body = document.createElement("span");
    body.textContent = text;

    msg.append(label, body);
    this.feedEl.appendChild(msg);
    this.feedEl.scrollTop = this.feedEl.scrollHeight;
  }

  private showReplyChips(chips: string[]): void {
    if (!this.replySlotEl) return;
    this.replySlotEl.innerHTML = "";
    for (const label of chips) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "reply-chip";
      btn.textContent = label;
      btn.addEventListener("click", () => {
        this.addMessage("You", label, "outgoing");
        if (this.replySlotEl) this.replySlotEl.innerHTML = "";
      });
      this.replySlotEl.appendChild(btn);
    }
  }

  private showNextPrompt(): void {
    if (this.snatched || !this.promptSlotEl) return;
    while (this.promptIndex < PROMPTS.length && this.setup[PROMPTS[this.promptIndex].key]) {
      this.promptIndex += 1;
    }
    if (this.promptIndex >= PROMPTS.length) return;

    const def = PROMPTS[this.promptIndex];
    this.promptIndex += 1;

    this.promptSlotEl.innerHTML = "";
    const box = document.createElement("div");
    box.className = "phone-prompt";

    const title = document.createElement("div");
    title.className = "prompt-title";
    title.textContent = def.title;

    const body = document.createElement("div");
    body.className = "prompt-body";
    body.textContent = def.body;

    const laterBtn = document.createElement("button");
    laterBtn.type = "button";
    laterBtn.className = "btn-later";
    laterBtn.textContent = "Remind me later";

    const setupBtn = document.createElement("button");
    setupBtn.type = "button";
    setupBtn.className = "btn-setup-small";
    setupBtn.textContent = def.setupLabel;

    laterBtn.addEventListener("click", () => {
      const pressedAt = formatClockTime(new Date());
      this.prompts[def.key] = { setting: def.key, enabled: false, pressedAt };
      this.setup[def.key] = false;
      if (this.promptSlotEl) this.promptSlotEl.innerHTML = "";
      this.schedule(() => this.showNextPrompt(), 1800);
    });

    setupBtn.addEventListener("click", () => {
      if (this.activeSetupTimer !== null) return;
      laterBtn.disabled = true;
      setupBtn.disabled = true;
      let remaining = 3;
      setupBtn.textContent = `Setting up (${remaining}s)…`;
      this.schedule(() => this.addMessage("Amma", "??", "incoming"), 1100);

      this.activeSetupTimer = window.setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
          if (this.activeSetupTimer !== null) {
            window.clearInterval(this.activeSetupTimer);
            this.activeSetupTimer = null;
          }
          const pressedAt = formatClockTime(new Date());
          this.prompts[def.key] = { setting: def.key, enabled: true, pressedAt };
          this.setup[def.key] = true;
          this.setupDoneCount += 1;
          if (this.promptSlotEl) this.promptSlotEl.innerHTML = "";
          // Only one setup fits into the bus ride so even careful players leave gaps.
          if (this.setupDoneCount >= 1) {
            for (const p of PROMPTS) {
              if (!this.prompts[p.key] && !this.setup[p.key]) {
                this.prompts[p.key] = {
                  setting: p.key,
                  enabled: false,
                  pressedAt,
                };
              }
            }
            this.schedule(() => this.triggerSnatch(), 1800);
          } else {
            this.schedule(() => this.showNextPrompt(), 1600);
          }
        } else {
          setupBtn.textContent = `Setting up (${remaining}s)…`;
        }
      }, 1000);
    });

    box.append(title, body, laterBtn, setupBtn);
    this.promptSlotEl.appendChild(box);
  }

  private triggerSnatch(): void {
    if (this.snatched || this.destroyed) return;
    this.snatched = true;
    this.clearTimers();

    const nowClock = formatClockTime(new Date());
    for (const p of PROMPTS) {
      if (!this.prompts[p.key] && !this.setup[p.key]) {
        this.prompts[p.key] = {
          setting: p.key,
          enabled: false,
          pressedAt: nowClock,
        };
      }
    }

    this.audio.playSnatch();
    if (this.phoneEl) {
      this.phoneEl.classList.add("is-snatched");
    }

    window.setTimeout(() => {
      if (this.destroyed) return;
      this.onComplete({
        setup: { ...this.setup },
        prompts: { ...this.prompts },
        scenario: this.scenario,
      });
    }, 680);
  }
}
