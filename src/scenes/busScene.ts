import type { GameAudio } from "../sound/audio";
import type { BusScenario, ModeId, PromptDecision, SettingKey, Setup } from "../rules/types";

export type BusOutcome = {
  setup: Setup;
  prompts: Partial<Record<SettingKey, PromptDecision>>;
  scenario: BusScenario;
};

type PromptDef = {
  key: SettingKey;
  title: string;
  body: string;
};

const PROMPTS: PromptDef[] = [
  {
    key: "theftProtection",
    title: "Protect this phone if it's stolen?",
    body: "Turns on Remote Lock and hides message previews.",
  },
  {
    key: "simPin",
    title: "Set a SIM PIN?",
    body: "Stops anyone moving your SIM into another phone.",
  },
  {
    key: "paperCodes",
    title: "Save backup codes on paper?",
    body: "Lets you recover your email if you lose this phone.",
  },
];

function formatClock(date: Date): string {
  return date
    .toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true })
    .toUpperCase();
}

export class BusScene {
  private root: HTMLElement;
  private audio: GameAudio;
  private scenario: BusScenario;
  private onComplete: (outcome: BusOutcome) => void;
  private onSelectMode: (mode: ModeId) => void;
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
  private replySlotEl: HTMLElement | null = null;
  private promptSlotEl: HTMLElement | null = null;
  private phoneEl: HTMLElement | null = null;
  private screenEl: HTMLElement | null = null;
  private soundLinkEl: HTMLButtonElement | null = null;
  private promptIndex = 0;
  private snatchDelayMs = 20000;

  constructor(
    container: HTMLElement,
    scenario: BusScenario,
    audio: GameAudio,
    initialSetup: Setup,
    seed: number,
    onComplete: (outcome: BusOutcome) => void,
    onSelectMode: (mode: ModeId) => void,
    onToggleMute: () => boolean,
  ) {
    this.root = container;
    this.scenario = scenario;
    this.audio = audio;
    this.setup = { ...initialSetup };
    this.onComplete = onComplete;
    this.onSelectMode = onSelectMode;
    this.onToggleMute = onToggleMute;
    this.snatchDelayMs = 18000 + (Math.abs(seed) % 6000);
    this.renderLockScreen();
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
    for (const id of this.timers) window.clearTimeout(id);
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

  private renderLockScreen(): void {
    this.root.innerHTML = "";
    const screen = document.createElement("div");
    screen.className = "bus-screen";
    this.screenEl = screen;

    const lights = document.createElement("div");
    lights.className = "bus-lights";
    for (let i = 0; i < 6; i += 1) {
      const lamp = document.createElement("span");
      lamp.className = "passing-lamp";
      lamp.style.animationDelay = `${-i * 0.9}s`;
      lights.appendChild(lamp);
    }
    screen.appendChild(lights);

    const center = document.createElement("div");
    center.className = "bus-center";

    // Subtle hand holding the phone silhouette.
    const handWrap = document.createElement("div");
    handWrap.className = "phone-hand-wrap";

    const phone = document.createElement("div");
    phone.className = "bus-phone is-lockscreen";
    this.phoneEl = phone;

    const notch = document.createElement("div");
    notch.className = "phone-notch";
    const statusTime = document.createElement("span");
    statusTime.textContent = formatClock(new Date());
    const statusBat = document.createElement("span");
    statusBat.textContent = "24%";
    notch.append(statusTime, statusBat);
    phone.appendChild(notch);

    const body = document.createElement("div");
    body.className = "phone-body";

    const lockView = document.createElement("div");
    lockView.className = "lock-view";

    const title = document.createElement("h1");
    title.className = "lock-title";
    title.textContent = "Remind Me Later";

    const pickBtn = document.createElement("button");
    pickBtn.type = "button";
    pickBtn.className = "btn-primary lock-start-btn";
    pickBtn.textContent = "Pick up your phone";
    pickBtn.addEventListener("click", () => this.startBusRide(lockView, body));

    lockView.append(title, pickBtn);
    body.appendChild(lockView);
    phone.appendChild(body);
    handWrap.appendChild(phone);
    center.appendChild(handWrap);
    screen.appendChild(center);

    // Bottom edge plain text links only (DESIGN.md §4 Start).
    const bottomLinks = document.createElement("nav");
    bottomLinks.className = "start-bottom-links";
    bottomLinks.setAttribute("aria-label", "Other modes and sound");

    const leftLinks = document.createElement("div");
    leftLinks.className = "start-mode-links";

    const heBtn = document.createElement("button");
    heBtn.type = "button";
    heBtn.className = "quiet-link";
    heBtn.textContent = "He Remembers";
    heBtn.addEventListener("click", () => {
      this.audio.unlock();
      this.onSelectMode("he_remembers");
    });

    const rushBtn = document.createElement("button");
    rushBtn.type = "button";
    rushBtn.className = "quiet-link";
    rushBtn.textContent = "Rush Hour";
    rushBtn.addEventListener("click", () => {
      this.audio.unlock();
      this.onSelectMode("rush_hour");
    });

    leftLinks.append(heBtn, rushBtn);

    const soundBtn = document.createElement("button");
    soundBtn.type = "button";
    soundBtn.className = "quiet-link";
    soundBtn.textContent = this.audio.isMuted() ? "Sound: off" : "Sound: on";
    soundBtn.addEventListener("click", () => {
      const muted = this.onToggleMute();
      soundBtn.textContent = muted ? "Sound: off" : "Sound: on";
    });
    this.soundLinkEl = soundBtn;

    bottomLinks.append(leftLinks, soundBtn);
    screen.appendChild(bottomLinks);
    this.root.appendChild(screen);
  }

  private startBusRide(lockView: HTMLElement, body: HTMLElement): void {
    if (this.started) return;
    this.started = true;
    this.audio.unlock();
    this.audio.startBusAmbience();
    if (this.soundLinkEl) {
      this.soundLinkEl.textContent = this.audio.isMuted() ? "Sound: off" : "Sound: on";
    }
    this.phoneEl?.classList.remove("is-lockscreen");
    this.phoneEl?.classList.add("is-active");
    lockView.remove();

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
    this.showReplyChips(["Ok, how many?", "On my way"]);

    this.schedule(() => {
      this.addMessage("SMS", `Recharge of ₹${this.scenario.rechargeAmount} successful.`, "sms");
    }, 2400);

    this.schedule(() => {
      this.addMessage("Bank", this.scenario.bankMessage, "bank");
    }, 5200);

    this.schedule(() => {
      this.addMessage("Kiran", this.scenario.friendMessage, "incoming");
    }, 9500);

    this.schedule(() => this.showNextPrompt(), 3600);
    this.schedule(() => this.triggerSnatch(), this.snatchDelayMs);
  }

  private addMessage(
    sender: string,
    text: string,
    kind: "incoming" | "outgoing" | "sms" | "bank",
  ): void {
    if (!this.feedEl) return;
    const msg = document.createElement("div");
    msg.className = `msg msg-${kind}`;

    const head = document.createElement("div");
    head.className = "msg-head";
    const who = document.createElement("span");
    who.textContent = sender;
    const when = document.createElement("span");
    when.textContent = formatClock(new Date());
    head.append(who, when);

    const body = document.createElement("div");
    body.textContent = text;

    msg.append(head, body);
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
    laterBtn.className = "btn-primary btn-later";
    laterBtn.textContent = "Remind me later";

    const setupBtn = document.createElement("button");
    setupBtn.type = "button";
    setupBtn.className = "btn-setup-small";
    setupBtn.textContent = "Set up";

    laterBtn.addEventListener("click", () => {
      const pressedAt = formatClock(new Date());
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
      setupBtn.textContent = `Saving… (${remaining}s)`;
      this.schedule(() => this.addMessage("Amma", "??", "incoming"), 1100);

      this.activeSetupTimer = window.setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
          if (this.activeSetupTimer !== null) {
            window.clearInterval(this.activeSetupTimer);
            this.activeSetupTimer = null;
          }
          const pressedAt = formatClock(new Date());
          this.prompts[def.key] = { setting: def.key, enabled: true, pressedAt };
          this.setup[def.key] = true;
          this.setupDoneCount += 1;
          if (this.promptSlotEl) this.promptSlotEl.innerHTML = "";
          // Only one setup fits into the bus ride so even careful players leave gaps.
          if (this.setupDoneCount >= 1) {
            for (const p of PROMPTS) {
              if (!this.prompts[p.key] && !this.setup[p.key]) {
                this.prompts[p.key] = { setting: p.key, enabled: false, pressedAt };
              }
            }
            this.schedule(() => this.triggerSnatch(), 1800);
          } else {
            this.schedule(() => this.showNextPrompt(), 1600);
          }
        } else {
          setupBtn.textContent = `Saving… (${remaining}s)`;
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

    const nowClock = formatClock(new Date());
    for (const p of PROMPTS) {
      if (!this.prompts[p.key] && !this.setup[p.key]) {
        this.prompts[p.key] = { setting: p.key, enabled: false, pressedAt: nowClock };
      }
    }

    this.audio.playSnatch();
    this.phoneEl?.classList.add("is-snatched");
    this.screenEl?.classList.add("is-jolted");

    window.setTimeout(() => {
      if (this.destroyed) return;
      this.onComplete({
        setup: { ...this.setup },
        prompts: { ...this.prompts },
        scenario: this.scenario,
      });
    }, 620);
  }
}
