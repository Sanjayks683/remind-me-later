import type { BusScenario, ModeId, PromptDecision, SettingKey, Setup } from "../rules/types";
import type { GameAudio } from "../sound/audio";
import { BusWindow } from "../stage/busWindow";
import { icon, iconMarkup, modeButton, quietButton, setQuiet, signButton, type IconName } from "../ui/icons";
import { busTime } from "../ui/storyClock";

export type BusOutcome = {
  setup: Setup;
  prompts: Partial<Record<SettingKey, PromptDecision>>;
  scenario: BusScenario;
};

type PromptDef = { key: SettingKey; glyph: IconName; title: string; body: string };

const PROMPTS: PromptDef[] = [
  {
    key: "theftProtection",
    glyph: "shield",
    title: "Protect this phone if it's stolen?",
    body: "Lets you lock it from any other phone, and hides messages on the lock screen.",
  },
  {
    key: "simPin",
    glyph: "sim",
    title: "Set a SIM PIN?",
    body: "Stops anyone using your SIM in another phone.",
  },
  {
    key: "paperCodes",
    glyph: "paper",
    title: "Save backup codes on paper?",
    body: "Gets your email back if you lose this phone.",
  },
];

export type BusOptions = {
  scenario: BusScenario;
  audio: GameAudio;
  setup: Setup;
  seed: number;
  night: number;
  nightsWon: number;
  streak: number;
  bestToday: number;
  onStart: () => void;
  onComplete: (outcome: BusOutcome) => void;
  onSelectMode: (mode: ModeId) => void;
  onStartOver: () => void;
  onToggleMute: () => boolean;
};

export class BusScene {
  private scenario: BusScenario;
  private setup: Setup;
  private prompts: Partial<Record<SettingKey, PromptDecision>> = {};
  private window: BusWindow;
  private screen: HTMLElement;
  private phone: HTMLElement;
  private body: HTMLElement;
  private clock: HTMLElement;
  private feed: HTMLElement | null = null;
  private replies: HTMLElement | null = null;
  private sheet: HTMLElement | null = null;
  private started = false;
  /** Story time. It stands still while the tab is hidden, and so does everything scheduled on it. */
  private elapsed = 0;
  private lastTick = 0;
  private ticker = 0;
  private queue: Array<{ at: number; run: () => void }> = [];
  private asked: { key: SettingKey; at: string } | null = null;
  private still: boolean;
  private snatched = false;
  private destroyed = false;
  private saving = false;
  private nextPrompt = 0;
  private pointer = { x: 0, y: 0 };

  constructor(
    private root: HTMLElement,
    private options: BusOptions,
  ) {
    this.scenario = options.scenario;
    this.setup = { ...options.setup };
    this.still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

    this.root.innerHTML = "";
    this.screen = document.createElement("main");
    this.screen.className = "bus";
    this.window = new BusWindow(this.still);
    this.screen.appendChild(this.window.canvas);

    const copy = document.createElement("div");
    copy.className = "start-copy";
    copy.innerHTML = `<h1>Remind<br>Me Later</h1><p>A game about the button you press every day.</p>`;
    const begin = signButton("Pick up your phone", "phone", () => this.start());
    copy.appendChild(begin);

    const menu = document.createElement("nav");
    menu.className = "start-menu";
    menu.setAttribute("aria-label", "Other ways to play");
    const pick = (mode: ModeId) => () => {
      options.audio.unlock();
      options.audio.playTap();
      options.onSelectMode(mode);
    };
    menu.append(modeButton("He Remembers", options.streak > 0 ? `${options.streak} night${options.streak > 1 ? "s" : ""} in a row` : "The thief learns your routes", "eye", pick("he_remembers")), modeButton("Rush Hour", options.bestToday > 0 ? `Best today ₹${options.bestToday.toLocaleString("en-IN")}` : "Every shop has moved", "rush", pick("rush_hour")));
    const sound = quietButton(options.audio.isMuted() ? "Sound off" : "Sound on", options.audio.isMuted() ? "mute" : "sound", (b) => {
      const muted = options.onToggleMute();
      setQuiet(b, muted ? "Sound off" : "Sound on", muted ? "mute" : "sound");
    });
    menu.append(sound);
    if (options.night > 1) {
      const note = document.createElement("p");
      note.className = "start-night";
      note.textContent = `Next is night ${options.night}. You've won ${options.nightsWon} so far.`;
      copy.appendChild(note);
      menu.append(quietButton("Start again from night 1", "restart", () => options.onStartOver()));
    }
    copy.appendChild(menu);
    this.screen.appendChild(copy);

    const rig = document.createElement("div");
    rig.className = "phone-rig";
    this.phone = document.createElement("div");
    this.phone.className = "phone";
    this.phone.innerHTML = `<div class="phone-glass"><div class="phone-status"><span class="phone-clock"></span><i class="phone-camera"></i><span class="phone-icons">${iconMarkup("online", 18)}${iconMarkup("battery", 20)}<b>24%</b></span></div><div class="phone-body"></div><i class="phone-glare"></i></div>`;
    this.clock = this.phone.querySelector(".phone-clock")!;
    this.body = this.phone.querySelector(".phone-body")!;
    this.clock.textContent = busTime(0);
    this.body.innerHTML = `<div class="lock"><div class="lock-time">8:45</div><div class="lock-date">Tuesday 22 December</div><div class="lock-note">${iconMarkup("shield", 24)}<span><b>Finish protecting your phone</b><small>Reminded 41 times</small></span></div></div>`;
    rig.appendChild(this.phone);
    this.screen.appendChild(rig);
    this.root.appendChild(this.screen);
    this.screen.addEventListener("pointermove", this.onPointer);
    this.tilt();
  }

  private onPointer = (e: PointerEvent) => {
    this.pointer.x = e.clientX / window.innerWidth - 0.5;
    this.pointer.y = e.clientY / window.innerHeight - 0.5;
    this.tilt();
  };

  private tilt(): void {
    if (this.still) return;
    const settle = this.started ? 0.45 : 1;
    this.phone.style.setProperty("--ry", `${((this.started ? 0 : -13) + this.pointer.x * 12 * settle).toFixed(2)}deg`);
    this.phone.style.setProperty("--rx", `${((this.started ? 0 : 4) - this.pointer.y * 9 * settle).toFixed(2)}deg`);
  }

  public destroy(): void {
    this.destroyed = true;
    this.stopClock();
    this.screen.removeEventListener("pointermove", this.onPointer);
    this.window.dispose();
    this.options.audio.stopBusAmbience();
  }

  public updateScenario(scenario: BusScenario): void {
    if (!this.started) this.scenario = scenario;
  }

  private stopClock(): void {
    window.clearInterval(this.ticker);
    this.queue = [];
  }

  private after(ms: number, run: () => void): void {
    this.queue.push({ at: this.elapsed + ms, run });
  }

  private tick = (): void => {
    const now = performance.now();
    const step = now - this.lastTick;
    this.lastTick = now;
    if (document.hidden || this.destroyed || this.snatched) return;
    this.elapsed += Math.min(step, 250);
    const due = this.queue.filter((q) => q.at <= this.elapsed);
    this.queue = this.queue.filter((q) => q.at > this.elapsed);
    for (const q of due) if (!this.destroyed && !this.snatched) q.run();
    const shown = this.now();
    if (this.clock.textContent !== shown) this.clock.textContent = shown;
  };

  private now(): string {
    return busTime(this.elapsed / 1000);
  }

  private start(): void {
    if (this.started) return;
    this.started = true;
    this.lastTick = performance.now();
    this.ticker = window.setInterval(this.tick, 100);
    // The menu is out of sight now, so the keyboard shouldn't be able to reach it either.
    this.screen.querySelector<HTMLElement>(".start-copy")!.inert = true;
    const { audio } = this.options;
    audio.unlock();
    audio.playTap();
    audio.startBusAmbience();
    this.options.onStart();
    this.screen.classList.add("is-riding");
    this.tilt();

    this.body.innerHTML = `<div class="chat-head"><i class="face">A</i><span><b>Amma</b><small>online</small></span></div><div class="pinned" hidden></div>`;
    this.feed = document.createElement("div");
    this.feed.className = "chat-feed";
    this.replies = document.createElement("div");
    this.replies.className = "chat-replies";
    this.sheet = document.createElement("div");
    this.sheet.className = "sheet-slot";
    this.body.append(this.feed, this.replies, this.sheet);

    this.bubble(this.scenario.ammaMessage, "in");
    this.offer(["Ok, how many?", "On my way"]);
    this.after(1500, () => this.pin("sim", `Recharge of ₹${this.scenario.rechargeAmount} successful`));
    this.after(3900, () => this.prompt());
    this.after(6400, () => this.banner("bank", "Bank", this.scenario.bankMessage));
    this.after(10500, () => this.banner("chat", "Kiran", this.scenario.friendMessage));
    this.after(13000, () => {
      this.bubble("How far are you?", "in");
      this.offer(["Almost there", "10 min"]);
    });
    this.after(18000 + (Math.abs(this.options.seed) % 6000), () => this.snatch());
  }

  private bubble(text: string, side: "in" | "out"): void {
    if (!this.feed) return;
    const b = document.createElement("div");
    b.className = `bubble is-${side}`;
    const words = document.createElement("span");
    words.textContent = text;
    const at = document.createElement("small");
    at.textContent = this.now().replace(/ [AP]M/, "");
    b.append(words, at);
    this.feed.appendChild(b);
    this.feed.scrollTop = this.feed.scrollHeight;
    if (side === "in") this.options.audio.playMessage();
  }

  /** Stays in view for the whole ride, because the SIM shop will ask about it. */
  private pin(glyph: IconName, text: string): void {
    const slot = this.body.querySelector<HTMLElement>(".pinned");
    if (!slot) return;
    slot.hidden = false;
    slot.append(icon(glyph, 20), text);
    this.options.audio.playMessage();
  }

  private banner(glyph: IconName, from: string, text: string): void {
    if (!this.feed) return;
    const b = document.createElement("div");
    b.className = "banner";
    b.append(icon(glyph, 22));
    const copy = document.createElement("span");
    const who = document.createElement("b");
    who.textContent = from;
    const what = document.createElement("small");
    what.textContent = text;
    copy.append(who, what);
    b.append(copy);
    this.feed.appendChild(b);
    this.feed.scrollTop = this.feed.scrollHeight;
    this.options.audio.playMessage();
  }

  private offer(choices: string[]): void {
    if (!this.replies) return;
    this.replies.innerHTML = "";
    for (const label of choices) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "reply";
      b.innerHTML = `<span></span>${iconMarkup("send", 18)}`;
      b.querySelector("span")!.textContent = label;
      b.addEventListener("click", () => {
        this.options.audio.playTap();
        this.bubble(label, "out");
        if (this.replies) this.replies.innerHTML = "";
      });
      this.replies.appendChild(b);
    }
  }

  private prompt(): void {
    if (!this.sheet) return;
    while (this.nextPrompt < PROMPTS.length && this.setup[PROMPTS[this.nextPrompt].key]) this.nextPrompt += 1;
    if (this.nextPrompt >= PROMPTS.length) {
      // Nothing more to decide, so don't leave the player waiting.
      this.after(1200, () => this.snatch());
      return;
    }
    const def = PROMPTS[this.nextPrompt];
    this.nextPrompt += 1;
    this.asked = { key: def.key, at: this.now() };

    this.sheet.innerHTML = "";
    const box = document.createElement("div");
    box.className = "sheet";
    box.innerHTML = `<div class="sheet-head">${iconMarkup(def.glyph, 30)}<b></b></div><p></p>`;
    box.querySelector("b")!.textContent = def.title;
    box.querySelector("p")!.textContent = `${def.body} There's time to set up one thing before your stop.`;

    const later = document.createElement("button");
    later.type = "button";
    later.className = "sheet-later";
    later.textContent = "Remind me later";
    const setup = document.createElement("button");
    setup.type = "button";
    setup.className = "sheet-setup";
    setup.innerHTML = `<span>Set up</span><i></i>`;

    later.addEventListener("click", () => {
      this.options.audio.playTap();
      this.prompts[def.key] = { setting: def.key, status: "later", at: this.now() };
      this.asked = null;
      this.close();
      this.after(1700, () => this.prompt());
    });
    setup.addEventListener("click", () => {
      if (this.saving) return;
      this.saving = true;
      later.disabled = true;
      setup.disabled = true;
      setup.classList.add("is-saving");
      setup.querySelector("span")!.textContent = "Setting up…";
      this.after(1300, () => this.bubble("??", "in"));
      this.after(3000, () => {
        this.saving = false;
        this.asked = null;
        this.prompts[def.key] = { setting: def.key, status: "enabled", at: this.now() };
        this.setup[def.key] = true;
        setup.querySelector("span")!.textContent = "Done";
        this.options.audio.playBuildingSecured();
        this.after(600, () => this.close());
        // One setting is all a bus ride leaves time for.
        this.after(2100, () => this.snatch());
      });
    });
    box.append(later, setup);
    this.sheet.appendChild(box);
  }

  private close(): void {
    const box = this.sheet?.firstElementChild;
    if (!box) return;
    box.classList.add("is-leaving");
    window.setTimeout(() => box.remove(), 170);
  }

  private snatch(): void {
    if (this.snatched || this.destroyed) return;
    this.snatched = true;
    this.stopClock();
    // A prompt still on screen was seen but never answered. The rest were never asked at all.
    if (this.asked) this.prompts[this.asked.key] = { setting: this.asked.key, status: "unanswered", at: this.asked.at };
    this.options.audio.playSnatch();
    this.window.brake();
    this.screen.classList.add("is-snatched");
    window.setTimeout(() => {
      if (this.destroyed) return;
      this.options.onComplete({ setup: { ...this.setup }, prompts: { ...this.prompts }, scenario: this.scenario });
    }, 1150);
  }
}
