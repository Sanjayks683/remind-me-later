# Remind Me Later

A browser game about the security prompt you keep postponing. Your phone gets snatched on a night bus, and you race an AI thief across a rainy Indian city to save your money, your email and your mother's trust before the phone's battery dies.

Play live: https://remind-me-later-2k4k.netlify.app

Made for LARPATHON, 22 December 2026. The brief was to turn a real daily problem into a playable game. Mine is pressing "Remind me later" every time my phone asks me to protect it.

## Play

- Move with `WASD` or the arrow keys, or click where you want to go. On a phone, drag anywhere.
- Hold `Shift` to sprint.
- Hold `E` at a shop to do what the prompt says. You can also hold the prompt itself with the mouse.
- `Escape` pauses.

The yellow markers are your to-do list. The panel in the corner shows what the thief is considering, what it would cost you, and where to go to stop it.

There are three ways to play. Seven Nights is the story: whatever setting you turn on after a loss stays on, and he gets faster every night. In He Remembers he studies your last five routes. Rush Hour shuffles the shops and gives everyone the same city for the day.

## Run it locally

You need Node.js 20 or newer.

    git clone https://github.com/Sanjayks683/remind-me-later.git
    cd remind-me-later
    npm install
    npm run dev

It plays without any keys, using a local thief. For the live AI, copy `.env.example` to `.env` and add a Gemini API key from Google AI Studio. When hosting, set `GEMINI_API_KEY` on the server.

    npm test
    npm run build

## What the AI does

The thief is played by Gemini Decision 2. Each time he needs a move, the server sends what a real thief could see and asks two questions: which of the legal moves he should make, and where you will run next. The model returns a probability for every option.

Those probabilities are part of the game. The cables over the street glow in proportion to them, the corner panel lists the top three, and his actual move is drawn from the same odds, so what you read is what you're up against. An eye opens over the shop he expects you to visit. Go there and he speeds up. Go somewhere else and he loses two seconds. A guess only ever affects the attack it was made for.

From the second night he also gets your earlier routes. If you always start at the bank, he expects you at the bank. He only guesses places that are on your map.

He isn't told where you are at that moment, or that a lock is waiting for him to come back online. He finds out when it lands.

A second model, Gemini 3.5 Flash-Lite, writes the messages on the bus and the thief's review of your phone afterwards. The review is built from a list of things that really happened in the run.

Rules are ordinary code. The model picks from a fixed list, so it can't cheat. If the service is slow or down, a local thief returns the same kind of answer and the game carries on. "Behind the scenes", in the pause menu and on the receipt, says which one was playing.

## Why the order matters

The rules follow published advice. Google's Remote Lock needs an active SIM in the phone, so if you block the SIM first, which is most people's instinct, Remote Lock can no longer reach it. A lock only buys time, and it can be used twice in a day. A code you ask for goes to your number, so it helps the thief for as long as he can read your messages.

India's cyber fraud helpline is 1930. In the game you have 20 seconds after a payment to start reporting it there, and a report that starts in time always finishes if you keep holding.

You win a night by keeping at least ₹36,000 of your ₹48,000 and all of Amma's money. The result still says so if he ended up with your email or chat.

The receipt lists what was really taken, and which prompts you really put off. If a setting would have helped, it says roughly how much more you'd have kept. That estimate comes from replaying your own evening 300 times, with every action starting and finishing when yours did, once as it was and once with the setting on.

## How it's built

    src/rules/    moves, places, timing. No drawing and no network
    src/thief/    asks the server, with a local thief as backup
    src/city/     map, physics, traffic, path-finding
    src/stage/    the 3D city, lighting, rain, reflections and the bus window
    src/ui/       in-game interface and icons
    src/scenes/   bus, city, pause, receipt
    src/sound/    everything you hear, generated live
    src/replay/   measures what each setting cost
    src/draw/     flat version for browsers without WebGL 2
    api/          the two server functions
    netlify/      Netlify serverless adapters for /api/*

The city is drawn in real time with three.js. Every texture, model and sound is made in code, so there are no asset files to load. It lowers its own detail if a computer can't keep up.

## Limits

- Timing and amounts are simplified. Real banks and SIM companies ask for different things.
- The receipt's replays use the local thief, not 300 calls to Gemini, so treat the figure as an estimate.
- Rush Hour gives everyone the same city for the day, but the thief still makes his own choices.
- Remote Lock is an Android feature. iPhones have Stolen Device Protection, and the receipt links to both official guides.
- The bank, shops and people are invented.

## Licence

MIT. Uses three.js and the Google Fonts Yatra One, Mukta and IBM Plex Mono.
