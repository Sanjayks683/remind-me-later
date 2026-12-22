# Remind Me Later

A 2D browser game about pressing "Remind me later" on phone security prompts before a night bus snatch. You run across a top-down city to cut an AI thief off from your email, family, and bank before your stolen phone's battery runs out.

## How to run it

Requires Node.js 20 or newer.

```bash
git clone https://github.com/Sanjayks683/remind-me-later.git
cd remind-me-later
npm install
npm test
npm run dev
```

Open the local URL printed by Vite. The game runs with no API key and no paid billing by falling back to a local weighted thief and handwritten opening and review text. To enable live free-tier Gemini responses, copy `.env.example` to `.env` and set a Free Tier `GEMINI_API_KEY` from Google AI Studio:

```bash
cp .env.example .env
```

On Vercel, set `GEMINI_API_KEY` in the project environment variables. Optional: set `GEMINI_WRITER_MODEL` to override the default writer model (`gemini-3.5-flash-lite`).

## What it does and the twist

Every day your phone asks you to turn on theft protection, set a SIM PIN, or save backup codes. On the opening bus ride you chat with Amma while those prompts interrupt you, and pressing "Remind me later" feels effortless. There is only time to finish one setup before the phone is snatched unlocked out of your hand.

The twist is that the opening silently records the exact minute you pressed "Later". In the city, blocking the SIM before locking the phone stops Remote Lock from landing because Remote Lock requires a working SIM. At the SIM shop, bank, and internet café, holding `Q` takes a one-second "Send a code to my number" shortcut that sends the code straight to the thief's stolen phone and speeds up his current move by four seconds.

At the end of every run, a white thermal receipt prints over the dimmed city with each skipped setting, its timestamp, and a measured cost computed by replaying your run 300 times in a background Web Worker with and without that setting enabled.

## Controls

- Move: `WASD`, arrow keys, click, or drag anywhere on the left half of a phone screen (drag further to sprint).
- Sprint: `Shift` (drains a stamina ring around the player).
- Use building: hold `E` or `Space` (or the bottom-right `Use` button on touch screens).
- Quick code shortcut: hold `Q` (or the `Code` button on touch screens) at the SIM shop, bank, or internet café.
- Pause: `Escape`, switching tabs, or the top-left `Pause` button.

The top 48px status strip shows battery, balance, and four plain words (`Lock`, `SIM`, `Email`, `Family`) that underline in green when secured or strike through in red when taken.

## Modes and scoring

- **Seven Nights** starts on the bus on Night 1 and skips straight to the snatch on Nights 2 through 7. Any setting you turn on stays on for later nights, while thief speed escalates across `[1.0, 1.0, 1.15, 1.3, 1.5, 1.75, 2.0]`. Mechanics unlock progressively: cables on Night 1, the prediction eye on Night 2, going dark on Night 3, and moving the SIM on Nights 4 through 7.
- **He Remembers** switches all three settings on and plays endless nights where the thief sees your last five routes and speeds up with your survival streak.
- **Rush Hour** uses the current date as a seed so every player gets the same shuffled city layout, heavier traffic, and one random street event (a power cut, a brief SIM shop lunch closure, or a roadblock on the main avenue).

A run ends when the thief runs out of legal moves ("Locked out") or when the phone battery drops from 24% to 0%. Keeping at least ₹36,000 of the ₹48,000 starting balance with zero family loss counts as surviving a night in `He Remembers`.

## How it works

```text
src/rules/     Pure deterministic state, moves, places, and seeded RNG
src/thief/     Prefetch client with 3.8s timeout and local weighted fallback
src/city/      48x32 tile map, dynamic camera, movement, traffic, and alley dog
src/draw/      Canvas 2D painted signs, shutters, cables, eye, and scarf trail
src/scenes/    Start lock screen, bus ride, city, pause, and dimmed receipt
src/sound/     Procedural Web Audio cues including auto horns and mute toggle
src/replay/    Web Worker counterfactual cost simulator and localStorage progress
api/           Vercel functions for Gemini Decision 2 and the writer model
```

All game rules live in `src/rules/` with no rendering or network code. Same seed and same inputs produce the same receipt. The server functions validate every request against strict allow-lists of known moves and places, apply per-IP rate limiting, and never forward free text.

### AI models (free tier only)

- **Thief decisions (`api/decide.ts`)**: Calls `gemini-decision-2` through `@google/genai` (`v1beta`, `ai.decisions.create`) with two closed-ended `choice` questions: `next_move` (only legal moves) and `owner_next` (only unvisited buildings). The model returns calibrated probabilities for every option. Cables grow thicker (2px to 9px) and glow in proportion to those probabilities for two seconds before the thief commits, and an eye opens over the building he expects you to visit next. Guessing right cuts his remaining move time by 30%; faking him out adds two seconds.
- **Single-option guard**: When only one legal move or unvisited place exists, the server resolves it deterministically without calling the model, since `choice` questions require at least two options.
- **Writer (`api/write.ts`)**: Calls `gemini-3.5-flash-lite` (with `gemini-4-hydrogen` backup) via `ai.interactions.create` twice per run in the background: once to draft the bus messages constrained to fixed item and recharge lists, and once at the end to write the thief's one-to-five star review from structured event counts.
- **No paid billing required**: All models used are on Google's Free Tier with zero paid-only tools (no search grounding, maps, image, video, or audio APIs). If the API key is missing, hits a free-tier limit, or exceeds the 3.8s decision timeout, a local weighted thief and handwritten lines take over automatically. A closed "Behind the scenes" panel under Pause and the receipt reports live versus fallback counts.

### Checks and verification

Run the test suite and build from a clean clone:

```bash
npm run typecheck
npm test
npm run build
```

`test/rules.test.ts` checks that the thief is never offered an illegal move, money stays within `[0, 48000]`, a lock after SIM block fails, a waiting lock lands when returning online, identical seeds produce identical receipts, runs end within 200 seconds, Night 7 is harder than Night 2, per-night mechanics gate properly, and a 500-game bot matrix keeps panic first-timers under 20% wins while protected lock-first beats SIM-first by at least 40 percentage points. `test/api.test.ts` checks schema validation, unknown-move rejection, single-option short-circuiting, rate limiting, and offline fallbacks.

## Known limits

- Timing and money amounts are simplified for a two-minute game loop; real carrier, bank, and app recovery steps vary by provider.
- Counterfactual receipt costs replay your visited route with the local weighted thief rather than calling Gemini 300 times.
- Gemini Free Tier quotas can be reached during shared traffic, in which case the local thief takes over automatically.
- All bank, SIM shop, and contact names are invented. Android and iPhone help links under the receipt point to Google's Remote Lock guide and Apple's Stolen Device Protection guide.
- In `He Remembers` and `Rush Hour`, progress and past routes are stored only in browser `localStorage`.

## License and credits

Released under the [MIT License](LICENSE). Fonts loaded from Google Fonts: Yatra One, Mukta, and IBM Plex Mono.
