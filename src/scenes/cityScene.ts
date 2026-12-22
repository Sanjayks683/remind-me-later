import { computeTileSize, createCamera, getCameraOffset, stepCamera, type Camera } from "../city/camera";
import { buildCityMap, findNearbyPlace, type CityMap } from "../city/map";
import { createPlayer, stepPlayer, type PlayerState } from "../city/movement";
import { findPath } from "../city/pathing";
import { createProps, resolveWalls, stepProps, type PropBody } from "../city/physics";
import { createAlleyDog, createVehicles, getSignal, stepTrafficAndDog, type AlleyDog, type Vehicle } from "../city/traffic";
import { isPlaceLost, renderCityScene } from "../draw/cityRenderer";
import { adviceFor, hasJob, paymentBeingReported, recoverablePayment, secondsToReport, shopShut } from "../rules/advice";
import { beginHold, beginTelegraph, cancelHold, performPlaceAction, stepRun, triggerCodeTrap } from "../rules/engine";
import { getLegalMoves } from "../rules/moves";
import { judgeRun } from "../rules/outcome";
import { getPlaceById, type PlaceDef } from "../rules/places";
import { MAX_REMOTE_LOCKS, type ActionablePlaceId, type MoveId, type PlaceId, type Run, type Setup } from "../rules/types";
import type { GameAudio } from "../sound/audio";
import { getStage } from "../stage/shared";
import type { Packet, Stage } from "../stage/stage";
import { moveTargets } from "../stage/cables";
import type { ThiefClient } from "../thief/client";
import { Hud, type PromptView, type ScreenPoint } from "../ui/hud";
import { icon } from "../ui/icons";
import { createPauseOverlay } from "./pauseOverlay";

export type CitySceneCallbacks = {
  /** The result is settled, while the last moment is still playing. */
  onDecided: (run: Run) => void;
  onRunEnded: (run: Run, backdrop: HTMLCanvasElement) => void;
  onRestartNight: () => void;
  onBackToBus: () => void;
  onToggleMute: () => boolean;
};

const LOUD_MOVES: MoveId[] = ["send_money", "shop_card", "ask_family", "take_email", "take_chat", "move_sim", "reset_upi"];
const END_BEAT_SECONDS = 2.8;

export class CityScene {
  private shell: HTMLElement;
  private canvas: HTMLCanvasElement;
  private stage: Stage | null;
  private flat: { ctx: CanvasRenderingContext2D; camera: Camera } | null = null;
  private hud: Hud;
  private map: CityMap;
  private player: PlayerState;
  private vehicles: Vehicle[];
  private props: PropBody[];
  private dog: AlleyDog = createAlleyDog();
  private reducedMotion: boolean;

  private keys = new Set<string>();
  private drag: { id: number; x: number; y: number; dx: number; dy: number; sprint: boolean } | null = null;
  private dragRing: HTMLElement;
  private dragKnob: HTMLElement;
  private useButton: HTMLButtonElement;
  private quickButton: HTMLButtonElement;
  private pauseEl: HTMLElement | null = null;

  private raf: number | null = null;
  private last = 0;
  private clock = 0;
  private destroyed = false;
  private paused = false;
  private waiting = false;
  private introLength: number;
  private intro: number;
  private ending: number | null = null;
  private holding: "use" | "quick" | null = null;
  private holdPlace: ActionablePlaceId | null = null;
  private held = 0;
  private wrongQueue = false;
  private stuck = { x: 0, y: 0, time: 0 };
  private nextPrefetch = 0;
  private packets: Packet[] = [];
  private lostAt: Partial<Record<PlaceId, number>> = {};
  private lineTimer = 7;
  private lastStep = 0;
  private walked = 0;
  private trapKnown = false;
  private counterFocus: number | null = null;

  constructor(
    private root: HTMLElement,
    private run: Run,
    private setup: Setup,
    private pastRoutes: ActionablePlaceId[][],
    private thief: ThiefClient,
    private audio: GameAudio,
    private callbacks: CitySceneCallbacks,
  ) {
    this.reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const rush = run.mode === "rush_hour";
    this.map = buildCityMap(run.mode, run.seed, run.rushEvent);
    const start = this.map.places.find((p) => p.id === "bus_stop") ?? this.map.places[0];
    this.player = createPlayer(start.doorX + 0.5, start.doorY + 0.5);
    this.vehicles = createVehicles(this.map, run.seed, rush);
    this.props = createProps(this.map, rush ? run.seed : 1);
    // Nights that introduce something new give time to read it. Any key or click moves on.
    const teaches = run.mode !== "seven_nights" || run.night <= 4;
    this.introLength = teaches ? 3.4 : 1.6;
    this.intro = this.introLength;

    this.root.innerHTML = "";
    this.shell = document.createElement("div");
    this.shell.className = "city-shell";
    this.root.appendChild(this.shell);

    this.stage = getStage();
    if (this.stage) {
      this.stage.load(rush ? `rush-${run.seed}` : "story", this.map, rush ? run.seed : 1, this.vehicles, this.props);
      this.stage.begin(this.player);
      this.canvas = this.stage.canvas;
    } else {
      // Browsers without WebGL 2 still get the whole game, drawn flat.
      this.canvas = document.createElement("canvas");
      this.canvas.className = "city-canvas";
      const ctx = this.canvas.getContext("2d");
      if (!ctx) throw new Error("This browser can't draw the city");
      this.flat = { ctx, camera: createCamera(this.player.x, this.player.y, computeTileSize(window.innerWidth)) };
    }
    this.shell.appendChild(this.canvas);

    const title = run.mode === "seven_nights" ? `Night ${run.night}` : run.mode === "he_remembers" ? "He Remembers" : "Rush Hour";
    const goal =
      run.mode === "he_remembers"
        ? this.habit()
        : run.mode === "rush_hour"
          ? "Every shop has moved. Same city for everyone today."
          : run.night === 1
            ? "Cut him off before your phone's battery dies."
            : run.night === 2
              ? "He watched last night. The eye shows where he expects you."
              : run.night === 3
                ? "He can go offline now. A lock will wait for him."
                : run.night === 4
                  ? "Lock the phone and he may move your SIM."
                  : "He's getting faster.";
    const ids = this.map.places.filter((p) => p.id !== "bus_stop").map((p) => p.id as ActionablePlaceId);
    this.hud = new Hud(run, title, goal, ids, {
      onPause: () => this.togglePause(),
      onHold: (kind, down) => {
        if (down) this.startHold(kind);
        else {
          this.stopHold("use");
          this.stopHold("quick");
        }
      },
    });
    this.shell.appendChild(this.hud.root);

    this.dragRing = document.createElement("div");
    this.dragRing.className = "drag-ring is-hidden";
    this.dragKnob = document.createElement("div");
    this.dragKnob.className = "drag-knob";
    this.dragRing.appendChild(this.dragKnob);
    this.shell.appendChild(this.dragRing);

    const actions = document.createElement("div");
    actions.className = "touch-actions";
    this.quickButton = this.touchButton("message", "Code", "touch-quick", "quick");
    this.useButton = this.touchButton("hold", "Hold", "touch-use", "use");
    actions.append(this.quickButton, this.useButton);
    this.shell.appendChild(actions);

    this.hud.say(run.rushEvent !== "none" ? this.eventLine(run.rushEvent) : this.openingLine(), "normal");
    this.resize();
    this.bind();
    this.audio.startCity();
    this.thief.prefetch(this.run, this.setup, this.pastRoutes);
    this.last = performance.now();
    this.raf = window.requestAnimationFrame(this.loop);
  }

  private secondsToBank(): number {
    const bank = getPlaceById("bank", this.map.places);
    const held = this.holding === "use" && this.holdPlace === "bank" ? this.held : 0;
    return Math.max(0, Math.hypot(bank.doorX + 0.5 - this.player.x, bank.doorY + 0.5 - this.player.y) - 1) / 5.2 + bank.holdSeconds - held;
  }

  /** Tells the player what he has actually learned about them, from their own saved routes. */
  private habit(): string {
    const firsts = this.pastRoutes.map((r) => r[0]).filter(Boolean);
    const counts = new Map<ActionablePlaceId, number>();
    for (const f of firsts) counts.set(f, (counts.get(f) ?? 0) + 1);
    const [place, times] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] ?? [];
    if (!place || !times || times < 2) return "He studies every route you take. Don't be predictable.";
    const names: Record<ActionablePlaceId, string> = {
      tea_stall: "the tea stall",
      sim_shop: "the SIM shop",
      bank: "the bank",
      cyber_cafe: "the internet café",
      home: "home",
      veg_cart: "the vegetable cart",
      helpline: "the 1930 booth",
    };
    return `You've started at ${names[place]} ${times} of your last ${firsts.length} nights. He's noticed.`;
  }

  private touchButton(name: "hold" | "message", label: string, className: string, kind: "use" | "quick"): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.append(icon(name, 24));
    const text = document.createElement("span");
    text.textContent = label;
    button.append(text);
    button.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.startHold(kind);
    });
    for (const type of ["pointerup", "pointercancel", "pointerleave"] as const) button.addEventListener(type, () => this.stopHold(kind));
    button.addEventListener("contextmenu", (e) => e.preventDefault());
    return button;
  }

  private openingLine(): string {
    if (this.run.mode === "seven_nights" && this.run.night === 1) return "He has your phone. Borrow one at the tea stall and lock it.";
    return `He has your phone. Your last recharge was ₹${this.run.rechargeAmount}, if the SIM shop asks.`;
  }

  private eventLine(event: Run["rushEvent"]): string {
    if (event === "power_cut") return "Power cut on the east side. Mind your step.";
    if (event === "sim_lunch") return "The SIM shop closes for a short break tonight.";
    if (event === "wedding_block") return "A wedding has the main road. Use the alleys.";
    return "";
  }

  private startHold(kind: "use" | "quick"): void {
    const near = findNearbyPlace(this.map, this.player.x, this.player.y);
    if (!near || near.id === "bus_stop" || this.ending !== null) return;
    if (kind === "quick" && !this.quickAvailable(near)) return;
    if (kind === "use" && !this.actionFor(near)) return;
    this.dropHold();
    if (this.run.ended) return;
    this.holding = kind;
    this.holdPlace = near.id as ActionablePlaceId;
    if (kind === "use") beginHold(this.run, this.holdPlace);
  }

  /** Lets go of whatever is being held. Every interruption comes through here, so no report is left hanging. */
  private dropHold(): void {
    if (this.holding === null) return;
    this.holding = null;
    this.held = 0;
    cancelHold(this.run, this.setup);
    if (this.run.ended) this.beginEnding();
  }

  /** Lets a reader skip ahead once they've seen the card. */
  private skipIntro(): void {
    if (this.intro > 0.5 && this.introLength - this.intro > 0.6) this.intro = 0.5;
  }

  private stopHold(kind: "use" | "quick"): void {
    if (this.holding === kind) this.dropHold();
  }

  private onKeyDown = (e: KeyboardEvent) => {
    const key = e.key.toLowerCase();
    if (key === "escape") {
      e.preventDefault();
      if (!e.repeat) this.togglePause();
      return;
    }
    if (this.paused) return;
    if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(key)) e.preventDefault();
    // Holding a key repeats the event; one press must mean one action.
    if (e.repeat) return;
    this.skipIntro();
    this.keys.add(key);
    if (key === "e" || key === " ") this.startHold("use");
    else if (key === "q") this.startHold("quick");
  };

  private onKeyUp = (e: KeyboardEvent) => {
    const key = e.key.toLowerCase();
    this.keys.delete(key);
    if (key === "e" || key === " ") this.stopHold("use");
    if (key === "q") this.stopHold("quick");
  };

  private onBlur = () => {
    this.keys.clear();
    this.dropHold();
  };

  private onPointerDown = (e: PointerEvent) => {
    if (this.paused || this.ending !== null) return;
    this.skipIntro();
    if (e.pointerType === "touch") {
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0, sprint: false };
      this.dragRing.style.left = `${e.clientX}px`;
      this.dragRing.style.top = `${e.clientY}px`;
      this.dragKnob.style.transform = "";
      this.dragRing.classList.remove("is-hidden");
      return;
    }
    const rect = this.canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    let at: { x: number; y: number } | null = null;
    if (this.stage) at = this.stage.pick(px, py);
    else if (this.flat) {
      const { ox, oy } = getCameraOffset(this.flat.camera, rect.width, rect.height);
      at = { x: (px - ox) / this.flat.camera.tileSize, y: (py - oy) / this.flat.camera.tileSize };
    }
    if (!at) return;
    const { x, y } = at;
    // Clicking anywhere on a shop walks you to its door.
    const shop = this.map.places.find(
      (p) => p.id !== "bus_stop" && x > p.tileX - 0.4 && x < p.tileX + p.width + 0.4 && y > p.tileY - 2.2 && y < p.tileY + p.height + 0.5,
    );
    let goal = shop ? { x: shop.doorX + 0.5, y: shop.doorY + (shop.id === "veg_cart" ? 0.5 : 0.7) } : at;
    if (shop?.id === "sim_shop") {
      // Clicking a price walks to that counter.
      const counter = Math.max(0, Math.min(2, Math.floor(((x - shop.tileX) / shop.width) * 3)));
      goal = { x: shop.tileX + (shop.width * (counter + 0.5)) / 3, y: shop.doorY + 0.7 };
    }
    this.player.path = findPath(this.map, this.player, goal);
  };

  private onPointerMove = (e: PointerEvent) => {
    if (!this.drag || e.pointerId !== this.drag.id) return;
    const rx = e.clientX - this.drag.x;
    const ry = e.clientY - this.drag.y;
    const dist = Math.hypot(rx, ry);
    const angle = Math.atan2(ry, rx);
    const reach = Math.min(dist, 46);
    this.drag.dx = dist > 8 ? Math.cos(angle) : 0;
    this.drag.dy = dist > 8 ? Math.sin(angle) : 0;
    this.drag.sprint = dist > 58;
    this.dragKnob.style.transform = `translate(${Math.cos(angle) * reach}px, ${Math.sin(angle) * reach}px)`;
    this.dragRing.classList.toggle("is-sprint", this.drag.sprint);
  };

  private onPointerUp = (e: PointerEvent) => {
    if (!this.drag || e.pointerId !== this.drag.id) return;
    this.drag = null;
    this.dragRing.classList.add("is-hidden");
  };

  private onHidden = () => {
    if (document.hidden && !this.paused && !this.run.ended && !this.destroyed) this.togglePause();
  };

  private resize = () => {
    const rect = this.shell.getBoundingClientRect();
    if (this.stage) this.stage.resize(rect.width, rect.height);
    else if (this.flat) {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      this.canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      this.canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      this.flat.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  };

  private bind(): void {
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onBlur);
    window.addEventListener("resize", this.resize);
    document.addEventListener("visibilitychange", this.onHidden);
    this.canvas.addEventListener("pointerdown", this.onPointerDown);
    window.addEventListener("pointermove", this.onPointerMove);
    window.addEventListener("pointerup", this.onPointerUp);
    window.addEventListener("pointercancel", this.onPointerUp);
  }

  public destroy(): void {
    this.destroyed = true;
    if (this.raf !== null) window.cancelAnimationFrame(this.raf);
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.onBlur);
    window.removeEventListener("resize", this.resize);
    document.removeEventListener("visibilitychange", this.onHidden);
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    window.removeEventListener("pointermove", this.onPointerMove);
    window.removeEventListener("pointerup", this.onPointerUp);
    window.removeEventListener("pointercancel", this.onPointerUp);
    this.audio.stopCableHum();
    this.audio.stopCity();
    this.pauseEl?.remove();
  }

  private togglePause(): void {
    if (this.destroyed || (this.run.ended && !this.paused)) return;
    if (!this.paused) {
      // Pausing lets go of the hold, which can be the last thing keeping the night open.
      this.onBlur();
      if (this.run.ended) return;
    }
    this.paused = !this.paused;
    if (this.paused) {
      this.audio.stopCableHum();
      this.audio.duck(true);
      this.pauseEl = createPauseOverlay(this.audio.isMuted(), this.thief.telemetry, {
        onResume: () => this.togglePause(),
        onRestartNight: () => this.callbacks.onRestartNight(),
        onToggleMute: () => this.callbacks.onToggleMute(),
        onBackToBus: () => this.callbacks.onBackToBus(),
      });
      this.shell.appendChild(this.pauseEl);
      this.hud.root.inert = true;
      this.pauseEl.querySelector("button")?.focus();
    } else {
      this.pauseEl?.remove();
      this.pauseEl = null;
      this.hud.root.inert = false;
      this.audio.duck(false);
      this.last = performance.now();
    }
  }

  private say(text: string, tone: "normal" | "bad" | "good", seconds: number): void {
    this.hud.say(text, tone);
    this.lineTimer = seconds;
  }

  private quickAvailable(place: PlaceDef): boolean {
    return place.supportsCodeTrap && this.run.sim !== "blocked" && hasJob(place.id as ActionablePlaceId, this.run, this.setup);
  }

  /** Markers show jobs still worth doing and jobs already done. Anything else leaves the map. */
  private onMap(id: ActionablePlaceId): boolean {
    const run = this.run;
    const done = (id === "tea_stall" && (run.phoneLocked || run.lockWaiting)) || (id === "sim_shop" && run.sim === "blocked") || (id === "bank" && run.bankFrozen) || (id === "cyber_cafe" && run.email === "safe") || (id === "home" && run.familyWarned);
    return done || hasJob(id, run, this.setup);
  }

  private actionFor(place: PlaceDef): string | null {
    const run = this.run;
    if (place.id === "bus_stop") return null;
    if (place.id !== "veg_cart" && !hasJob(place.id, run, this.setup)) return null;
    switch (place.id) {
      case "tea_stall":
        return "Lock your phone";
      case "sim_shop":
        return shopShut(run) > 0 ? null : `Queue at ₹${run.simCounters[this.counterFocus ?? 1]}`;
      case "bank":
        return "Freeze the account";
      case "cyber_cafe":
        return "Use backup codes";
      case "veg_cart":
        return run.hasItem ? null : `Take the ${run.item}`;
      case "home":
        return "Warn Amma";
      case "helpline": {
        const payment = paymentBeingReported(run) ?? recoverablePayment(run);
        return payment ? `Get ₹${payment.amount.toLocaleString("en-IN")} back` : null;
      }
    }
  }

  private idleTitle(place: PlaceDef): string {
    const run = this.run;
    switch (place.id) {
      case "tea_stall":
        if (run.phoneLocked) return "Your phone is locked";
        if (run.lockWaiting) return "The lock is waiting for him";
        if (run.sim === "blocked") return "Can't lock it with the SIM blocked";
        if (run.sim === "moved") return "Can't lock it. He took your SIM out";
        if (run.locksUsed >= MAX_REMOTE_LOCKS) return "You've used both locks for today";
        return "Your phone can't be locked. Try the SIM shop.";
      case "sim_shop":
        return run.sim === "blocked" ? "Your SIM is blocked" : `Shutter's down. Opens in ${Math.ceil(shopShut(run))}s`;
      case "bank":
        return "The account is frozen";
      case "cyber_cafe":
        return run.email === "safe" ? "Your email is safe" : "No backup codes. Try the bank.";
      case "veg_cart":
        return `You have the ${run.item}`;
      case "home":
        return "Amma knows it's not you";
      default:
        return "No recent payment to report";
    }
  }

  private hintFor(place: PlaceDef): string | undefined {
    if (place.id === "helpline") return `${secondsToReport(this.run)}s left to report it`;
    if (place.id !== "sim_shop") return undefined;
    const met = this.run.mode === "seven_nights" && this.run.night === 1 && !this.wrongQueue;
    return met ? "Is that your last recharge? If so" : `You last recharged ₹${this.run.rechargeAmount}`;
  }

  private view(place: PlaceDef | null): PromptView {
    if (!place || this.ending !== null || this.player.stumbleRemaining > 0) return null;
    const action = this.actionFor(place);
    const shop = place.id === "home" ? "Home" : place.name;
    const reporting = place.id === "helpline" ? paymentBeingReported(this.run) : null;
    return {
      title: action ? shop : this.idleTitle(place),
      hint: this.hintFor(place),
      status: reporting ? `Reporting ₹${reporting.amount.toLocaleString("en-IN")}, keep holding` : undefined,
      action,
      seconds: place.holdSeconds,
      progress: this.holding === "use" && this.holdPlace === place.id ? this.held / place.holdSeconds : 0,
      quick: this.quickAvailable(place)
        ? { progress: this.holding === "quick" && this.holdPlace === place.id ? this.held : 0, known: this.trapKnown }
        : null,
    };
  }

  private finishUse(id: ActionablePlaceId): void {
    const queueIndex = id === "sim_shop" ? (this.counterFocus ?? this.run.simRechargeIndex) : undefined;
    const result = performPlaceAction(this.run, this.setup, id, { queueIndex });
    if (id === "sim_shop" && !result.ok) this.wrongQueue = true;
    if (result.prediction === "hit" || result.prediction === "miss") this.hud.guess(result.prediction);
    this.holding = null;
    this.held = 0;
    if (result.ok) this.audio.playBuildingSecured();
    else {
      this.audio.playRefused();
      this.stage?.shake(0.35);
    }
    this.say(result.callback ?? result.message, result.ok ? "good" : "bad", result.ok ? 4.2 : 5.4);
    if (this.run.ended) this.beginEnding();
  }

  private finishQuick(id: ActionablePlaceId): void {
    this.holding = null;
    this.held = 0;
    const { delivered, message } = triggerCodeTrap(this.run, this.setup, id);
    this.trapKnown = true;
    if (delivered) {
      this.packets.push({ from: id, age: 0, life: 1.1 });
      this.audio.playFarMessageTone();
      this.stage?.shake(0.4);
    } else this.audio.playRefused();
    this.say(message, delivered ? "bad" : "normal", 4.8);
  }

  private beginEnding(): void {
    if (this.ending !== null) return;
    this.ending = END_BEAT_SECONDS;
    this.audio.stopCableHum();
    this.holding = null;
    this.player.path.length = 0;
    const { won, spoken } = judgeRun(this.run);
    this.say(spoken, won ? "good" : "bad", 9);
    this.audio.playEnding(won);
    this.callbacks.onDecided(this.run);
  }

  private async decide(): Promise<void> {
    if (this.waiting || this.run.ended || this.destroyed) return;
    this.waiting = true;
    const decision = await this.thief.getDecision(this.run, this.setup, this.pastRoutes);
    this.waiting = false;
    if (this.run.ended || this.destroyed) return;
    beginTelegraph(this.run, this.setup, decision);
    if (this.run.ended) this.beginEnding();
    else if (this.run.thiefPhase === "telegraph" && !this.paused) this.audio.playCableHum();
  }

  private stepRules(dt: number): void {
    const out = stepRun(this.run, this.setup, dt);
    if (out.needsDecision && !this.run.ended) void this.decide();
    if (out.brokenMove) {
      this.audio.playBuildingSecured();
      this.say("You cut him off halfway.", "good", 3);
    }
    if (out.completedMove) {
      const done = [...this.run.log].reverse().find((e) => e.kind === "thief_move_done");
      if (LOUD_MOVES.includes(out.completedMove) && !this.run.lastPaymentFailed) {
        this.audio.playBuildingLost();
        this.stage?.shake(0.75);
        this.stage?.flashHurt(0.85);
        for (const id of moveTargets(out.completedMove)) this.stage?.sparkAt(id, 26);
      }
      if (done) this.say(done.detail, this.run.lastPaymentFailed || this.run.phoneLocked ? "good" : "bad", 3.6);
    }
    // Ask about his next choice shortly before he needs it, and again if the player changes the situation.
    if (this.run.thiefPhase === "acting" && this.run.activeMoveRemaining < 3.2 && this.clock >= this.nextPrefetch) {
      this.nextPrefetch = this.clock + 0.3;
      this.thief.prefetchAfter(this.run, this.setup, this.pastRoutes);
    }
    if (this.run.ended) this.beginEnding();
  }

  private stepWorld(dt: number): PlaceDef | null {
    const controllable = this.ending === null && (this.intro < this.introLength * 0.75 || this.keys.size > 0);
    let dx = this.drag?.dx ?? 0;
    let dy = this.drag?.dy ?? 0;
    if (this.keys.has("w") || this.keys.has("arrowup")) dy -= 1;
    if (this.keys.has("s") || this.keys.has("arrowdown")) dy += 1;
    if (this.keys.has("a") || this.keys.has("arrowleft")) dx -= 1;
    if (this.keys.has("d") || this.keys.has("arrowright")) dx += 1;
    const sprint = this.keys.has("shift") || Boolean(this.drag?.sprint);
    stepPlayer(this.player, this.map, controllable ? { dx, dy, sprint } : { dx: 0, dy: 0, sprint: false }, dt);

    const hit = stepTrafficAndDog(this.vehicles, this.dog, this.player, this.props, this.map, this.clock, dt);
    stepProps(this.props, this.map, dt);
    resolveWalls(this.map, this.dog, 0.18);
    if (hit.hitVehicle) {
      this.audio.playImpact(1);
      this.stage?.shake(1);
      this.stage?.flashHurt(0.5);
      this.dropHold();
      if (this.ending === null) this.say("Knocked down. Get up.", "bad", 1.8);
    }
    if (hit.scatter > 0.8) this.audio.playScatter(Math.min(1, hit.scatter / 6));
    if (hit.honkFrom && Math.hypot(hit.honkFrom.x - this.player.x, hit.honkFrom.y - this.player.y) < 9) this.audio.playAutoHorn(this.clock);

    const speed = Math.hypot(this.player.vx, this.player.vy);
    this.walked += speed * dt;
    if (this.walked > 2.5) this.hud.hideHelp();
    const step = Math.floor(this.player.walkCycle / Math.PI);
    if (step !== this.lastStep) {
      this.lastStep = step;
      if (speed > 0.6 && this.player.stumbleRemaining <= 0) this.audio.playStep(this.player.sprinting ? 1 : 0.6);
    }

    this.unstick();
    const near = findNearbyPlace(this.map, this.player.x, this.player.y);
    if (near?.id === "sim_shop") {
      const rel = (this.player.x - near.tileX) / near.width;
      const focus = rel < 0.34 ? 0 : rel > 0.66 ? 2 : 1;
      if (focus !== this.counterFocus && this.holding === "use") {
        this.held = 0;
        beginHold(this.run, "sim_shop");
      }
      this.counterFocus = focus;
    } else this.counterFocus = null;

    if (this.holding && near && near.id === this.holdPlace && this.player.stumbleRemaining <= 0) {
      this.held += dt;
      if (this.holding === "quick" && this.held >= 1) this.finishQuick(near.id as ActionablePlaceId);
      else if (this.holding === "use" && this.held >= getPlaceById(near.id, this.map.places).holdSeconds) this.finishUse(near.id as ActionablePlaceId);
    } else this.dropHold();
    return near;
  }

  /** Walking somewhere but getting nowhere means something is parked in the way, so plan around it. */
  private unstick(): void {
    const { player } = this;
    const moved = Math.hypot(player.x - this.stuck.x, player.y - this.stuck.y);
    if (player.path.length === 0 || player.stumbleRemaining > 0 || moved > 0.25) {
      this.stuck = { x: player.x, y: player.y, time: this.clock };
      return;
    }
    if (this.clock - this.stuck.time < 0.45) return;
    this.stuck.time = this.clock;
    const goal = player.path[player.path.length - 1];
    const parked = (tx: number, ty: number) =>
      this.vehicles.some((v) => {
        const hx = (v.axis === "h" ? v.length : v.width) / 2 + 0.3;
        const hy = (v.axis === "h" ? v.width : v.length) / 2 + 0.3;
        return tx + 1 > v.x - hx && tx < v.x + hx && ty + 1 > v.y - hy && ty < v.y + hy;
      });
    const around = findPath(this.map, player, goal, parked);
    if (around.length > 0) player.path = around;
  }

  private loop = (ts: number): void => {
    if (this.destroyed) return;
    this.raf = window.requestAnimationFrame(this.loop);
    // On a slow computer the world still runs at full speed, in several small steps per picture.
    const real = Math.min(0.25, Math.max(0.001, (ts - this.last) / 1000));
    this.last = ts;
    if (this.paused) return;
    const steps = Math.ceil(real / 0.05);
    let near: PlaceDef | null = null;
    for (let i = 0; i < steps; i += 1) near = this.advance(real / steps);

    if (this.lineTimer > 0 && this.ending === null) {
      this.lineTimer -= real;
      if (this.lineTimer <= 0) this.hud.say("", "normal");
    }
    for (const p of this.map.places) {
      if (this.lostAt[p.id] === undefined && isPlaceLost(this.run, p.id)) this.lostAt[p.id] = this.clock;
    }
    const drained = 1 - this.run.battery / 24;
    this.audio.setTension(this.ending !== null ? 0.1 : Math.min(1, 0.25 + drained * 0.55 + (this.run.thiefPhase === "acting" ? 0.22 : 0)));
    this.audio.playLowBatteryBeat(this.run.battery, this.clock);
    this.draw(near, real);

    if (this.ending !== null) {
      this.ending -= real;
      if (this.ending <= 0) {
        const backdrop = this.stage ? this.stage.snapshot() : this.canvas;
        this.callbacks.onRunEnded(this.run, backdrop);
      }
    }
  };

  private advance(real: number): PlaceDef | null {
    // The last moment plays slowly so the player sees what decided it.
    const dt = this.ending !== null && !this.reducedMotion ? real * 0.28 : real;
    this.clock += dt;
    if (this.intro > 0) {
      this.intro = Math.max(0, this.intro - real);
      if (this.intro < Math.min(0.9, this.introLength * 0.4)) this.hud.hideCard();
      if (this.intro === 0) void this.decide();
    } else if (this.ending === null) this.stepRules(dt);

    const near = this.stepWorld(dt);
    for (const p of this.packets) p.age += dt;
    this.packets = this.packets.filter((p) => p.age < p.life);
    return near;
  }

  private draw(near: PlaceDef | null, real: number): void {
    let project: (id: PlaceId) => ScreenPoint | null;
    let playerAt: ScreenPoint | null = null;
    if (this.stage) {
      const stage = this.stage;
      stage.render({
        run: this.run,
        player: this.player,
        vehicles: this.vehicles,
        dog: this.dog,
        props: this.props,
        signal: getSignal(this.clock),
        packets: this.packets,
        counterFocus: this.counterFocus,
        holding: this.holding !== null,
        introPlace: this.intro > this.introLength * 0.15 ? "bank" : null,
        introProgress: 1 - this.intro / this.introLength,
        lost: (id) => isPlaceLost(this.run, id),
        time: this.clock,
        dt: real,
      });
      project = (id) => {
        const edge = stage.signEdge(id);
        return edge ? stage.project(edge.x, edge.y, edge.z) : null;
      };
      playerAt = stage.project(this.player.x, 0.5, this.player.y);
    } else {
      const { ctx, camera } = this.flat!;
      const w = this.shell.clientWidth;
      const h = this.shell.clientHeight;
      stepCamera(camera, this.player.x, this.player.y, w, h, real, this.reducedMotion);
      const { ox, oy } = getCameraOffset(camera, w, h);
      renderCityScene(ctx, w, h, ox, oy, this.map, this.player, this.vehicles, this.dog, this.run, near, 0, this.clock, [], null, {
        tileSize: camera.tileSize,
        lostAt: this.lostAt,
        eyeOpenProgress: 0,
        activeSimCounter: this.counterFocus,
        showFirstTeaHint: false,
        scarfTrail: [],
        reducedMotion: this.reducedMotion,
        actionLabel: null,
        showQuickCodeHint: false,
      });
      const at = (x: number, y: number): ScreenPoint => {
        const px = x * camera.tileSize + ox;
        const py = y * camera.tileSize + oy;
        return { x: px, y: py, inside: px > 0 && py > 0 && px < w && py < h };
      };
      project = (id) => {
        const p = this.map.places.find((q) => q.id === id);
        return p ? at(p.tileX + p.width / 2, p.tileY) : null;
      };
      playerAt = at(this.player.x, this.player.y);
    }

    const prompt = this.view(near);
    this.useButton.classList.toggle("is-ready", Boolean(prompt?.action));
    this.quickButton.classList.toggle("is-hidden", !prompt?.quick);
    this.hud.update(this.run, {
      dt: real,
      project,
      metres: (id) => {
        const p = this.map.places.find((q) => q.id === id)!;
        return Math.hypot(p.doorX + 0.5 - this.player.x, p.doorY + 0.5 - this.player.y) * 3;
      },
      near: near?.id ?? null,
      lost: (id) => isPlaceLost(this.run, id),
      can: (id) => this.onMap(id),
      advice: this.run.activeMove ? adviceFor(this.run.activeMove, this.run, this.setup, this.secondsToBank()) : "",
      reportIn: secondsToReport(this.run),
      reporting: paymentBeingReported(this.run)?.amount ?? 0,
      busy: this.holding !== null,
      over: this.ending !== null,
      cornered: this.run.battery <= 0 || getLegalMoves(this.run, this.setup).length === 0,
      prompt,
      promptAt: playerAt ? { ...playerAt, y: playerAt.y + 58 } : null,
      player: playerAt,
      stamina: this.player.stamina,
      exhausted: this.player.exhausted,
    });
  }
}
