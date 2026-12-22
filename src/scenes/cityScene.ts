import {
  computeTileSize,
  createCamera,
  getCameraOffset,
  stepCamera,
  type Camera,
} from "../city/camera";
import { buildCityMap, findNearbyPlace, getPlaceCenter, type CityMap } from "../city/map";
import { createPlayer, stepPlayer, type PlayerState } from "../city/movement";
import {
  createAlleyDog,
  createVehicles,
  stepTrafficAndDog,
  type AlleyDog,
  type Vehicle,
} from "../city/traffic";
import { getThiefHub, type FlyingPacket } from "../draw/cablesRenderer";
import { isPlaceLost, renderCityScene } from "../draw/cityRenderer";
import {
  beginTelegraph,
  isHelplineReady,
  performPlaceAction,
  stepRun,
  triggerCodeTrap,
} from "../rules/engine";
import { getPlaceById, type PlaceDef } from "../rules/places";
import type { ActionablePlaceId, PlaceId, Run, Setup } from "../rules/types";
import type { GameAudio } from "../sound/audio";
import type { ThiefClient } from "../thief/client";
import { createPauseOverlay } from "./pauseOverlay";

export type CitySceneCallbacks = {
  onRunEnded: (run: Run, backdropCanvas: HTMLCanvasElement) => void;
  onRestartNight: () => void;
  onBackToBus: () => void;
  onToggleMute: () => boolean;
};

export class CityScene {
  private root: HTMLElement;
  private shell: HTMLElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private map: CityMap;
  private player: PlayerState;
  private camera: Camera;
  private vehicles: Vehicle[];
  private dog: AlleyDog;
  private run: Run;
  private setup: Setup;
  private pastRoutes: ActionablePlaceId[][];
  private thiefClient: ThiefClient;
  private audio: GameAudio;
  private callbacks: CitySceneCallbacks;
  private reducedMotion: boolean;

  private keys = new Set<string>();
  private dragState: {
    id: number;
    originX: number;
    originY: number;
    dx: number;
    dy: number;
    sprint: boolean;
  } | null = null;
  private dragRingEl: HTMLElement;
  private dragKnobEl: HTMLElement;
  private useBtnEl: HTMLButtonElement;
  private quickBtnEl: HTMLButtonElement;
  private rafId: number | null = null;
  private lastTs = 0;
  private destroyed = false;
  private paused = false;
  private pauseEl: HTMLElement | null = null;
  private waitingForDecision = false;
  private introHoldRemaining = 1.6;
  private nightCardRemaining = 0.9;
  private holdingUse = false;
  private holdingQuick = false;
  private holdElapsed = 0;
  private holdPlace: ActionablePlaceId | null = null;
  private activeBanner = "";
  private bannerTimer = 0;
  private packets: FlyingPacket[] = [];
  private lostAt: Partial<Record<PlaceId, number>> = {};
  private eyeOpenProgress = 0;
  private lastEyePlace: ActionablePlaceId | null = null;
  private scarfTrail: Array<{ x: number; y: number }> = [];
  private teaHintUsed = false;
  private activeSimCounter: number | null = null;

  private batteryEl: HTMLElement;
  private moneyEl: HTMLElement;
  private statusWords: Record<"lock" | "sim" | "email" | "family", HTMLElement>;
  private bottomCueEl: HTMLElement;
  private nightCardEl: HTMLElement;

  constructor(
    container: HTMLElement,
    run: Run,
    setup: Setup,
    pastRoutes: ActionablePlaceId[][],
    thiefClient: ThiefClient,
    audio: GameAudio,
    callbacks: CitySceneCallbacks,
  ) {
    this.root = container;
    this.run = run;
    this.setup = setup;
    this.pastRoutes = pastRoutes;
    this.thiefClient = thiefClient;
    this.audio = audio;
    this.callbacks = callbacks;
    this.reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

    this.map = buildCityMap(run.mode, run.seed, run.rushEvent);
    const startPlace = this.map.places.find((p) => p.id === "bus_stop") ?? this.map.places[0];
    this.player = createPlayer(startPlace.doorX + 0.5, startPlace.doorY + 0.5);
    this.scarfTrail = Array.from({ length: 6 }, () => ({ x: this.player.x, y: this.player.y }));
    const initialTile = computeTileSize(window.innerWidth);
    this.camera = createCamera(this.player.x, this.player.y, initialTile);
    this.vehicles = createVehicles(this.map, run.seed, run.mode === "rush_hour");
    this.dog = createAlleyDog();
    this.introHoldRemaining = run.mode === "seven_nights" && run.night === 1 ? 1.8 : 0.7;

    this.root.innerHTML = "";
    this.shell = document.createElement("div");
    this.shell.className = "city-shell";

    this.canvas = document.createElement("canvas");
    this.canvas.className = "city-canvas";
    const ctx = this.canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable");
    this.ctx = ctx;
    this.shell.appendChild(this.canvas);

    // 48px status strip in --building (#0B1B2A) (DESIGN.md §4).
    const strip = document.createElement("header");
    strip.className = "city-strip";

    const stripLeft = document.createElement("div");
    stripLeft.className = "strip-left";

    const pauseBtn = document.createElement("button");
    pauseBtn.type = "button";
    pauseBtn.className = "strip-pause-btn";
    pauseBtn.setAttribute("aria-label", "Pause");
    pauseBtn.textContent = "Pause";
    pauseBtn.addEventListener("click", () => this.togglePause());

    this.batteryEl = document.createElement("span");
    this.batteryEl.className = "strip-num";

    this.moneyEl = document.createElement("span");
    this.moneyEl.className = "strip-num";

    stripLeft.append(pauseBtn, this.batteryEl, this.moneyEl);

    const words = document.createElement("div");
    words.className = "strip-words";
    const mkWord = (text: string) => {
      const el = document.createElement("span");
      el.className = "strip-word";
      el.textContent = text;
      words.appendChild(el);
      return el;
    };
    this.statusWords = {
      lock: mkWord("Lock"),
      sim: mkWord("SIM"),
      email: mkWord("Email"),
      family: mkWord("Family"),
    };

    strip.append(stripLeft, words);
    this.shell.appendChild(strip);

    // 900ms painted night number overlay (DESIGN.md §7).
    this.nightCardEl = document.createElement("div");
    this.nightCardEl.className = "night-card";
    this.nightCardEl.textContent =
      run.mode === "seven_nights"
        ? `Night ${run.night}`
        : run.mode === "he_remembers"
          ? "He Remembers"
          : "Rush Hour";
    this.shell.appendChild(this.nightCardEl);

    // Single bottom speech line (no floating panels over the city).
    this.bottomCueEl = document.createElement("div");
    this.bottomCueEl.className = "bottom-cue";
    this.bottomCueEl.textContent =
      run.rushEvent !== "none"
        ? this.rushEventText(run.rushEvent)
        : "He has your phone. It's unlocked.";
    this.shell.appendChild(this.bottomCueEl);

    // Left-half touch drag ring (visible only while dragging).
    this.dragRingEl = document.createElement("div");
    this.dragRingEl.className = "touch-drag-ring hidden";
    this.dragKnobEl = document.createElement("div");
    this.dragKnobEl.className = "touch-drag-knob";
    this.dragRingEl.appendChild(this.dragKnobEl);
    this.shell.appendChild(this.dragRingEl);

    // Bottom-right touch action buttons (72px Use + 56px Quick code).
    const touchActions = document.createElement("div");
    touchActions.className = "touch-actions";

    this.quickBtnEl = document.createElement("button");
    this.quickBtnEl.type = "button";
    this.quickBtnEl.className = "touch-quick-btn hidden";
    this.quickBtnEl.textContent = "Code";
    this.bindHoldButton(
      this.quickBtnEl,
      () => {
        this.holdingQuick = true;
        this.holdElapsed = 0;
      },
      () => {
        this.holdingQuick = false;
        this.holdElapsed = 0;
      },
    );

    this.useBtnEl = document.createElement("button");
    this.useBtnEl.type = "button";
    this.useBtnEl.className = "touch-use-btn";
    this.useBtnEl.textContent = "Use";
    this.bindHoldButton(
      this.useBtnEl,
      () => {
        const place = findNearbyPlace(this.map, this.player.x, this.player.y);
        if (place && place.id !== "bus_stop") {
          this.holdingUse = true;
          this.holdPlace = place.id as ActionablePlaceId;
          this.holdElapsed = 0;
        }
      },
      () => {
        this.holdingUse = false;
        this.holdElapsed = 0;
      },
    );

    touchActions.append(this.quickBtnEl, this.useBtnEl);
    this.shell.appendChild(touchActions);

    this.root.appendChild(this.shell);
    this.resizeCanvas();
    this.bindEvents();
    this.updateStrip();

    this.thiefClient.prefetchDecision(this.run, this.setup, this.pastRoutes);
    this.lastTs = performance.now();
    this.rafId = window.requestAnimationFrame((ts) => this.loop(ts));
  }

  private bindHoldButton(btn: HTMLButtonElement, onStart: () => void, onEnd: () => void): void {
    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      onStart();
    });
    btn.addEventListener("pointerup", onEnd);
    btn.addEventListener("pointercancel", onEnd);
    btn.addEventListener("pointerleave", onEnd);
  }

  private rushEventText(ev: Run["rushEvent"]): string {
    if (ev === "power_cut") return "Power cut in the east block.";
    if (ev === "sim_lunch") return "SIM shop closes briefly for lunch.";
    if (ev === "wedding_block") return "Main road blocked. Take the alley.";
    return "";
  }

  private handleKeyDown = (e: KeyboardEvent) => {
    const key = e.key.toLowerCase();
    if (key === "escape") {
      e.preventDefault();
      this.togglePause();
      return;
    }
    if (this.paused) return;
    if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(key)) {
      e.preventDefault();
    }
    this.keys.add(key);

    const nearby = findNearbyPlace(this.map, this.player.x, this.player.y);
    if ((key === "e" || key === " ") && !this.holdingUse && nearby && nearby.id !== "bus_stop") {
      this.holdingUse = true;
      this.holdingQuick = false;
      this.holdPlace = nearby.id as ActionablePlaceId;
      this.holdElapsed = 0;
    } else if (
      key === "q" &&
      !this.holdingQuick &&
      nearby &&
      nearby.id !== "bus_stop" &&
      nearby.supportsCodeTrap
    ) {
      this.holdingQuick = true;
      this.holdingUse = false;
      this.holdPlace = nearby.id as ActionablePlaceId;
      this.holdElapsed = 0;
    }
  };

  private handleKeyUp = (e: KeyboardEvent) => {
    const key = e.key.toLowerCase();
    this.keys.delete(key);
    if (key === "e" || key === " ") {
      this.holdingUse = false;
      this.holdElapsed = 0;
    }
    if (key === "q") {
      this.holdingQuick = false;
      this.holdElapsed = 0;
    }
  };

  private handlePointerDown = (e: PointerEvent) => {
    if (this.paused) return;
    if (e.pointerType === "touch" && e.clientX < window.innerWidth * 0.6) {
      this.dragState = {
        id: e.pointerId,
        originX: e.clientX,
        originY: e.clientY,
        dx: 0,
        dy: 0,
        sprint: false,
      };
      this.dragRingEl.style.left = `${e.clientX}px`;
      this.dragRingEl.style.top = `${e.clientY}px`;
      this.dragKnobEl.style.transform = "translate(0px, 0px)";
      this.dragRingEl.classList.remove("hidden");
      return;
    }

    const rect = this.canvas.getBoundingClientRect();
    const { ox, oy } = getCameraOffset(this.camera, rect.width, rect.height);
    const wx = (e.clientX - rect.left - ox) / this.camera.tileSize;
    const wy = (e.clientY - rect.top - oy) / this.camera.tileSize;
    this.player.target = { x: wx, y: wy };
  };

  private handlePointerMove = (e: PointerEvent) => {
    if (!this.dragState || e.pointerId !== this.dragState.id) return;
    const rx = e.clientX - this.dragState.originX;
    const ry = e.clientY - this.dragState.originY;
    const dist = Math.hypot(rx, ry);
    const maxR = 46;
    const clamped = Math.min(dist, maxR);
    const angle = Math.atan2(ry, rx);
    this.dragState.dx = dist > 8 ? Math.cos(angle) : 0;
    this.dragState.dy = dist > 8 ? Math.sin(angle) : 0;
    this.dragState.sprint = dist > 40;
    this.dragKnobEl.style.transform = `translate(${Math.cos(angle) * clamped}px, ${Math.sin(angle) * clamped}px)`;
  };

  private handlePointerUp = (e: PointerEvent) => {
    if (!this.dragState || e.pointerId !== this.dragState.id) return;
    this.dragState = null;
    this.dragRingEl.classList.add("hidden");
  };

  private handleVisibility = () => {
    if (document.hidden && !this.paused && !this.run.ended && !this.destroyed) {
      this.togglePause();
    }
  };

  private resizeCanvas = () => {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  private bindEvents(): void {
    window.addEventListener("keydown", this.handleKeyDown);
    window.addEventListener("keyup", this.handleKeyUp);
    window.addEventListener("resize", this.resizeCanvas);
    document.addEventListener("visibilitychange", this.handleVisibility);
    this.canvas.addEventListener("pointerdown", this.handlePointerDown);
    window.addEventListener("pointermove", this.handlePointerMove);
    window.addEventListener("pointerup", this.handlePointerUp);
    window.addEventListener("pointercancel", this.handlePointerUp);
  }

  public destroy(): void {
    this.destroyed = true;
    if (this.rafId !== null) window.cancelAnimationFrame(this.rafId);
    window.removeEventListener("keydown", this.handleKeyDown);
    window.removeEventListener("keyup", this.handleKeyUp);
    window.removeEventListener("resize", this.resizeCanvas);
    document.removeEventListener("visibilitychange", this.handleVisibility);
    this.canvas.removeEventListener("pointerdown", this.handlePointerDown);
    window.removeEventListener("pointermove", this.handlePointerMove);
    window.removeEventListener("pointerup", this.handlePointerUp);
    window.removeEventListener("pointercancel", this.handlePointerUp);
    this.audio.stopCableHum();
    if (this.pauseEl) this.pauseEl.remove();
  }

  private togglePause(): void {
    if (this.destroyed || this.run.ended) return;
    this.paused = !this.paused;
    if (this.paused) {
      this.audio.stopCableHum();
      this.keys.clear();
      this.holdingUse = false;
      this.holdingQuick = false;
      this.pauseEl = createPauseOverlay(this.audio.isMuted(), this.thiefClient.telemetry, {
        onResume: () => this.togglePause(),
        onRestartNight: () => this.callbacks.onRestartNight(),
        onToggleMute: () => this.callbacks.onToggleMute(),
        onBackToBus: () => this.callbacks.onBackToBus(),
      });
      this.shell.appendChild(this.pauseEl);
    } else {
      if (this.pauseEl) {
        this.pauseEl.remove();
        this.pauseEl = null;
      }
      this.lastTs = performance.now();
    }
  }

  private showCue(text: string, tone: "normal" | "bad" | "good" = "normal", seconds = 4.2): void {
    this.activeBanner = text;
    this.bannerTimer = seconds;
    this.bottomCueEl.textContent = text;
    this.bottomCueEl.className = `bottom-cue tone-${tone}`;
  }

  private launchCodePacket(placeId: ActionablePlaceId): void {
    const center = getPlaceCenter(this.map, placeId);
    const hub = getThiefHub(this.map, this.camera.tileSize);
    this.packets.push({
      fromX: center.x * this.camera.tileSize,
      fromY: center.y * this.camera.tileSize,
      toX: hub.x,
      toY: hub.y,
      elapsed: 0,
      duration: 0.7,
    });
  }

  private finishPlace(placeId: ActionablePlaceId): void {
    if (placeId === "tea_stall") this.teaHintUsed = true;
    const queueIndex = placeId === "sim_shop" ? this.activeSimCounter ?? this.run.simRechargeIndex : undefined;
    const result = performPlaceAction(this.run, this.setup, placeId, { queueIndex });
    this.holdingUse = false;
    this.holdElapsed = 0;

    if (result.ok) {
      this.audio.playBuildingSecured();
      this.showCue(result.callback ?? result.message, "good", 4.5);
    } else {
      this.audio.playBuildingLost();
      this.showCue(result.callback ?? result.message, "bad", 5.2);
    }

    this.updateStrip();
    if (this.run.ended) {
      this.callbacks.onRunEnded(this.run, this.canvas);
    }
  }

  private finishQuickCode(placeId: ActionablePlaceId): void {
    this.holdingQuick = false;
    this.holdElapsed = 0;
    triggerCodeTrap(this.run, placeId);
    this.launchCodePacket(placeId);
    this.audio.playFarMessageTone();
    this.camera.shake = this.reducedMotion ? 0 : 6;
    this.showCue("Code sent to your number. He has your number.", "bad", 4.5);
    this.updateStrip();
  }

  private getActionLabel(place: PlaceDef): string {
    switch (place.id) {
      case "tea_stall":
        return this.run.phoneLocked ? "Locked" : "Lock phone (3s)";
      case "sim_shop": {
        if (this.run.sim === "blocked") return "SIM blocked";
        if (this.run.time < this.run.simWrongCooldownUntil) return "Shutter down";
        const idx = this.activeSimCounter ?? 1;
        return `Queue ₹${this.run.simCounters[idx]} (5s)`;
      }
      case "bank":
        return this.run.bankFrozen ? "Account frozen" : "Freeze account (6s)";
      case "cyber_cafe":
        return this.run.email === "safe" ? "Email safe" : "Backup codes (5s)";
      case "veg_cart":
        return this.run.hasItem ? `Got ${this.run.item}` : `Take ${this.run.item} (1s)`;
      case "home":
        return this.run.familyWarned ? "Amma warned" : "Warn Amma (3s)";
      case "helpline":
        return isHelplineReady(this.run) ? "Report to 1930 (3s)" : "No transfer in last 20s";
      default:
        return "";
    }
  }

  private computeActiveSimCounter(place: PlaceDef | null): number | null {
    if (!place || place.id !== "sim_shop") return null;
    const rel = (this.player.x - place.tileX) / place.width;
    if (rel < 0.36) return 0;
    if (rel > 0.64) return 2;
    return 1;
  }

  private updateStrip(): void {
    this.batteryEl.textContent = `Battery ${Math.max(0, Math.round(this.run.battery))}%`;
    this.batteryEl.classList.toggle("is-low", this.run.battery < 6);
    this.moneyEl.textContent = `₹${this.run.money.toLocaleString("en-IN")}`;

    const setWord = (el: HTMLElement, state: "open" | "safe" | "lost") => {
      el.className = `strip-word is-${state}`;
    };
    setWord(this.statusWords.lock, this.run.phoneLocked ? "safe" : "open");
    setWord(
      this.statusWords.sim,
      this.run.sim === "blocked" ? "safe" : this.run.sim === "moved" ? "lost" : "open",
    );
    setWord(
      this.statusWords.email,
      this.run.email === "safe" ? "safe" : this.run.email === "his" ? "lost" : "open",
    );
    setWord(
      this.statusWords.family,
      this.run.familyWarned ? "safe" : this.run.chat === "his" ? "lost" : "open",
    );
  }

  private readMoveInput() {
    let dx = this.dragState?.dx ?? 0;
    let dy = this.dragState?.dy ?? 0;
    if (this.keys.has("w") || this.keys.has("arrowup")) dy -= 1;
    if (this.keys.has("s") || this.keys.has("arrowdown")) dy += 1;
    if (this.keys.has("a") || this.keys.has("arrowleft")) dx -= 1;
    if (this.keys.has("d") || this.keys.has("arrowright")) dx += 1;
    const sprint = this.keys.has("shift") || Boolean(this.dragState?.sprint);
    return { dx, dy, sprint };
  }

  private async requestDecision(): Promise<void> {
    if (this.waitingForDecision || this.run.ended || this.destroyed) return;
    this.waitingForDecision = true;
    const decision = await this.thiefClient.getDecision(this.run, this.setup, this.pastRoutes);
    this.waitingForDecision = false;
    if (this.run.ended || this.destroyed) return;
    beginTelegraph(this.run, this.setup, decision);
    if (!this.run.ended && this.run.thiefPhase === "telegraph") {
      this.audio.playCableHum();
    }
  }

  private trackLostSigns(nowSec: number): void {
    for (const p of this.map.places) {
      if (p.id === "bus_stop" || p.id === "veg_cart") continue;
      if (isPlaceLost(this.run, p.id) && this.lostAt[p.id] === undefined) {
        this.lostAt[p.id] = nowSec;
      }
    }
  }

  private loop(ts: number): void {
    if (this.destroyed) return;
    this.rafId = window.requestAnimationFrame((nextTs) => this.loop(nextTs));
    if (this.paused) return;

    const dt = Math.min(0.05, Math.max(0.001, (ts - this.lastTs) / 1000));
    this.lastTs = ts;
    const nowSec = ts / 1000;

    if (this.nightCardRemaining > 0) {
      this.nightCardRemaining -= dt;
      if (this.nightCardRemaining <= 0) {
        this.nightCardEl.classList.add("is-hidden");
      }
    }

    if (this.introHoldRemaining > 0) {
      this.introHoldRemaining = Math.max(0, this.introHoldRemaining - dt);
      if (this.introHoldRemaining === 0 && !this.run.ended) {
        void this.requestDecision();
      }
    } else {
      const outcome = stepRun(this.run, this.setup, dt);
      if (outcome.needsDecision && !this.run.ended) {
        void this.requestDecision();
      }
      if (outcome.completedMove) {
        if (
          outcome.completedMove === "send_money" ||
          outcome.completedMove === "shop_card" ||
          outcome.completedMove === "ask_family" ||
          outcome.completedMove === "take_email" ||
          outcome.completedMove === "take_chat" ||
          outcome.completedMove === "move_sim"
        ) {
          this.audio.playBuildingLost();
          this.camera.shake = this.reducedMotion ? 0 : 8;
        }
        const last = this.run.log[this.run.log.length - 1];
        if (last) this.showCue(last.detail, "bad", 3.4);
        this.thiefClient.prefetchDecision(this.run, this.setup, this.pastRoutes);
      } else if (this.run.thiefPhase === "acting") {
        this.thiefClient.prefetchDecision(this.run, this.setup, this.pastRoutes);
      }

      if (outcome.endedNow || this.run.ended) {
        this.audio.stopCableHum();
        this.trackLostSigns(nowSec);
        const rect = this.canvas.getBoundingClientRect();
        const { ox, oy } = getCameraOffset(this.camera, rect.width, rect.height);
        renderCityScene(
          this.ctx,
          rect.width,
          rect.height,
          ox,
          oy,
          this.map,
          this.player,
          this.vehicles,
          this.dog,
          this.run,
          null,
          0,
          nowSec,
          this.packets,
          null,
          {
            tileSize: this.camera.tileSize,
            lostAt: this.lostAt,
            eyeOpenProgress: 0,
            activeSimCounter: null,
            showFirstTeaHint: false,
            scarfTrail: this.scarfTrail,
            reducedMotion: this.reducedMotion,
            actionLabel: null,
            showQuickCodeHint: false,
          },
        );
        this.callbacks.onRunEnded(this.run, this.canvas);
        return;
      }
    }

    this.trackLostSigns(nowSec);

    // Animate prediction eye opening over 200ms.
    if (this.run.ownerPrediction !== this.lastEyePlace) {
      this.lastEyePlace = this.run.ownerPrediction;
      this.eyeOpenProgress = 0;
    }
    if (this.run.ownerPrediction && this.run.thiefPhase !== "idle") {
      this.eyeOpenProgress = Math.min(1, this.eyeOpenProgress + dt * 5);
    } else {
      this.eyeOpenProgress = Math.max(0, this.eyeOpenProgress - dt * 5);
    }

    const input = this.readMoveInput();
    stepPlayer(this.player, this.map, input, dt);

    // Trail scarf points behind player.
    if (this.scarfTrail.length > 0) {
      this.scarfTrail[0].x = this.player.x;
      this.scarfTrail[0].y = this.player.y;
      for (let i = 1; i < this.scarfTrail.length; i += 1) {
        const prev = this.scarfTrail[i - 1];
        const curr = this.scarfTrail[i];
        const follow = 1 - Math.exp(-16 * dt);
        curr.x += (prev.x - curr.x) * follow;
        curr.y += (prev.y - curr.y) * follow;
      }
    }

    // Play soft auto horn when an auto approaches a junction.
    for (const v of this.vehicles) {
      if (v.kind === "auto" && v.axis === "h" && (Math.abs(v.x - 19.5) < 0.2 || Math.abs(v.x - 37.5) < 0.2)) {
        if (Math.hypot(v.x - this.player.x, v.y - this.player.y) < 10) {
          this.audio.playAutoHorn(nowSec);
        }
      }
    }

    const trafficRes = stepTrafficAndDog(this.vehicles, this.dog, this.player, this.map, dt);
    if (trafficRes.hitVehicle) {
      this.camera.shake = this.reducedMotion ? 0 : 10;
      this.showCue("Clipped by traffic. Back on your feet.", "bad", 1.8);
    }

    const nearby = findNearbyPlace(this.map, this.player.x, this.player.y);
    this.activeSimCounter = this.computeActiveSimCounter(nearby);
    this.quickBtnEl.classList.toggle("hidden", !nearby || !nearby.supportsCodeTrap);

    let holdProgress = 0;
    if (this.holdingQuick && nearby && nearby.supportsCodeTrap) {
      this.holdPlace = nearby.id as ActionablePlaceId;
      this.holdElapsed += dt;
      holdProgress = this.holdElapsed / 1.0;
      if (this.holdElapsed >= 1.0) {
        this.finishQuickCode(nearby.id as ActionablePlaceId);
      }
    } else if (this.holdingUse && nearby && nearby.id === this.holdPlace) {
      const def = getPlaceById(nearby.id, this.map.places);
      this.holdElapsed += dt;
      holdProgress = this.holdElapsed / Math.max(0.5, def.holdSeconds);
      if (this.holdElapsed >= def.holdSeconds) {
        this.finishPlace(nearby.id as ActionablePlaceId);
      }
    } else {
      this.holdElapsed = 0;
    }

    for (let i = this.packets.length - 1; i >= 0; i -= 1) {
      this.packets[i].elapsed += dt;
      if (this.packets[i].elapsed >= this.packets[i].duration) {
        this.packets.splice(i, 1);
      }
    }

    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0 && this.activeBanner) {
        this.activeBanner = "";
        this.bottomCueEl.textContent = this.run.phoneLocked
          ? "Phone locked. Cut his remaining routes."
          : "He has your phone. Cut his route.";
        this.bottomCueEl.className = "bottom-cue tone-normal";
      }
    }

    this.audio.playLowBatteryBeat(this.run.battery, nowSec);
    this.updateStrip();

    const rect = this.canvas.getBoundingClientRect();
    stepCamera(
      this.camera,
      this.player.x,
      this.player.y,
      rect.width,
      rect.height,
      dt,
      this.reducedMotion,
    );
    const { ox, oy } = getCameraOffset(this.camera, rect.width, rect.height);

    renderCityScene(
      this.ctx,
      rect.width,
      rect.height,
      ox,
      oy,
      this.map,
      this.player,
      this.vehicles,
      this.dog,
      this.run,
      nearby,
      holdProgress,
      nowSec,
      this.packets,
      this.introHoldRemaining > 0.2 ? "bank" : null,
      {
        tileSize: this.camera.tileSize,
        lostAt: this.lostAt,
        eyeOpenProgress: this.eyeOpenProgress,
        activeSimCounter: this.activeSimCounter,
        showFirstTeaHint:
          !this.teaHintUsed && nearby?.id === "tea_stall" && !this.run.phoneLocked,
        scarfTrail: this.scarfTrail,
        reducedMotion: this.reducedMotion,
        actionLabel: nearby ? this.getActionLabel(nearby) : null,
        showQuickCodeHint: Boolean(nearby && nearby.supportsCodeTrap),
      },
    );
  }
}
