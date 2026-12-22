import { createCamera, getCameraOffset, stepCamera } from "../city/camera";
import { buildCityMap, findNearbyPlace, getPlaceCenter, TILE_SIZE, type CityMap } from "../city/map";
import { createPlayer, stepPlayer, type PlayerState } from "../city/movement";
import { createAlleyDog, createVehicles, stepTrafficAndDog, type AlleyDog, type Vehicle } from "../city/traffic";
import { getThiefHub, type FlyingPacket } from "../draw/cablesRenderer";
import { renderCityScene } from "../draw/cityRenderer";
import {
  beginTelegraph,
  isHelplineReady,
  performPlaceAction,
  stepRun,
  triggerCodeTrap,
} from "../rules/engine";
import { getPlaceById, type PlaceDef } from "../rules/places";
import type { ActionablePlaceId, Run, Setup } from "../rules/types";
import type { GameAudio } from "../sound/audio";
import type { ThiefClient } from "../thief/client";

export type CitySceneCallbacks = {
  onRunEnded: (run: Run) => void;
  onOpenModes: () => void;
  onToggleMute: () => boolean;
};

export class CityScene {
  private root: HTMLElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private map: CityMap;
  private player: PlayerState;
  private camera;
  private vehicles: Vehicle[];
  private dog: AlleyDog;
  private run: Run;
  private setup: Setup;
  private pastRoutes: ActionablePlaceId[][];
  private thiefClient: ThiefClient;
  private audio: GameAudio;
  private callbacks: CitySceneCallbacks;

  private keys = new Set<string>();
  private touchDir = { dx: 0, dy: 0, sprint: false };
  private rafId: number | null = null;
  private lastTs = 0;
  private destroyed = false;
  private waitingForDecision = false;
  private introHoldRemaining = 2.0;
  private holdingAction = false;
  private holdElapsed = 0;
  private holdPlace: ActionablePlaceId | null = null;
  private selectedQueueIndex: number | null = null;
  private activeBanner = "";
  private bannerTimer = 0;
  private packets: FlyingPacket[] = [];
  private actionPanelEl: HTMLElement;
  private statusBatteryEl: HTMLElement;
  private statusMoneyEl: HTMLElement;
  private statusIconsEl: Record<"lock" | "sim" | "email" | "family", HTMLElement>;
  private bottomCueEl: HTMLElement;
  private currentCardPlaceId: string | null = null;
  private cardFeedback: { placeId: string; text: string; ok: boolean } | null = null;
  private muteBtn: HTMLButtonElement;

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

    this.map = buildCityMap(run.mode, run.seed, run.rushEvent);
    const startPlace = this.map.places.find((p) => p.id === "bus_stop") ?? this.map.places[0];
    this.player = createPlayer(startPlace.doorX + 0.5, startPlace.doorY + 0.5);
    this.camera = createCamera(this.player.x, this.player.y);
    this.vehicles = createVehicles(this.map, run.seed, run.mode === "rush_hour");
    this.dog = createAlleyDog();
    this.introHoldRemaining = run.mode === "seven_nights" && run.night === 1 ? 2.0 : 0.7;

    this.root.innerHTML = "";
    const shell = document.createElement("div");
    shell.className = "city-shell";

    this.canvas = document.createElement("canvas");
    this.canvas.className = "city-canvas";
    const ctx = this.canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Canvas 2D context unavailable");
    }
    this.ctx = ctx;
    shell.appendChild(this.canvas);

    // Top minimal status strip (PLAN.md §5).
    const topStrip = document.createElement("div");
    topStrip.className = "city-hud-top";

    const leftMetrics = document.createElement("div");
    leftMetrics.className = "hud-metrics";

    const modeBadge = document.createElement("span");
    modeBadge.className = "hud-mode";
    modeBadge.textContent =
      run.mode === "seven_nights"
        ? `Night ${run.night}`
        : run.mode === "he_remembers"
          ? "He Remembers"
          : "Rush Hour";

    this.statusBatteryEl = document.createElement("span");
    this.statusBatteryEl.className = "hud-num";
    this.statusMoneyEl = document.createElement("span");
    this.statusMoneyEl.className = "hud-num hud-money";

    leftMetrics.append(modeBadge, this.statusBatteryEl, this.statusMoneyEl);

    const icons = document.createElement("div");
    icons.className = "hud-icons";
    const makeIcon = (label: string) => {
      const el = document.createElement("span");
      el.className = "hud-icon";
      el.textContent = label;
      icons.appendChild(el);
      return el;
    };
    this.statusIconsEl = {
      lock: makeIcon("LOCK"),
      sim: makeIcon("SIM"),
      email: makeIcon("MAIL"),
      family: makeIcon("HOME"),
    };

    const rightBtns = document.createElement("div");
    rightBtns.className = "hud-actions";

    this.muteBtn = document.createElement("button");
    this.muteBtn.type = "button";
    this.muteBtn.className = "hud-btn";
    this.muteBtn.textContent = audio.isMuted() ? "Muted" : "Sound";
    this.muteBtn.addEventListener("click", () => {
      const muted = this.callbacks.onToggleMute();
      this.muteBtn.textContent = muted ? "Muted" : "Sound";
    });

    const modesBtn = document.createElement("button");
    modesBtn.type = "button";
    modesBtn.className = "hud-btn";
    modesBtn.textContent = "Modes";
    modesBtn.addEventListener("click", this.callbacks.onOpenModes);

    rightBtns.append(this.muteBtn, modesBtn);
    topStrip.append(leftMetrics, icons, rightBtns);
    shell.appendChild(topStrip);

    // Contextual doorway action panel (shown only when standing near a building).
    this.actionPanelEl = document.createElement("div");
    this.actionPanelEl.className = "action-panel hidden";
    shell.appendChild(this.actionPanelEl);

    // Bottom quiet cue line.
    this.bottomCueEl = document.createElement("div");
    this.bottomCueEl.className = "bottom-cue";
    this.bottomCueEl.textContent =
      run.rushEvent !== "none"
        ? `Rush Hour · ${this.rushEventLabel(run.rushEvent)}`
        : run.mode === "he_remembers"
          ? "All three settings on. Lock it before he drains you."
          : "He has your phone. It's unlocked.";
    shell.appendChild(this.bottomCueEl);

    // Touch controls for narrow / touch viewports.
    shell.appendChild(this.buildTouchControls());

    this.root.appendChild(shell);
    this.resizeCanvas();
    this.bindEvents();
    this.updateHud();

    // Start prefetching the first decision right away so the 2s beat runs live.
    this.thiefClient.prefetchDecision(this.run, this.setup, this.pastRoutes);
    this.lastTs = performance.now();
    this.rafId = window.requestAnimationFrame((ts) => this.loop(ts));
  }

  private rushEventLabel(ev: Run["rushEvent"]): string {
    if (ev === "power_cut") return "Power cut in the east block";
    if (ev === "sim_lunch") return "SIM shop closes briefly for lunch";
    if (ev === "wedding_block") return "Wedding procession blocking main road";
    return "";
  }

  private buildTouchControls(): HTMLElement {
    const pad = document.createElement("div");
    pad.className = "touch-controls";

    const dpad = document.createElement("div");
    dpad.className = "dpad";
    const mk = (cls: string, label: string, dx: number, dy: number) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `dpad-btn ${cls}`;
      btn.textContent = label;
      btn.setAttribute("aria-label", label);
      const start = (ev: Event) => {
        ev.preventDefault();
        this.touchDir.dx = dx;
        this.touchDir.dy = dy;
      };
      const end = () => {
        if (this.touchDir.dx === dx && this.touchDir.dy === dy) {
          this.touchDir.dx = 0;
          this.touchDir.dy = 0;
        }
      };
      btn.addEventListener("pointerdown", start);
      btn.addEventListener("pointerup", end);
      btn.addEventListener("pointercancel", end);
      btn.addEventListener("pointerleave", end);
      return btn;
    };
    dpad.append(
      mk("dpad-up", "↑", 0, -1),
      mk("dpad-left", "←", -1, 0),
      mk("dpad-right", "→", 1, 0),
      mk("dpad-down", "↓", 0, 1),
    );
    pad.appendChild(dpad);

    const sprintBtn = document.createElement("button");
    sprintBtn.type = "button";
    sprintBtn.className = "touch-sprint";
    sprintBtn.textContent = "Run";
    sprintBtn.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      this.touchDir.sprint = true;
    });
    const endSprint = () => {
      this.touchDir.sprint = false;
    };
    sprintBtn.addEventListener("pointerup", endSprint);
    sprintBtn.addEventListener("pointercancel", endSprint);
    sprintBtn.addEventListener("pointerleave", endSprint);
    pad.appendChild(sprintBtn);

    return pad;
  }

  private handleKeyDown = (e: KeyboardEvent) => {
    const key = e.key.toLowerCase();
    if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(key)) {
      e.preventDefault();
    }
    this.keys.add(key);
    if ((key === "e" || key === " ") && !this.holdingAction) {
      const place = findNearbyPlace(this.map, this.player.x, this.player.y);
      if (place && place.id !== "bus_stop" && place.actionKind !== "queue") {
        this.holdingAction = true;
        this.holdPlace = place.id as ActionablePlaceId;
        this.holdElapsed = 0;
      }
    }
  };

  private handleKeyUp = (e: KeyboardEvent) => {
    const key = e.key.toLowerCase();
    this.keys.delete(key);
    if (key === "e" || key === " ") {
      this.holdingAction = false;
      this.holdElapsed = 0;
    }
  };

  private handleCanvasPointer = (e: PointerEvent) => {
    const rect = this.canvas.getBoundingClientRect();
    const { ox, oy } = getCameraOffset(this.camera, rect.width, rect.height);
    const wx = (e.clientX - rect.left - ox) / TILE_SIZE;
    const wy = (e.clientY - rect.top - oy) / TILE_SIZE;
    this.player.target = { x: wx, y: wy };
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
    this.canvas.addEventListener("pointerdown", this.handleCanvasPointer);
  }

  public destroy(): void {
    this.destroyed = true;
    if (this.rafId !== null) window.cancelAnimationFrame(this.rafId);
    window.removeEventListener("keydown", this.handleKeyDown);
    window.removeEventListener("keyup", this.handleKeyUp);
    window.removeEventListener("resize", this.resizeCanvas);
    this.canvas.removeEventListener("pointerdown", this.handleCanvasPointer);
    this.audio.stopCableHum();
  }

  private showBanner(text: string, seconds = 3.5): void {
    this.activeBanner = text;
    this.bannerTimer = seconds;
    this.bottomCueEl.textContent = text;
  }

  private launchCodePacket(placeId: ActionablePlaceId): void {
    const center = getPlaceCenter(this.map, placeId);
    const hub = getThiefHub(this.map);
    this.packets.push({
      fromX: center.x * TILE_SIZE,
      fromY: center.y * TILE_SIZE,
      toX: hub.x,
      toY: hub.y + 8,
      progress: 0,
      kind: "code",
    });
  }

  private completePlaceAction(placeId: ActionablePlaceId, queueIndex?: number): void {
    const result = performPlaceAction(this.run, this.setup, placeId, { queueIndex });
    this.holdingAction = false;
    this.holdElapsed = 0;
    this.selectedQueueIndex = null;

    if (result.ok) {
      this.audio.playBuildingSecured();
    } else {
      this.audio.playBuildingLost();
    }

    if (result.prediction === "hit") {
      this.showBanner(`${result.message} He expected you here.`);
    } else if (result.prediction === "miss") {
      this.showBanner(`${result.message} Faked him out.`);
    } else {
      this.showBanner(result.message);
    }

    this.cardFeedback = {
      placeId,
      text: result.callback ?? result.message,
      ok: result.ok,
    };
    this.currentCardPlaceId = null;
    this.updateHud();
    if (this.run.ended) {
      this.callbacks.onRunEnded(this.run);
    }
  }

  private renderActionCard(place: PlaceDef | null): void {
    if (!place || place.id === "bus_stop") {
      this.actionPanelEl.classList.add("hidden");
      this.currentCardPlaceId = null;
      this.cardFeedback = null;
      this.holdingAction = false;
      this.holdElapsed = 0;
      return;
    }

    const placeId = place.id as ActionablePlaceId;
    if (this.currentCardPlaceId === placeId) return;
    this.currentCardPlaceId = placeId;
    this.actionPanelEl.classList.remove("hidden");
    this.actionPanelEl.innerHTML = "";

    const title = document.createElement("div");
    title.className = "action-title";
    title.textContent = place.name;

    const desc = document.createElement("div");
    desc.className = "action-desc";
    desc.textContent = place.role;
    this.actionPanelEl.append(title, desc);

    if (this.cardFeedback && this.cardFeedback.placeId === placeId) {
      const fb = document.createElement("div");
      fb.className = `action-feedback ${this.cardFeedback.ok ? "is-ok" : "is-fail"}`;
      fb.textContent = this.cardFeedback.text;
      this.actionPanelEl.appendChild(fb);
    }

    if (placeId === "sim_shop") {
      const prompt = document.createElement("div");
      prompt.className = "action-note";
      prompt.textContent = "Step into the queue for your last recharge:";
      this.actionPanelEl.appendChild(prompt);

      const qRow = document.createElement("div");
      qRow.className = "queue-row";
      this.run.simCounters.forEach((amount, idx) => {
        const qBtn = document.createElement("button");
        qBtn.type = "button";
        qBtn.className = "btn-secondary queue-btn";
        qBtn.textContent = `₹${amount}`;
        qBtn.addEventListener("click", () => {
          this.selectedQueueIndex = idx;
          if (idx === this.run.simRechargeIndex) {
            this.holdingAction = true;
            this.holdPlace = "sim_shop";
            this.holdElapsed = 0;
          } else {
            this.holdingAction = true;
            this.holdPlace = "sim_shop";
            this.holdElapsed = 0;
            this.showBanner("Wrong queue takes longer…");
          }
        });
        qRow.appendChild(qBtn);
      });
      this.actionPanelEl.appendChild(qRow);
    } else {
      const btnLabel = this.getPrimaryActionLabel(placeId);
      const actBtn = document.createElement("button");
      actBtn.type = "button";
      actBtn.className = "btn-primary action-hold-btn";
      actBtn.textContent = btnLabel;
      const startHold = (ev: Event) => {
        ev.preventDefault();
        this.holdingAction = true;
        this.holdPlace = placeId;
        this.holdElapsed = 0;
      };
      const endHold = () => {
        this.holdingAction = false;
        this.holdElapsed = 0;
      };
      actBtn.addEventListener("pointerdown", startHold);
      actBtn.addEventListener("pointerup", endHold);
      actBtn.addEventListener("pointercancel", endHold);
      actBtn.addEventListener("pointerleave", endHold);
      actBtn.addEventListener("click", () => {
        // Quick click completes short actions (vegetable cart) or starts hold guidance.
        if (place.holdSeconds <= 1.2) {
          this.completePlaceAction(placeId);
        }
      });
      this.actionPanelEl.appendChild(actBtn);
    }

    if (place.supportsCodeTrap) {
      const trapBtn = document.createElement("button");
      trapBtn.type = "button";
      trapBtn.className = "btn-code-trap";
      trapBtn.textContent = "Send a code to my number (1s)";
      trapBtn.addEventListener("click", () => {
        triggerCodeTrap(this.run, placeId);
        this.launchCodePacket(placeId);
        this.audio.playFarMessageTone();
        this.camera.shake = 5;
        this.showBanner("That code arrived on your stolen phone.");
        this.updateHud();
      });
      this.actionPanelEl.appendChild(trapBtn);
    }

    const hint = document.createElement("div");
    hint.className = "action-hint";
    hint.textContent =
      placeId === "helpline" && !isHelplineReady(this.run)
        ? "No transfer from the last 20s to hold yet."
        : place.actionKind === "queue"
          ? "Check the SMS amount from the bus."
          : `Hold button or E (${place.holdSeconds}s).`;
    this.actionPanelEl.appendChild(hint);
  }

  private getPrimaryActionLabel(placeId: ActionablePlaceId): string {
    switch (placeId) {
      case "tea_stall":
        return this.run.phoneLocked ? "Phone locked" : "Borrow phone & lock (3s)";
      case "bank":
        return this.run.bankFrozen ? "Account frozen" : "Hold to freeze bank (6s)";
      case "cyber_cafe":
        return this.run.email === "safe" ? "Email secured" : "Use backup codes (5s)";
      case "veg_cart":
        return this.run.hasItem ? `Carrying ${this.run.item}` : `Grab ${this.run.item} (1s)`;
      case "home":
        return this.run.familyWarned ? "Amma warned" : "Warn Amma (3s)";
      case "helpline":
        return "Report to 1930 (3s)";
      default:
        return "Act";
    }
  }

  private updateHud(): void {
    this.statusBatteryEl.textContent = `${Math.max(0, Math.round(this.run.battery))}%`;
    this.statusBatteryEl.classList.toggle("is-danger", this.run.battery < 6);
    this.statusMoneyEl.textContent = `₹${this.run.money.toLocaleString("en-IN")}`;

    const setIcon = (el: HTMLElement, state: "open" | "safe" | "lost") => {
      el.className = `hud-icon is-${state}`;
    };
    setIcon(this.statusIconsEl.lock, this.run.phoneLocked ? "safe" : this.run.lockWaiting ? "open" : "open");
    setIcon(
      this.statusIconsEl.sim,
      this.run.sim === "blocked" ? "safe" : this.run.sim === "moved" ? "lost" : "open",
    );
    setIcon(
      this.statusIconsEl.email,
      this.run.email === "safe" ? "safe" : this.run.email === "his" ? "lost" : "open",
    );
    setIcon(
      this.statusIconsEl.family,
      this.run.familyWarned ? "safe" : this.run.chat === "his" ? "lost" : "open",
    );
  }

  private readMoveInput() {
    let dx = this.touchDir.dx;
    let dy = this.touchDir.dy;
    if (this.keys.has("w") || this.keys.has("arrowup")) dy -= 1;
    if (this.keys.has("s") || this.keys.has("arrowdown")) dy += 1;
    if (this.keys.has("a") || this.keys.has("arrowleft")) dx -= 1;
    if (this.keys.has("d") || this.keys.has("arrowright")) dx += 1;
    const sprint = this.keys.has("shift") || this.touchDir.sprint;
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

  private loop(ts: number): void {
    if (this.destroyed) return;
    const dt = Math.min(0.05, Math.max(0.001, (ts - this.lastTs) / 1000));
    this.lastTs = ts;
    const nowSec = ts / 1000;

    // Brief intro beat so the player watches the first cable light up.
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
          this.camera.shake = 7;
        }
        const last = this.run.log[this.run.log.length - 1];
        if (last) this.showBanner(last.detail, 3.0);
        // Prefetch the next decision while current move plays.
        this.thiefClient.prefetchDecision(this.run, this.setup, this.pastRoutes);
      } else if (this.run.thiefPhase === "acting") {
        this.thiefClient.prefetchDecision(this.run, this.setup, this.pastRoutes);
      }

      if (outcome.endedNow || this.run.ended) {
        this.audio.stopCableHum();
        this.callbacks.onRunEnded(this.run);
        return;
      }
    }

    // Player movement and traffic.
    const input = this.readMoveInput();
    stepPlayer(this.player, this.map, input, dt);
    const trafficRes = stepTrafficAndDog(this.vehicles, this.dog, this.player, this.map, dt);
    if (trafficRes.hitVehicle) {
      this.camera.shake = 9;
      this.showBanner("Stumbled near traffic (1s).", 1.8);
    }

    // Update doorway action hold progress.
    const nearby = findNearbyPlace(this.map, this.player.x, this.player.y);
    this.renderActionCard(nearby);

    let holdProgress = 0;
    if (this.holdingAction && nearby && nearby.id === this.holdPlace) {
      const def = getPlaceById(nearby.id, this.map.places);
      const required =
        nearby.id === "sim_shop" &&
        this.selectedQueueIndex !== null &&
        this.selectedQueueIndex !== this.run.simRechargeIndex
          ? 2.2
          : def.holdSeconds;
      this.holdElapsed += dt;
      holdProgress = this.holdElapsed / Math.max(0.5, required);
      if (this.holdElapsed >= required) {
        this.completePlaceAction(
          nearby.id as ActionablePlaceId,
          nearby.id === "sim_shop" ? this.selectedQueueIndex ?? undefined : undefined,
        );
      }
    } else if (this.holdingAction && (!nearby || nearby.id !== this.holdPlace)) {
      this.holdingAction = false;
      this.holdElapsed = 0;
    }

    // Flying OTP code packets.
    for (let i = this.packets.length - 1; i >= 0; i -= 1) {
      this.packets[i].progress += dt * 1.45;
      if (this.packets[i].progress >= 1) {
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
      }
    }

    this.audio.playLowBatteryBeat(this.run.battery, nowSec);
    this.updateHud();

    const rect = this.canvas.getBoundingClientRect();
    stepCamera(this.camera, this.player.x, this.player.y, rect.width, rect.height, dt);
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
    );

    this.rafId = window.requestAnimationFrame((nextTs) => this.loop(nextTs));
  }
}
