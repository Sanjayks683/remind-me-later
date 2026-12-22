import "./styles.css";
import { measureLaterCosts } from "./replay/counterfactual";
import { pickHandwrittenOpening } from "./replay/fallbacks";
import {
  loadProgress,
  recordFinishedRun,
  restartStory,
  saveProgress,
} from "./replay/storage";
import { createRun } from "./rules/engine";
import { dailySeed } from "./rules/rng";
import { judgeRun } from "./rules/outcome";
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
import { ReceiptScene } from "./scenes/receiptScene";
import { GameAudio } from "./sound/audio";
import { prepareCity } from "./stage/shared";
import { ThiefClient, type Review } from "./thief/client";

type ActiveScene = BusScene | CityScene | ReceiptScene | null;

const appRoot = document.getElementById("app");
if (!appRoot) throw new Error("Missing #app container");

const sceneContainer = document.createElement("div");
sceneContainer.className = "scene-root";
appRoot.appendChild(sceneContainer);

const thiefClient = new ThiefClient();
let progress = loadProgress();
const audio = new GameAudio(progress.muted);

let currentScene: ActiveScene = null;
let currentSetup: Setup = { ...progress.sevenNightsSetup };
let currentPrompts: Partial<Record<SettingKey, PromptDecision>> = {};
let currentScenario: BusScenario = pickHandwrittenOpening(Date.now());
let currentSeed = Date.now();
let launchTicket = 0;
/** Requested while the ending plays, so it is usually ready when the receipt prints. */
let pendingReview: Promise<Review> | null = null;

function disposeScene(): void {
  if (currentScene) {
    currentScene.destroy();
    currentScene = null;
  }
}

function toggleMute(): boolean {
  const next = !audio.isMuted();
  audio.setMuted(next);
  progress.muted = next;
  saveProgress(progress);
  return next;
}

function startBusOpening(): void {
  launchTicket += 1;
  disposeScene();
  thiefClient.beginRun();
  currentSeed = Math.floor(Date.now() % 1000000);
  currentSetup = { ...progress.sevenNightsSetup };
  currentPrompts = {};
  currentScenario = pickHandwrittenOpening(currentSeed);

  const bus = new BusScene(sceneContainer, {
    scenario: currentScenario,
    audio,
    setup: currentSetup,
    seed: currentSeed,
    night: progress.sevenNightsNight,
    nightsWon: progress.nightsWon.length,
    streak: progress.streak,
    bestToday: progress.bestRushMoney,
    onStart: () => thiefClient.warm("seven_nights", progress.sevenNightsNight, currentSetup, progress.pastRoutes),
    onComplete: (outcome) => {
      currentSetup = outcome.setup;
      currentPrompts = outcome.prompts;
      currentScenario = outcome.scenario;
      // Credit the messages that were really shown, not a reply that came in too late.
      thiefClient.telemetry.openingSource = outcome.scenario.source;
      launchCityRun("seven_nights", progress.sevenNightsNight, currentSetup, currentScenario);
    },
    onSelectMode: (mode) => startMode(mode),
    onStartOver: () => {
      progress = restartStory(progress);
      startBusOpening();
    },
    onToggleMute: toggleMute,
  });
  currentScene = bus;

  void thiefClient.fetchOpening(currentSeed).then((fresh) => {
    if (currentScene === bus) bus.updateScenario(fresh);
  });
}

/** Waits for the city's shaders behind a title card, so the page never freezes on a click. */
function launchCityRun(...args: Parameters<typeof enterCity>): void {
  launchTicket += 1;
  const ticket = launchTicket;
  const names: Record<ModeId, string> = { seven_nights: `Night ${args[1]}`, he_remembers: "He Remembers", rush_hour: "Rush Hour" };
  const card = document.createElement("div");
  card.className = "opening-card";
  card.innerHTML = "<strong></strong><span>It's raining. Tie your laces.</span>";
  card.querySelector("strong")!.textContent = names[args[0]];
  const show = () => document.body.appendChild(card);
  // Rush Hour rebuilds the whole city, so it always gets the card; the story city is usually ready.
  const soon = args[0] === "rush_hour" ? window.setTimeout(show, 0) : window.setTimeout(show, 60);
  const painted = () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
  void prepareCity()
    .then(() => (args[0] === "rush_hour" ? painted() : undefined))
    .then(() => {
      window.clearTimeout(soon);
      if (ticket === launchTicket) enterCity(...args);
      void painted().then(() => card.remove());
    });
}

function enterCity(
  mode: ModeId,
  night: number,
  setup: Setup,
  scenario: BusScenario,
  seedOverride?: number,
): void {
  disposeScene();
  pendingReview = null;
  const seed = seedOverride ?? Math.floor(Date.now() % 1000000);
  currentSeed = seed;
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
      onDecided: (finishedRun) => {
        pendingReview = askForReview(finishedRun);
      },
      onRunEnded: (finishedRun, backdropCanvas) =>
        showReceipt(finishedRun, currentSetup, backdropCanvas),
      onRestartNight: () => {
        thiefClient.beginRun();
        launchCityRun(mode, night, setup, scenario, seedOverride);
      },
      onBackToBus: () => startBusOpening(),
      onToggleMute: toggleMute,
    },
  );
}

function showReceipt(
  run: Run,
  setup: Setup,
  backdropCanvas: HTMLCanvasElement,
): void {
  disposeScene();
  progress = recordFinishedRun(progress, run, setup);

  const receipt = new ReceiptScene(
    sceneContainer,
    backdropCanvas,
    run,
    setup,
    thiefClient.telemetry,
    audio,
    { nightsWon: progress.nightsWon, streak: progress.streak, bestToday: progress.bestRushMoney },
    {
      onStartOver() {
        progress = restartStory(progress);
        startBusOpening();
      },
      onNextRun(chosenFix) {
        if (run.mode === "seven_nights") {
          const updatedSetup: Setup = chosenFix
            ? { ...progress.sevenNightsSetup, [chosenFix]: true }
            : { ...progress.sevenNightsSetup };
          progress.sevenNightsSetup = updatedSetup;
          const nextNight = run.night < 7 ? run.night + 1 : 7;
          progress.sevenNightsNight = nextNight;
          saveProgress(progress);
          thiefClient.beginRun();
          audio.unlock();
          audio.playSnatch();
          launchCityRun("seven_nights", nextNight, updatedSetup, currentScenario);
        } else if (run.mode === "he_remembers") {
          thiefClient.beginRun();
          audio.unlock();
          launchCityRun(
            "he_remembers",
            1,
            { theftProtection: true, simPin: true, paperCodes: true },
            pickHandwrittenOpening(Date.now()),
          );
        } else {
          thiefClient.beginRun();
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
      onBackToBus: () => startBusOpening(),
    },
  );
  currentScene = receipt;

  if (run.mode === "seven_nights") {
    const { stolen } = judgeRun(run);
    void measureLaterCosts({ seed: run.seed, mode: run.mode, night: run.night, setup, actions: run.actions }).then((costs) => {
      // An average over many replays can exceed tonight's real loss, which would make no sense on a receipt.
      if (currentScene === receipt) receipt.setCosts(costs.map((c) => ({ ...c, moneyDelta: Math.min(c.moneyDelta, stolen) })));
    });
  }

  void (pendingReview ?? askForReview(run)).then((review) => {
    if (currentScene === receipt) receipt.setReview(review);
  });
  pendingReview = null;
}

function askForReview(run: Run): Promise<Review> {
  const movesCompleted: MoveId[] = run.log
    .filter((ev) => ev.kind === "thief_move_done" && ev.move)
    .map((ev) => ev.move as MoveId);

  return thiefClient.fetchReview(
    {
      endReason: run.endReason ?? "battery_dead",
      money: run.money,
      startingMoney: run.startingMoney,
      familyLoss: run.familyLoss,
      codesSentToThief: run.codesSentToThief,
      phoneLocked: run.phoneLocked,
      timesLocked: run.locksUsed,
      pinGuessed: movesCompleted.includes("guess_pin"),
      email: run.email,
      chat: run.chat,
      simBlocked: run.sim === "blocked",
      bankFrozen: run.bankFrozen,
      familyWarned: run.familyWarned,
      item: run.item,
      predictionsCorrect: run.predictionsCorrect,
      movesCompleted,
    },
    run.seed,
  );
}

function startMode(mode: ModeId): void {
  thiefClient.beginRun();
  if (mode === "seven_nights") {
    startBusOpening();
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

startBusOpening();
// Give the start screen a moment to appear, then get the city ready behind it.
window.setTimeout(() => void prepareCity(), 900);
