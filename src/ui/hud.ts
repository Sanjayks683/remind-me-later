import type { ActionablePlaceId, MoveId, PlaceId, Run } from "../rules/types";
import { moveTargets, placeThreat, routeCut } from "../stage/cables";
import { icon, iconButton, iconMarkup, keycap, type IconName } from "./icons";

const PLACE_ICON: Record<ActionablePlaceId, IconName> = {
  tea_stall: "phone",
  sim_shop: "sim",
  bank: "bank",
  cyber_cafe: "email",
  home: "family",
  veg_cart: "leaf",
  helpline: "helpline",
};

/** Every marker is an instruction, so the map doubles as the to-do list. */
const PLACE_TODO: Record<Exclude<ActionablePlaceId, "veg_cart">, [todo: string, done: string]> = {
  tea_stall: ["Lock phone", "Phone locked"],
  sim_shop: ["Block SIM", "SIM blocked"],
  bank: ["Freeze bank", "Bank frozen"],
  cyber_cafe: ["Save email", "Email saved"],
  home: ["Warn Amma", "Amma warned"],
  helpline: ["Get money back", ""],
};

/** What each move would cost you. What to do about it comes from the rules, live. */
const MOVE_COST: Record<MoveId, string> = {
  read_messages: "Helps him reset your payment PIN",
  take_email: "Makes him faster at everything",
  take_chat: "Lets him pretend to be you",
  ask_family: "Amma would lose ₹6,000",
  reset_upi: "Lets him send your money",
  send_money: "You'd lose ₹12,000",
  shop_card: "You'd lose ₹8,000",
  go_dark: "The phone can't be locked while offline",
  come_online: "Codes will reach him again",
  move_sim: "Gets your codes on his own phone",
  guess_pin: "Would open the phone again",
};

const MOVE_ICON: Record<MoveId, IconName> = {
  read_messages: "message",
  take_email: "email",
  take_chat: "chat",
  ask_family: "family",
  reset_upi: "pin",
  send_money: "send",
  shop_card: "card",
  go_dark: "dark",
  come_online: "online",
  move_sim: "sim",
  guess_pin: "unlock",
};

const MOVE_IDEA: Record<MoveId, string> = {
  read_messages: "Read your messages",
  take_email: "Take your email",
  take_chat: "Take your chat",
  ask_family: "Ask Amma for money",
  reset_upi: "Reset your payment PIN",
  send_money: "Send himself money",
  shop_card: "Shop with your card",
  go_dark: "Go offline",
  come_online: "Come back online",
  move_sim: "Move your SIM",
  guess_pin: "Guess your PIN",
};

const MOVE_DOING: Record<MoveId, string> = {
  read_messages: "Reading your messages",
  take_email: "Taking your email",
  take_chat: "Taking your chat",
  ask_family: "Asking Amma for money",
  reset_upi: "Resetting your payment PIN",
  send_money: "Sending himself money",
  shop_card: "Shopping with your card",
  go_dark: "Going offline",
  come_online: "Coming back online",
  move_sim: "Moving your SIM",
  guess_pin: "Guessing your PIN",
};

export type ScreenPoint = { x: number; y: number; inside: boolean };

export type PromptView = {
  title: string;
  hint?: string;
  /** Replaces the hint while something is under way. */
  status?: string;
  action: string | null;
  seconds: number;
  progress: number;
  quick: { progress: number; known: boolean } | null;
} | null;

export type HudView = {
  dt: number;
  project: (id: PlaceId) => ScreenPoint | null;
  metres: (id: PlaceId) => number;
  near: PlaceId | null;
  lost: (id: PlaceId) => boolean;
  can: (id: ActionablePlaceId) => boolean;
  prompt: PromptView;
  promptAt: ScreenPoint | null;
  player: ScreenPoint | null;
  stamina: number;
  exhausted: boolean;
  /** What to do about his current move, worked out from the rules at this moment. */
  advice: string;
  /** Seconds left to report the last payment, or 0. */
  reportIn: number;
  /** The amount being reported at this moment, or 0. */
  reporting: number;
  busy: boolean;
  over: boolean;
  cornered: boolean;
};

type Marker = {
  root: HTMLElement;
  arrow: HTMLElement;
  ring: SVGCircleElement;
  text: HTMLElement;
  label: HTMLElement;
  glyph: HTMLElement;
  eye: HTMLElement;
  state: string;
};

const RING = 2 * Math.PI * 21;

function el(tag: string, className: string, parent?: HTMLElement): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  parent?.appendChild(node);
  return node;
}

export class Hud {
  readonly root: HTMLElement;
  private batteryFill: SVGRectElement;
  private batteryText: HTMLElement;
  private batteryNote: HTMLElement;
  private phone: HTMLElement;
  private money: HTMLElement;
  private moneyBox: HTMLElement;
  private shownMoney: number;
  private lastMoney: number;
  private mind: HTMLElement;
  private mindTitle: HTMLElement;
  private mindRows: HTMLElement;
  private mindKey = "";
  private mindFill: HTMLElement | null = null;
  private mindBars: Array<{ bar: HTMLElement; share: number }> = [];
  private markers = new Map<ActionablePlaceId, Marker>();
  private markerLayer: HTMLElement;
  private prompt: HTMLElement;
  private promptKey = "";
  private promptRing: SVGCircleElement | null = null;
  private quickRing: SVGCircleElement | null = null;
  private line: HTMLElement;
  private card: HTMLElement;
  private guessed: HTMLElement;
  private guessTimer = 0;
  private help: HTMLElement;
  private stamina: SVGSVGElement;
  private staminaArc: SVGCircleElement;

  constructor(
    run: Run,
    title: string,
    goal: string,
    places: ActionablePlaceId[],
    handlers: { onPause: () => void; onHold: (kind: "use" | "quick", down: boolean) => void },
  ) {
    this.root = el("div", "hud");
    this.shownMoney = run.money;
    this.lastMoney = run.money;

    this.markerLayer = el("div", "hud-markers", this.root);
    for (const id of places) this.markers.set(id, this.makeMarker(id));

    const top = el("header", "hud-top", this.root);
    this.phone = el("div", "hud-phone", top);
    this.phone.innerHTML = `<svg viewBox="0 0 30 50" width="30" height="50" aria-hidden="true"><rect x="1.5" y="1.5" width="27" height="47" rx="4.5" fill="#0b1b2a" stroke="#9fb3c2" stroke-width="1.6"/><path d="M11.5 4.6h7" stroke="#9fb3c2" stroke-width="1.6" stroke-linecap="round"/><clipPath id="cell"><rect x="4.6" y="8" width="20.8" height="37" rx="2"/></clipPath><rect x="4.6" y="8" width="20.8" height="37" rx="2" fill="#16324a"/><g clip-path="url(#cell)"><rect class="cell-fill" x="4.6" y="8" width="20.8" height="37"/></g></svg><div class="hud-phone-text"><strong></strong><span></span></div>`;
    this.batteryFill = this.phone.querySelector(".cell-fill") as SVGRectElement;
    this.batteryText = this.phone.querySelector("strong") as HTMLElement;
    this.batteryNote = this.phone.querySelector(".hud-phone-text span") as HTMLElement;

    this.moneyBox = el("div", "hud-money", top);
    this.moneyBox.innerHTML = `<strong></strong><span>in your account</span>`;
    this.money = this.moneyBox.querySelector("strong") as HTMLElement;

    const pause = iconButton("pause", "Pause", handlers.onPause);
    pause.classList.add("hud-pause");
    top.append(pause);

    this.mind = el("section", "hud-mind is-idle", this.root);
    this.mind.setAttribute("aria-label", "What the thief is thinking");
    const head = el("div", "hud-mind-head", this.mind);
    head.appendChild(icon("eye", 20));
    this.mindTitle = el("span", "", head);
    this.mindRows = el("div", "hud-mind-rows", this.mind);

    this.prompt = el("div", "hud-prompt is-hidden", this.root);
    const press = (down: boolean) => (e: PointerEvent) => {
      const row = (e.target as HTMLElement).closest(".prompt-main, .prompt-quick");
      if (down && !row) return;
      if (down) e.preventDefault();
      handlers.onHold(row?.classList.contains("prompt-quick") ? "quick" : "use", down);
    };
    this.prompt.addEventListener("pointerdown", press(true));
    for (const type of ["pointerup", "pointerleave", "pointercancel"] as const) this.prompt.addEventListener(type, press(false));

    const ns = "http://www.w3.org/2000/svg";
    this.stamina = document.createElementNS(ns, "svg");
    this.stamina.setAttribute("class", "hud-stamina");
    this.stamina.setAttribute("viewBox", "0 0 44 44");
    this.stamina.innerHTML = `<circle cx="22" cy="22" r="18" fill="none" stroke="rgba(11,27,42,.7)" stroke-width="5"/><circle class="arc" cx="22" cy="22" r="18" fill="none" stroke-width="3.4" stroke-linecap="round" transform="rotate(-90 22 22)" stroke-dasharray="113.1"/>`;
    this.staminaArc = this.stamina.querySelector(".arc") as SVGCircleElement;
    this.root.appendChild(this.stamina);

    this.guessed = el("p", "hud-guess is-gone", this.root);
    this.guessed.setAttribute("aria-live", "polite");
    this.line = el("p", "hud-line", this.root);
    this.line.setAttribute("aria-live", "polite");

    this.help = el("div", "hud-help", this.root);
    this.help.innerHTML = `<div class="hud-help-keys"><i></i>${keycap("W", 30)}<i></i>${keycap("A", 30)}${keycap("S", 30)}${keycap("D", 30)}</div><span>to run</span>${keycap("Shift", 30)}<span>to sprint, or click where you want to go</span>`;
    if (window.matchMedia?.("(pointer: coarse)").matches) {
      this.help.classList.add("is-touch");
      this.help.textContent = "Drag to move. Hold at a shop.";
    }
    this.root.classList.add("is-learning");

    this.card = el("div", "hud-card", this.root);
    const name = el("div", "hud-card-title", this.card);
    name.textContent = title;
    el("div", "hud-card-goal", this.card).textContent = goal;
  }

  hideCard(): void {
    this.card.classList.add("is-gone");
  }

  hideHelp(): void {
    this.help.classList.add("is-gone");
    this.root.classList.remove("is-learning");
  }

  /** Shows what his prediction just cost him or you. */
  guess(result: "hit" | "miss"): void {
    this.guessed.textContent = result === "hit" ? "He expected you there. He's 30% faster on this one." : "He didn't expect that. You gained 2 seconds.";
    this.guessed.className = `hud-guess is-${result}`;
    window.clearTimeout(this.guessTimer);
    this.guessTimer = window.setTimeout(() => this.guessed.classList.add("is-gone"), 3600);
  }

  say(text: string, tone: "normal" | "bad" | "good"): void {
    if (this.line.textContent === text && this.line.classList.contains(`is-${tone}`)) return;
    this.line.textContent = text;
    this.line.className = `hud-line is-${tone}`;
    this.line.animate?.([{ opacity: 0, transform: "translate(-50%, 8px)" }, { opacity: 1, transform: "translate(-50%, 0)" }], { duration: 180, easing: "ease-out" });
  }

  private makeMarker(id: ActionablePlaceId): Marker {
    const root = el("div", "marker", this.markerLayer);
    root.innerHTML = `<div class="marker-arrow"><svg viewBox="0 0 16 12" width="16" height="12" aria-hidden="true"><path d="M8 0 15.5 12H.5Z"/></svg></div><div class="marker-disc"><svg viewBox="0 0 48 48" width="48" height="48" aria-hidden="true"><circle class="marker-back" cx="24" cy="24" r="21"/><circle class="marker-ring" cx="24" cy="24" r="21" transform="rotate(-90 24 24)" stroke-dasharray="${RING}" stroke-dashoffset="${RING}"/></svg><span class="marker-glyph">${iconMarkup(PLACE_ICON[id], 24)}</span></div><div class="marker-text"><span class="marker-name"></span></div><div class="marker-eye"><svg viewBox="0 0 48 30" width="48" height="30" aria-hidden="true"><path class="eye-white" d="M2 15S10 2 24 2s22 13 22 13-8 13-22 13S2 15 2 15Z"/><circle class="eye-iris" cx="24" cy="15" r="6.6"/></svg></div>`;
    return {
      root,
      arrow: root.querySelector(".marker-arrow")!,
      ring: root.querySelector(".marker-ring")!,
      text: root.querySelector(".marker-name")!,
      label: root.querySelector(".marker-text")!,
      glyph: root.querySelector(".marker-glyph")!,
      eye: root.querySelector(".marker-eye")!,
      state: "",
    };
  }

  private updateMarkers(run: Run, view: HudView): void {
    const { project, metres, near, lost, can } = view;
    const w = this.root.clientWidth;
    const h = this.root.clientHeight;
    // Once he commits, only the place he's really attacking stays lit.
    const threat: Partial<Record<PlaceId, number>> =
      run.thiefPhase === "telegraph" ? placeThreat(run) : run.thiefPhase === "acting" && run.activeMove ? Object.fromEntries(moveTargets(run.activeMove).map((id) => [id, 1])) : {};
    const compact = w < 720;
    const short = h < 520;
    // While the first tip is up, markers wait below it.
    const learning = this.root.classList.contains("is-learning");
    const top = short ? (learning ? 186 : compact ? 172 : 118) : compact ? (learning ? 244 : 172) : 104;
    const side = compact ? 36 : 58;
    const bottom = short ? 96 : compact ? 300 : 152;
    const panel = { right: compact ? 262 : 400, top: h - (short ? 190 : compact ? 282 : 292) };

    // The place you're standing at has its own prompt, so it doesn't need a marker as well.
    const onDone = (id: PlaceId) => routeCut(run, id);
    for (const [id, m] of this.markers) {
      const p = can(id) ? project(id) : null;
      if (!p || (near === id && !onDone(id))) {
        m.root.style.display = "none";
        continue;
      }
      m.root.style.display = "";
      const heat = threat[id] ?? 0;
      const watched = run.ownerPrediction === id && run.thiefPhase !== "idle" && !run.activePredictionResolved;
      const safe = routeCut(run, id);
      const gone = lost(id);
      const onScreen = p.inside && p.x > 34 && p.x < w - side && p.y > (compact ? 150 : short ? 96 : 78) && p.y < h - 40;

      let x = p.x - 14;
      let y = p.y;
      if (!onScreen) {
        const cx = w / 2;
        const cy = h / 2;
        const dx = p.x - cx || 0.001;
        const dy = p.y - cy || 0.001;
        const sx = (dx > 0 ? w - side - cx : cx - side) / Math.abs(dx);
        const sy = (dy > 0 ? h - bottom - cy : cy - top) / Math.abs(dy);
        const s = Math.min(sx, sy);
        x = cx + dx * s;
        y = cy + dy * s;
        m.arrow.style.transform = `rotate(${Math.atan2(dy, dx) + Math.PI / 2}rad) translateY(-33px)`;
      }
      if (!onScreen && y > panel.top && x < panel.right) {
        // Leave the thief's panel readable.
        if (p.x < side) y = panel.top;
        else x = panel.right;
      }
      m.root.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      const state = [onScreen ? "on" : "off", safe ? "safe" : gone ? "lost" : "open", heat > 0.02 ? "hot" : "", watched ? "watched" : "", near === id ? "near" : ""].join(" ");
      if (state !== m.state) {
        m.state = state;
        m.root.className = `marker ${state.split(" ").filter(Boolean).map((c) => `is-${c}`).join(" ")}`;
        m.glyph.innerHTML = iconMarkup(safe ? "tick" : PLACE_ICON[id], 24);
      }
      m.ring.style.strokeDashoffset = `${RING * (1 - Math.min(1, heat))}`;
      const todo = id === "veg_cart" ? `Get ${run.item}` : PLACE_TODO[id][safe ? 1 : 0];
      const where = id === "helpline" ? ` ${view.reportIn}s left` : compact || short ? "" : ` ${Math.round(metres(id))}m`;
      const name = watched ? "He expects you here" : safe || (onScreen && id !== "helpline") ? todo : todo + where;
      if (m.text.textContent !== name) m.text.textContent = name;
    }

    // Markers that share an edge slide apart instead of covering each other.
    const offs = [...this.markers.values()].filter((m) => m.root.style.display !== "none" && m.state.startsWith("off"));
    const placed: Array<{ x: number; y: number }> = [];
    for (const m of offs) {
      const match = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(m.root.style.transform);
      if (!match) continue;
      let x = Number(match[1]);
      let y = Number(match[2]);
      for (let k = 0; k < 6; k += 1) {
        const clash = placed.find((q) => Math.abs(q.x - x) < 84 && Math.abs(q.y - y) < 76);
        if (!clash) break;
        if (x <= side + 1 && clash.y + 78 > panel.top) {
          y = clash.y;
          x = clash.x + 142;
        } else if (x <= side + 1 || x >= w - side - 1) y = clash.y + (y >= clash.y ? 78 : -78);
        else x = clash.x + (x >= clash.x ? 88 : -88);
      }
      placed.push({ x, y });
      const half = m.label.offsetWidth / 2 + 6;
      const nudge = Math.max(half - x, 0) - Math.max(x + half - w, 0);
      m.label.style.marginLeft = `${nudge.toFixed(0)}px`;
      m.root.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }
  }

  private updateMind(run: Run, view: HudView): void {
    const { dt } = view;
    this.mind.classList.toggle("is-over", view.over);
    if (view.over) return;
    const phase = run.thiefPhase;
    const key = phase === "telegraph" ? `t${JSON.stringify(run.moveProbabilities)}` : phase === "acting" ? `a${run.activeMove}` : view.cornered ? `cornered${run.battery <= 0}` : "idle";
    if (key !== this.mindKey) {
      this.mindKey = key;
      this.mindBars = [];
      this.mindFill = null;
      if (phase === "telegraph") {
        this.mind.className = "hud-mind is-choosing";
        this.mindTitle.textContent = "What he might do next";
        this.mindRows.innerHTML = "";
        const ranked = (Object.entries(run.moveProbabilities) as Array<[MoveId, number]>).sort((a, b) => b[1] - a[1]).slice(0, 3);
        for (const [move, p] of ranked) {
          const row = el("div", "mind-row", this.mindRows);
          row.innerHTML = `${iconMarkup(MOVE_ICON[move], 22)}<span class="mind-name"></span><span class="mind-value">${Math.round(p * 100)}%</span><span class="mind-track"><i></i></span>`;
          row.querySelector(".mind-name")!.textContent = MOVE_IDEA[move];
          this.mindBars.push({ bar: row.querySelector("i") as HTMLElement, share: p });
        }
      } else if (phase === "acting" && run.activeMove) {
        this.mind.className = "hud-mind is-acting";
        this.mindTitle.textContent = "What he's doing now";
        this.mindRows.innerHTML = `<div class="mind-row is-live">${iconMarkup(MOVE_ICON[run.activeMove], 24)}<span class="mind-name"></span><span class="mind-value"></span><span class="mind-track"><i></i></span></div><p class="mind-cost"></p><p class="mind-answer">${iconMarkup("arrow", 18)}<span></span></p>`;
        this.mindRows.querySelector(".mind-name")!.textContent = MOVE_DOING[run.activeMove];
        this.mindFill = this.mindRows.querySelector("i");
        this.mindRows.querySelector(".mind-cost")!.textContent = MOVE_COST[run.activeMove];
      } else {
        this.mind.className = "hud-mind is-looking";
        this.mindTitle.textContent = view.cornered ? (run.battery <= 0 ? "Your phone has died" : "He's out of moves") : "Looking through your phone";
        this.mindRows.innerHTML = view.cornered
          ? `<p class="mind-answer">${iconMarkup("arrow", 18)}<span></span></p>`
          : '<div class="mind-dots"><i></i><i></i><i></i></div>';
      }
    }
    const answer = this.mindRows.querySelector(".mind-answer span");
    const report = view.reporting > 0 ? `Reporting ₹${view.reporting.toLocaleString("en-IN")}, keep holding` : view.reportIn > 0 ? `Get your money back at 1930: ${view.reportIn}s left` : "";
    const advice = phase === "acting" ? view.advice : view.cornered ? report : "";
    if (answer && answer.textContent !== advice) answer.textContent = advice;
    for (const b of this.mindBars) {
      const now = Number(b.bar.dataset.w ?? 0);
      const next = now + (b.share - now) * (1 - Math.exp(-6 * dt));
      b.bar.dataset.w = String(next);
      b.bar.style.transform = `scaleX(${next.toFixed(3)})`;
    }
    if (this.mindFill && run.activeMoveTotal > 0) {
      const p = 1 - run.activeMoveRemaining / run.activeMoveTotal;
      this.mindFill.style.transform = `scaleX(${Math.max(0, Math.min(1, p)).toFixed(3)})`;
      const left = `${Math.max(0, run.activeMoveRemaining).toFixed(1)}s`;
      const value = this.mindRows.querySelector(".mind-value")!;
      if (value.textContent !== left) value.textContent = left;
    }
  }

  private setText(selector: string, text: string): void {
    const node = this.prompt.querySelector(selector);
    if (node && node.textContent !== text) node.textContent = text;
  }

  private updatePrompt(view: PromptView, at: ScreenPoint | null): void {
    if (!view || !at) {
      if (this.promptKey !== "") {
        this.promptKey = "";
        this.prompt.classList.add("is-hidden");
      }
      return;
    }
    // Only a change of shape rebuilds it. Words change in place, so a finger or mouse press is never cut off.
    const key = `${view.action ? "act" : "note"}|${view.quick ? "code" : ""}`;
    if (key !== this.promptKey) {
      this.promptKey = key;
      const hold = (cap: string, cls: string) =>
        `<span class="hold ${cls}"><svg viewBox="0 0 56 56" width="52" height="52" aria-hidden="true"><circle cx="28" cy="28" r="24" class="hold-track"/><circle cx="28" cy="28" r="24" class="hold-arc" transform="rotate(-90 28 28)" stroke-dasharray="150.8" stroke-dashoffset="150.8"/></svg>${keycap(cap, 27)}</span>`;
      this.prompt.innerHTML = `<div class="prompt-main">${view.action ? hold("E", "is-main") : ""}<span class="prompt-copy"><b></b><small></small></span></div>${view.quick ? `<div class="prompt-quick">${hold("Q", "is-quick")}<span class="prompt-copy"><b>Send a code to my number</b><small></small></span></div>` : ""}`;
      this.promptRing = this.prompt.querySelector(".is-main .hold-arc");
      this.quickRing = this.prompt.querySelector(".is-quick .hold-arc");
      this.prompt.classList.remove("is-hidden");
    }
    this.setText(".prompt-main b", view.action ?? view.title);
    this.setText(".prompt-main small", view.action ? view.status ?? `${view.hint ?? view.title}, hold ${view.seconds}s` : "");
    if (view.quick) {
      this.setText(".prompt-quick small", view.quick.known ? "It goes to him, not you" : "Quicker, hold 1s");
      this.prompt.querySelector(".prompt-quick")!.classList.toggle("is-known", view.quick.known);
    }
    if (this.promptRing) this.promptRing.style.strokeDashoffset = `${150.8 * (1 - Math.min(1, view.progress))}`;
    if (this.quickRing && view.quick) this.quickRing.style.strokeDashoffset = `${150.8 * (1 - Math.min(1, view.quick.progress))}`;
    const w = this.root.clientWidth;
    const h = this.root.clientHeight;
    const tall = this.prompt.offsetHeight;
    const half = this.prompt.offsetWidth / 2 + 12;
    const short = h < 520;
    const narrow = w < 720 && !short;
    // Beside the thief's panel on a sideways phone; above it on an upright one.
    const left = short ? this.mind.offsetWidth + 26 + half : half;
    const x = Math.max(left, Math.min(w - half, at.x));
    const floor = h - (short ? 108 : narrow ? this.mind.offsetHeight + 34 : 92);
    const below = at.y;
    const y = short ? Math.max(66, Math.min(floor - tall, below)) : below + tall <= floor ? below : Math.max(118, below - 122 - tall);
    this.prompt.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translateX(-50%)`;
  }

  update(run: Run, view: HudView): void {
    const level = Math.max(0, Math.min(1, run.battery / 24));
    this.batteryFill.setAttribute("y", (8 + 37 * (1 - level)).toFixed(2));
    const pct = `${Math.max(0, Math.ceil(run.battery))}%`;
    if (this.batteryText.textContent !== pct) this.batteryText.textContent = pct;
    const note = run.online ? "until he's out of time" : "he's offline for now";
    if (this.batteryNote.textContent !== note) this.batteryNote.textContent = note;
    this.phone.classList.toggle("is-low", run.battery < 6);
    this.phone.classList.toggle("is-offline", !run.online);

    if (run.money !== this.lastMoney) {
      const diff = run.money - this.lastMoney;
      this.lastMoney = run.money;
      const chip = el("span", `money-delta ${diff < 0 ? "is-loss" : "is-gain"}`, this.moneyBox);
      chip.textContent = `${diff < 0 ? "−" : "+"}₹${Math.abs(diff).toLocaleString("en-IN")}`;
      window.setTimeout(() => chip.remove(), 1900);
    }
    this.shownMoney += (run.money - this.shownMoney) * (1 - Math.exp(-7 * view.dt));
    if (Math.abs(run.money - this.shownMoney) < 20) this.shownMoney = run.money;
    const text = `₹${Math.round(this.shownMoney).toLocaleString("en-IN")}`;
    if (this.money.textContent !== text) this.money.textContent = text;


    this.root.classList.toggle("is-busy", view.busy);
    this.root.classList.toggle("has-prompt", view.prompt !== null);
    this.updateMind(run, view);
    this.updateMarkers(run, view);
    this.updatePrompt(view.prompt, view.promptAt);

    const showStamina = view.stamina < 0.985 && view.player;
    this.stamina.style.opacity = showStamina ? "1" : "0";
    if (view.player) {
      this.stamina.style.transform = `translate(${(view.player.x + 26).toFixed(1)}px, ${(view.player.y - 52).toFixed(1)}px)`;
      this.staminaArc.style.strokeDashoffset = `${113.1 * (1 - view.stamina)}`;
      this.staminaArc.style.stroke = view.exhausted ? "#f0563a" : "#f2b705";
    }
  }
}
