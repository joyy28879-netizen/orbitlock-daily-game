# 🪐 OrbitLock Daily

**A deterministic, high-skill Daily Orbital Slingshot Puzzle built for Reddit Interactive Posts (Devvit Web).**

Every day at `00:00 UTC`, a deterministic Mulberry32 PRNG generates the exact same **3-stage orbital puzzle** (`Day #N`, e.g., `Day #337 · 2026-12-03`) for every player worldwide. Launch probes from your home planet across gravitational wells, jagged hazard asteroids, and moving wormhole portals to lock onto target beacons within a **Par 5** budget — then verify your run server-side and share your 1-click **Reddit Comment Card**!

![OrbitLock Daily — Main Gameplay](docs/screenshot-play.png)

---

## ✨ Key Features

- **Same Daily Seed Worldwide (`00:00 UTC`)**: Deterministic FNV-1a + Mulberry32 PRNG generates 3 distinct daily sectors (*Gravity Bend*, *Wormhole Slingshot*, *Binary Lock*) with a guaranteed solvability sweep (`>= 2` verified trajectory windows per stage).
- **1-Tap / Drag / Keyboard Controls**: Effortless on mobile & desktop Reddit feeds — drag to aim with live gravity-curved dotted trajectory prediction, or fine-tune with `↑/↓` (angle), `←/→` (thrust), `Space` (fire), and `R` (reset).
- **Server-Side Replay Anti-Cheat (`verifyRunReplay`)**: Rather than trusting client-reported scores, `POST /api/score` re-simulates every submitted stage's winning `{ angle, power }` launch using the shared symplectic Euler physics engine (`lib/game-engine.mjs`) before awarding `S / A / B / C` rank, updating `🔥 Streak`, or recording on the Daily Leaderboard.
- **Native Reddit Daily Loop**:
  - `🔥 Daily Streak` tracking across consecutive UTC days
  - `S / A / B` Par ratings + optional **Bonus Cosmic Stars** (`★ +120 pts`)
  - Global Daily Leaderboard (`GET /api/leaderboard/:date`)
  - **1-Click Reddit Comment Share Card**:
    ```text
    🪐 OrbitLock Daily #337 (2026-12-03)
    ⭐⭐⭐ S-Rank | 4/5 Shots | 🔥 Streak: 5
    🌟🟢🌟 | Score: 1356 pts
    Can you beat my orbit?
    ```
- **Practice Endless Mode & Procedural Web Audio**: Keep playing procedurally generated sectors after finishing today's daily, complete with zero-dependency Web Audio synth SFX and a mute toggle.
- **Dual-Mode Packaging**: Ships with a real **Devvit Web** layout (`devvit.json`, `src/server/index.ts`, Redis `zAdd`/`zRange`/`hSet`) **AND** a zero-dependency standalone Node.js 22 server (`server.mjs`) so judges can launch and play locally in one command.

---

## 📸 Screenshots & Demo Video

- **Demo Walkthrough Video**: [`demo.mp4`](./demo.mp4) (`1280×720` H.264, streaming-optimized)

### Live Orbital Slingshot & Wormhole Portal Aiming
![OrbitLock Daily — Wormhole Slingshot](docs/screenshot-aim.png)

### Server-Verified S-Rank Results & 1-Click Reddit Share Card
![OrbitLock Daily — Verified Results & Reddit Share Card](docs/screenshot-results.png)

---

## 🚀 Quickstart (Zero External Dependencies)

Requires **Node.js 22+**. No `npm install` needed to run or test locally!

```bash
# 1. Start the standalone server on http://127.0.0.1:3196
npm start

# 2. Run all 15 automated unit, physics, anti-cheat & HTTP API tests
npm test
```

### Docker

```bash
docker build -t orbitlock-daily .
docker run -p 3196:3196 orbitlock-daily
```

---

## 🧩 Reddit Devvit Web Deployment

OrbitLock Daily ships as a genuine, upload-ready **Reddit Devvit Web (`@devvit/web@0.15.6` + `devvit@0.15.6`)** Interactive Post bundle:

- **`devvit.json`**: Validated against `config-file.v1.json`; configures the `tall` Interactive Post client (`public/index.html`), CommonJS Node server bundle (`dist/server/index.cjs`), Redis + Reddit user permissions, `onAppInstall` trigger (`/internal/on-app-install`), and moderator menu action (`Create OrbitLock Daily Post` -> `/internal/menu/post-create`).
- **`src/server/devvit-entry.mjs`**: Uses real `@devvit/web/server` (`createServer`, `getServerPort`, `context`, `redis`, `reddit`) wired to `DevvitRedisStore` (`zAdd`, `zRange`, `hSet`, `hGetAll`), `verifyRunReplay`, `reddit.submitComment`, and `reddit.submitCustomPost`.
- **`scripts/build.mjs`**: Syncs `lib/game-engine.mjs` -> `public/lib/game-engine.mjs` and bundles `src/server/devvit-entry.mjs` -> `dist/server/index.cjs` via `esbuild`.

```bash
# 1. Install dependencies & build the Devvit Web bundle (public/ + dist/server/index.cjs)
npm install
npm run build

# 2. Authenticate with Reddit and upload / playtest live in your subreddit
npx devvit login
npx devvit upload
npx devvit playtest
```

---

## 🏗️ Architecture

```text
24_reddit_daily_game/
├── devvit.json              # Reddit Devvit Web Interactive Post manifest
├── server.mjs               # Zero-dependency Node.js 22 HTTP server (PORT=3196)
├── lib/
│   ├── game-engine.mjs      # Shared Mulberry32 PRNG, daily solver, symplectic physics, anti-cheat verifier, share formatter
│   └── storage.mjs          # Dual-mode adapter: DevvitRedisStore (Redis zAdd/hSet) + MemoryDailyStore
├── scripts/
│   └── build.mjs            # Syncs public/lib/game-engine.mjs & bundles dist/server/index.cjs via esbuild
├── src/
│   ├── server/devvit-entry.mjs # Production @devvit/web/server entrypoint (createServer, context, redis, reddit)
│   ├── server/index.ts      # Framework-agnostic TypeScript handler reference
│   └── client/index.html    # Devvit client entrypoint
├── public/
│   ├── index.html           # Responsive 1280x720 + compact Reddit Interactive Post card UI
│   ├── styles.css           # Dark cosmic arcade theme with mobile leaderboard drawer
│   ├── audio.js             # Zero-dependency procedural Web Audio API sound effects
│   ├── lib/game-engine.mjs  # Synced browser physics module (self-contained for Devvit static hosting)
│   └── app.js               # HTML5 Canvas game loop, drag/keyboard aiming, particles & API client
├── tests/
│   └── orbitlock.test.mjs   # 17 automated tests via `node --test`
└── docs/
    ├── screenshot-play.png
    ├── screenshot-aim.png
    └── screenshot-results.png
```

### HTTP REST API

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Service health check and current UTC daily date |
| `GET` | `/api/daily` / `/api/daily/:date` | Returns deterministic 3-stage puzzle + top leaderboard for `YYYY-MM-DD` |
| `GET` | `/api/practice?seed=&level=` | Generates a verified solvable Practice Endless sector |
| `GET` | `/api/leaderboard/:date` | Returns daily leaderboard sorted by verified score & shot efficiency |
| `GET` | `/api/profile/:username` | Returns player's `streak`, `bestStreak`, and `totalSolved` |
| `POST` | `/api/score` | Re-simulates submitted `shots` server-side; returns `200` + verified rank/share card or `400` if spoofed |

---

## ✅ Automated Test Verification

```text
✔ 17 / 17 tests passing via `npm test` (`node --test tests/orbitlock.test.mjs`)
```

Tests verify:
- Deterministic Mulberry32 PRNG & UTC daily seed reproducibility (`Day #337` for `2026-12-03`)
- Guaranteed 3-stage solvability across 5 consecutive UTC dates
- Gravitational well trajectory bending, moving wormhole portal teleportation, and planet/asteroid collision states
- Server-side `verifyRunReplay` accepting valid runs while rejecting spoofed, out-of-bounds, and malformed payloads
- `MemoryDailyStore` + `DevvitRedisStore` leaderboard sorting & consecutive daily streak increments
- End-to-end HTTP API integration & static module serving

---

## 📄 License

MIT
