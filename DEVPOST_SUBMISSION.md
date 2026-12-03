# Devpost Submission — OrbitLock Daily

## Project Name
**OrbitLock Daily**

## Tagline
A deterministic, physics-verified 3-stage Daily Orbital Slingshot Puzzle built for Reddit Interactive Posts (Devvit Web).

## Inspiration
The best daily Reddit games share three magic traits: everyone gets the exact same bite-sized puzzle at `00:00 UTC`, every attempt feels instantly readable in a 30-second feed break, and finishing sparks friendly rivalry in the comment thread. We wanted to bring that Wordle/Connections daily ritual to tactile arcade physics — combining the joy of gravitational slingshots and moving wormholes with a zero-cheat, server-verified daily leaderboard built natively for Reddit's Devvit Web platform.

## What it does
- **One Cosmic Seed Worldwide (`00:00 UTC`)**: Every day, a deterministic FNV-1a + Mulberry32 PRNG generates a fresh 3-stage orbital puzzle (`Sector I · Gravity Bend`, `Sector II · Wormhole Slingshot`, `Sector III · Binary Lock`) with a **Par 5** budget.
- **Tactile Slingshot & Predictive Gravity Curves**: Players drag directly on the HTML5 Canvas (or use keyboard precision controls) to see a live dotted gravitational curve preview, launch probes around multi-planet gravity wells and hazard asteroids, warp through oscillating wormholes, grab optional **Bonus Cosmic Stars**, and lock onto the emerald target beacon.
- **Server-Side Replay Verification (Anti-Cheat)**: Instead of trusting client-submitted scores, the backend re-simulates every stage's winning `{ angle, power }` launch using the exact shared symplectic Euler physics engine before awarding `S / A / B / C` rank, incrementing the player's `🔥 Streak`, or posting to the Daily Leaderboard.
- **1-Click Reddit Comment Share Card & Practice Endless Mode**: Completed runs generate a compact spoiler-free emoji card (`🪐 OrbitLock Daily #337 | ⭐⭐⭐ S-Rank | 4/5 Shots | 🔥 Streak: 5 | Can you beat my orbit?`) ready to paste or submit via Devvit's `SUBMIT_COMMENT`, plus an endless practice mode to keep playing.

## How we built it
- **Shared Pure Physics Engine (`lib/game-engine.mjs`)**: Written in zero-dependency ES Modules so the browser Canvas client and server-side anti-cheat verifier execute the exact same symplectic Euler integration, softened Newtonian gravity, and deterministic sinusoidal portal positions — ensuring zero client/server drift.
- **Guaranteed Solvability Generator**: Every generated daily sector runs an automated deterministic angle/thrust sweep at generation time, requiring at least two distinct valid beacon-locking windows so no daily puzzle can ever be unsolvable.
- **Dual-Mode Devvit Web + Zero-Dep Local Runtime**:
  - `devvit.json` + `src/server/index.ts` + `DevvitRedisStore` (`zAdd`, `zRange`, `hSet`, `hGetAll`) integrate directly with Reddit Interactive Posts and Redis.
  - `server.mjs` + `MemoryDailyStore` run standalone with zero external `npm` dependencies on Node.js 22 (`npm start`), allowing instant local playtesting and automated CI verification.
- **Cosmic Arcade Frontend (`public/`)**: Responsive `1280×720` layout (and compact Reddit Interactive Post card mode with a slide-over leaderboard drawer), custom HTML5 Canvas glow shaders/particles, and a procedural Web Audio API synthesizer (`public/audio.js`).

## Challenges we ran into
- **Guaranteeing Fair Procedural Orbital Puzzles**: Pure random planet placement can easily trap the target beacon behind a planet or create chaotic micro-windows. Implementing a fast deterministic solver sweep right inside the generator solved this completely — generating and verifying 7 full days (21 stages) in under `150 ms`.
- **Zero-Drift Anti-Cheat Across Browser & Server**: Tiny timestep mismatches between client prediction and server verification can falsely reject legitimate wins. Sharing `/lib/game-engine.mjs` directly between the server and Canvas client guaranteed 100% identical floating-point trajectories.

## Accomplishments that we're proud of
- **15 / 15 automated tests passing** (`node --test`) in `< 400 ms`, covering daily determinism, 5-day solvability sweeps, gravitational deflection, wormhole teleportation, anti-cheat rejection of spoofed scores, Devvit Redis primitives, and live HTTP API integration.
- **Zero external npm dependencies** for the standalone runner and procedural Web Audio synth — fast load times inside Reddit feeds with instant startup.
- Crisp cosmic arcade visuals with glowing gravity wells, animated portals, live leaderboard, and verified 1-click Reddit share cards.

## What we learned
Deterministic physics coupled with lightweight server-side replay validation unlocks cheat-proof daily skill games inside lightweight webviews like Reddit Devvit Interactive Posts without heavy backend infrastructure.

## What's next
- Weekly subreddit tournament ladders and custom user-created orbital challenge posts (`Create Your Own Orbit` composer).
- Ghost trajectory replays so Redditors can watch how the `#1` daily pilot cleared a tough wormhole sector after completing their own run.
- Additional cosmic mechanics such as repulsive anti-gravity stars and binary orbiting moons.

## Built With
- `reddit-devvit`
- `javascript`
- `typescript`
- `nodejs`
- `html5-canvas`
- `web-audio-api`
- `redis`
- `css3`
