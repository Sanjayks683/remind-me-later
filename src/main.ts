import "./styles.css";
import { measureLaterCosts } from "./replay/counterfactual";
import { pickHandwrittenOpening } from "./replay/fallbacks";
import {
  loadProgress,
  recordFinishedRun,
  resetSevenNights,
  saveProgress,
} from "./replay/storage";
import { createRun } from "./rules/engine";
import { dailySeed } from "./rules/rng";
import type {
  BusScenario,
  ModeId,
  MoveId,
  PromptDecision,
  Run,
  SettingKey,
  Setup,
} from "./rules/types";
import { BusScene } from "./scenes/busScene";
import { CityScene } from "./scenes/cityScene";
import { createMenuOverlay } from "./scenes/menuOverlay";
import { ReceiptScene } from "./scenes/receiptScene";
import { GameAudio } from "./sound/audio";
import { ThiefClient } from "./thief/client";

type ActiveScene = BusScene | CityScene | ReceiptScene | null;

const appRoot = document.getElementById("app");
if (!appRoot) {
  throw new Error("Missing #app container");
}

const sceneContainer = document.createElement("div");
sceneContainer.className = "scene-root";
const overlayContainer = document.createElement("div");
appRoot.append(sceneContainer, overlayContainer);

const thiefClient = new ThiefClient();
let progress = loadProgress();
const audio = new GameAudio(progress.muted);

let currentScene: ActiveScene = null;
let currentMode: ModeId = "seven_nights";
let currentSetup: Setup = { ...progress.sevenNightsSetup };
let currentPrompts: Partial<Record<SettingKey, PromptDecision>> = {};
let currentScenario: BusScenario = pickHandwrittenOpening(Date.now());
let currentSeed = Date.now();
let menuOpen = false;

function disposeScene(): void {
  if (currentScene) {
    currentScene.destroy();
    currentScene = null;
  }
}

function closeMenu(): void {
  menuOpen = false;
  overlayContainer.innerHTML = "";
}

function toggleMute(): boolean {
  const next = !audio.isMuted();
  audio.setMuted(next);
  progress.muted = next;
  saveProgress(progress);
  return next;
}

function openMenu(): void {
  if (menuOpen) {
    closeMenu();
    return;
  }
  menuOpen = true;
  overlayContainer.innerHTML = "";
  const overlay = createMenuOverlay(progress, currentMode, {
    onSelectMode(mode) {
      closeMenu();
      audio.unlock();
      startMode(mode);
    },
    onResetSevenNights() {
      progress = resetSevenNights();
      closeMenu();
      startMode("seven_nights");
    },
    onClose: closeMenu,
  });
  overlayContainer.appendChild(overlay);
}

function startBusOpening(): void {
  disposeScene();
  thiefClient.resetTelemetry();
  currentSeed = Math.floor(Date.now() % 1000000);
  currentSetup = { ...progress.sevenNightsSetup };
  currentPrompts = {};
  currentScenario = pickHandwrittenOpening(currentSeed);

  const bus = new BusScene(
    sceneContainer,
    currentScenario,
    audio,
    currentSetup,
    currentSeed,
    (outcome) => {
      currentSetup = outcome.setup;
      currentPrompts = outcome.prompts;
      currentScenario = outcome.scenario;
      progress.sevenNightsSetup = { ...currentSetup };
      saveProgress(progress);
      launchCityRun("seven_nights", progress.sevenNightsNight, currentSetup, currentScenario);
    },
    openMenu,
    toggleMute,
  );
  currentScene = bus;

  // Ask the writer model in the background; never block the bus scene.
  void thiefClient.fetchOpening(currentSeed).then((fresh) => {
    if (currentScene === bus) {
      bus.updateScenario(fresh);
    }
  });
}

function launchCityRun(
  mode: ModeId,
  night: number,
  setup: Setup,
  scenario: BusScenario,
  seedOverride?: number,
): void {
  disposeScene();
  const seed = seedOverride ?? Math.floor(Date.now() % 1000000);
  currentSeed = seed;
  currentMode = mode;
  currentSetup = { ...setup };

  const run = createRun({
    seed,
    mode,
    night,
    streak: progress.streak,
    rechargeAmount: scenario.rechargeAmount,
    item: scenario.item,
    prompts: mode === "seven_nights" ? currentPrompts : {},
  });

  currentScene = new CityScene(
    sceneContainer,
    run,
    currentSetup,
    progress.pastRoutes,
    thiefClient,
    audio,
    {
      onRunEnded: (finishedRun) => showReceipt(finishedRun, currentSetup),
      onOpenModes: openMenu,
      onToggleMute: toggleMute,
    },
  );
}

function showReceipt(run: Run, setup: Setup): void {
  disposeScene();
  progress = recordFinishedRun(run.mode, run.routeTaken, run.money, run.familyLoss);

  const receipt = new ReceiptScene(
    sceneContainer,
    run,
    setup,
    thiefClient.telemetry,
    audio,
    {
      onNextRun(chosenFix) {
        if (run.mode === "seven_nights") {
          const updatedSetup: Setup = chosenFix
            ? { ...progress.sevenNightsSetup, [chosenFix]: true }
            : { ...progress.sevenNightsSetup };
          progress.sevenNightsSetup = updatedSetup;
          const nextNight = run.night < 7 ? run.night + 1 : 7;
          progress.sevenNightsNight = nextNight;
          saveProgress(progress);
          thiefClient.resetTelemetry();
          audio.unlock();
          audio.playSnatch();
          launchCityRun("seven_nights", nextNight, updatedSetup, currentScenario);
        } else if (run.mode === "he_remembers") {
          thiefClient.resetTelemetry();
          audio.unlock();
          launchCityRun(
            "he_remembers",
            1,
            { theftProtection: true, simPin: true, paperCodes: true },
            pickHandwrittenOpening(Date.now()),
          );
        } else {
          thiefClient.resetTelemetry();
          audio.unlock();
          const seed = dailySeed();
          launchCityRun(
            "rush_hour",
            1,
            { theftProtection: true, simPin: false, paperCodes: true },
            pickHandwrittenOpening(seed),
            seed,
          );
        }
      },
      onOpenModes: openMenu,
      onResetSevenNights() {
        progress = resetSevenNights();
        startMode("seven_nights");
      },
    },
  );
  currentScene = receipt;

  // Measure the real cost of each "Later" with 300 replays in a Web Worker.
  void measureLaterCosts(run.seed, run.mode, setup, run.routeTaken, 300).then((costs) => {
    if (currentScene === receipt) {
      receipt.setCosts(costs);
    }
  });

  const movesCompleted: MoveId[] = run.log
    .filter((ev) => ev.kind === "thief_move_done" && ev.move)
    .map((ev) => ev.move as MoveId);

  void thiefClient
    .fetchReview(
      {
        endReason: run.endReason ?? "battery_dead",
        money: run.money,
        startingMoney: run.startingMoney,
        familyLoss: run.familyLoss,
        codesSentToThief: run.codesSentToThief,
        phoneLocked: run.phoneLocked,
        simBlocked: run.sim === "blocked",
        bankFrozen: run.bankFrozen,
        familyWarned: run.familyWarned,
        item: run.item,
        predictionsCorrect: run.predictionsCorrect,
        movesCompleted,
      },
      run.seed,
    )
    .then((review) => {
      if (currentScene === receipt) {
        receipt.setReview(review);
      }
    });
}

function startMode(mode: ModeId): void {
  currentMode = mode;
  thiefClient.resetTelemetry();
  if (mode === "seven_nights") {
    if (progress.sevenNightsNight === 1) {
      startBusOpening();
    } else {
      const scenario = pickHandwrittenOpening(Date.now());
      currentScenario = scenario;
      launchCityRun("seven_nights", progress.sevenNightsNight, progress.sevenNightsSetup, scenario);
    }
    return;
  }
  if (mode === "he_remembers") {
    const scenario = pickHandwrittenOpening(Date.now());
    currentScenario = scenario;
    launchCityRun(
      "he_remembers",
      1,
      { theftProtection: true, simPin: true, paperCodes: true },
      scenario,
    );
    return;
  }
  const seed = dailySeed();
  const scenario = pickHandwrittenOpening(seed);
  currentScenario = scenario;
  launchCityRun(
    "rush_hour",
    1,
    { theftProtection: true, simPin: false, paperCodes: true },
    scenario,
    seed,
  );
}

startMode("seven_nights");
